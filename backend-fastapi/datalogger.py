"""Wagon GET/PUT event data logger — the engine behind Data Logger Config
(see GET_PUT_DATALOGGING.md for the full spec this follows; db_client.py's
`write_log_row`/`log_row_exists` are the generic, column-drop-resilient
write helpers this module uses throughout, same convention as every other
DB-backed feature in this app).

Runs as its OWN separate OS process — not an asyncio task inside the main
app — specifically so it keeps logging even if the main app's console/
website is fully closed (that process dying takes every asyncio task in it
down with it; a detached child process does not). See `restart_worker()`
below (called once by `main.py` on every normal start) for the
singleton-kill-and-respawn logic, and `run_forever()` (invoked via
`main.py --datalogger-worker`) for the worker's own entrypoint.

Wagon GET/PUT tag addresses come from either of two sources, tried in this
order: the spec's own database-driven tag table (§3, dbo.PY_Wagon_TagStore
— "WagonTagStore" on Data Logger Config, see `_load_tag_store_definitions`/
`_read_tag_store`) when a table name is configured there, kept deliberately
separate from the existing config on request rather than merged into it;
otherwise the already-existing Station Info "Configure Part Number Tags"
panel (`userCfg.wagonPartNumberTags`) — "the common one" — as a fallback
that needs no new setup. Both resolve to the exact same shape before
anything downstream (event detection, classification) ever sees them.
Hour/Minute/Second and LoadType are read too when the tag store has them
(`OPTIONAL_FIELDS`) — they refine the event's exact timestamp and LoadType
column when present, but an event still fires fine without them (the
common-config fallback never has these 3).

The SAME tag-store table also drives per-station dip-event values
dynamically — its own "Station" rows (`DbColumn`/`StationNos`, the latter
parsed by `_parse_station_nos`: `'3'` / `'11,12'` / `'11-14'`, any
combination) are read into `station_defs`, with NOTHING about which
stations exist or how many share one tag hardcoded anywhere in this file —
whatever rows the table actually has is what gets used. The existing
Station Info per-station `stationParams` config is only the fallback for a
station the tag store doesn't cover (see `_station_tag_store_values` vs
`_station_param_values`).

Being a separate process means a SEPARATE PLC connection from the main
app's own `plc_publisher.py` poll loop — this stays deliberately light:
every tick it reads only the small per-wagon event tags (reusing
`plc_publisher`'s own tag-name/config helpers when falling back to the
common config, not duplicating them), and only on an actual dip event does
it do one small *additional* on-demand read of that one station's
configured process parameters (Temperature/Current/PH/...) — matching the
spec's own "read only AT the event" rule (§2.3), and never a continuous
read of everything the main app already reads. This matters because the
real target PLC (a Mitsubishi FX5U) has documented connection sensitivity —
see CLAUDE.md's "Mitsubishi saga" — so this worker reuses the exact same
proven batched-read pattern (`read_tags_batch`) rather than inventing a
different one. **Open question, not yet resolved**: a real tag-store
export for this plant notes wagon tags and station/temperature/current
tags may live on two DIFFERENT physical PLCs ("PLC 1"/"PLC 2") — this
module currently assumes ONE PLC connection (`savedPlcConfig.json`) for
both; if they're genuinely separate devices, this needs a second
connection, not yet built.

Two threads inside this one process:
  - the main loop (`run_forever`): reads PLC tags, detects a STABLE GET/PUT
    event per wagon (2 consecutive matching ticks, same intent as the
    spec's stable-read debounce), writes it to today's CSV immediately
    (durable even if the DB write below later fails), and queues it.
  - `_db_writer_loop` (a daemon thread) drains that queue and writes to SQL
    Server, with its own retry-on-transient-error loop — so a slow or
    unreachable database can never block PLC reading or pile up unbounded
    (events are retried in place, not dropped, up to a cap) — the spec's
    own "no lag, no data loss" requirement.
"""

import csv
import datetime as dt
import json
import queue
import re
import subprocess
import sys
import threading
import time
from pathlib import Path

import config_store
import plc_publisher

try:
    import db_client
except ImportError as _db_import_err:
    print(f"[LOGGER] db_client unavailable — nothing will be written to SQL: "
          f"{type(_db_import_err).__name__}: {_db_import_err}", flush=True)
    db_client = None

POLL_INTERVAL_S = 0.5          # same cadence as plc_publisher's own poll loop
STABLE_READS = 2               # a signature must repeat this many ticks before it's "an event"
DB_RETRY_SEC = 10              # transient DB error -> wait this long, retry same event
DB_EVENT_RETRIES = 60          # ...up to this many times (~10 min) before giving up on it
LOG_RETENTION_DAYS = 10

# A station parameter "kind" (Station Info page's PARAM_KINDS) -> the
# LoadDipTime column it's written under. Only used as the FALLBACK path
# (Wagon Tag Store has no usable "Station" rows for this station — see
# _station_tag_store_values below for the preferred, dynamic path). Whichever
# kinds aren't configured for a given station just aren't in the dict
# _station_param_values returns, and write_log_row already drops any column
# the real table doesn't have, so this mapping degrades gracefully either way.
_KIND_TO_COLUMN = {
    # Confirmed against the real py_LoadDipTime schema — "Temperature1"/
    # "PHValue" from the original reference spec don't exist on it at all;
    # the real columns are TemperatureActual/ActualpH.
    "Actual Temperature": "TemperatureActual",
    "Actual Current": "ActualCurrent",
    "Calculated Current": "AvgCurrent",
    "Set Current": "SetCurrent",
    "Actual PH": "ActualpH",
}


def _base_dir() -> Path:
    """Where logs/, datalog/, and the worker's own PID file live — next to
    the exe when frozen (same frozen-vs-dev split as config_store.py's own
    config_dir(), just not reusing that exact folder: these aren't
    user-editable JSON config, they don't belong mixed in with it)."""
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent


def pid_file() -> Path:
    return _base_dir() / "datalogger_worker.pid"


# ── Text log — daily file + console, same "exes are built without
# --noconsole, print(flush=True) is always visible" convention as the rest
# of this app's debug output. ───────────────────────────────────────────
def _log_path(day: dt.date) -> Path:
    d = _base_dir() / "logs"
    d.mkdir(parents=True, exist_ok=True)
    return d / f"log_{day.isoformat()}.txt"


def log(msg: str) -> None:
    line = f"{dt.datetime.now().isoformat(sep=' ', timespec='seconds')}  {msg}"
    print(f"[LOGGER] {line}", flush=True)
    try:
        with open(_log_path(dt.date.today()), "a", encoding="utf-8") as f:
            f.write(line + "\n")
    except Exception:
        pass  # logging itself must never crash the logger


def _purge_old_logs() -> None:
    cutoff = dt.date.today() - dt.timedelta(days=LOG_RETENTION_DAYS)
    d = _base_dir() / "logs"
    if not d.is_dir():
        return
    for f in d.glob("log_*.txt"):
        try:
            day = dt.date.fromisoformat(f.stem[len("log_"):])
            if day < cutoff:
                f.unlink()
        except Exception:
            pass


# ── CSV datalog — one row per event, written the moment it's queued (so it
# survives even if the DB write itself later fails/retries/gives up). Only
# ever written from the main poll loop thread, never the writer thread, so
# no lock is needed. ─────────────────────────────────────────────────────
_CSV_HEADER = ["EventNo", "Wagon", "GetPut", "Station", "LoadNo", "LoadNumber", "EventTime", "Shift", "Result"]
_event_no = 0


def _csv_path(day: dt.date) -> Path:
    d = _base_dir() / "datalog"
    d.mkdir(parents=True, exist_ok=True)
    return d / f"datalog_{day.isoformat()}.csv"


def write_csv_row(wagon_id, get_put, stn, load_no, load_number, event_time, result) -> None:
    global _event_no
    path = _csv_path(dt.date.today())
    is_new = not path.exists()
    try:
        with open(path, "a", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            if is_new:
                w.writerow(_CSV_HEADER)
            _event_no += 1
            w.writerow([_event_no, wagon_id, get_put, stn, load_no, load_number,
                        event_time.isoformat(sep=" "), _shift_for(event_time), result])
    except Exception as e:
        log(f"CSV write failed: {type(e).__name__}: {e}")


def _shift_for(t: dt.datetime) -> int:
    m = t.hour * 60 + t.minute
    if 6 * 60 + 5 <= m <= 14 * 60 + 5:
        return 1
    if 14 * 60 + 5 < m <= 22 * 60 + 5:
        return 2
    return 3


def _composed_load_number(year: int, month: int, date_: int, load_no: int) -> str:
    # PLC stores the year as 2 digits (26 = 2026) — see CLAUDE.md / the
    # existing Part Number resolver this same convention comes from.
    return f"{2000 + year}/{month:02d}/{date_:02d}-{load_no}"


# ── Config — read fresh every poll (no caching), same convention as every
# other config read in this app, so a Data Logger Config / Station Info /
# PLC Connection Test edit takes effect on the worker's very next tick. ──
def _load_datalogger_config() -> dict:
    cfg = config_store.load_json("savedUserConfig.json") or {}
    saved = cfg.get("dataLoggerConfig")
    saved = saved if isinstance(saved, dict) else {}
    tables = saved.get("tables")
    default_tables = db_client.DEFAULT_DATALOGGER_TABLES if db_client else []
    if not isinstance(tables, list) or not tables:
        tables = default_tables
    load_station = saved.get("loadStation")
    unload_station = saved.get("unloadStation")
    default_load = db_client.DEFAULT_LOAD_STATION if db_client else 1
    default_unload = db_client.DEFAULT_UNLOAD_STATION if db_client else 66
    return {
        "tables": {t["id"]: t for t in tables if isinstance(t, dict) and t.get("id")},
        "loadStation": load_station if isinstance(load_station, int) else default_load,
        "unloadStation": unload_station if isinstance(unload_station, int) else default_unload,
    }


# ── Wagon Tag Store — the spec's own database-driven tag table (§3,
# dbo.PY_Wagon_TagStore), kept as a genuinely SEPARATE source from the
# existing Station Info "Configure Part Number Tags" panel
# (userCfg.wagonPartNumberTags) on request: works initially off this table
# when one is configured on Data Logger Config, falls back to the existing
# panel ("the common one") when it isn't — a later pass can drop one or
# merge them once the plant settles on which to actually use. The SAME
# table also drives station-level dip-event values dynamically (see
# "Station" row handling below) — nothing about station numbers, which
# column they map to, or how many stations share one tag is hardcoded
# anywhere in this file; it's all read straight out of whatever rows exist.
#
# Field recognition mirrors spec §2.2's alias rules: a row's TagName has
# its "W<wagonId>_" prefix stripped, is case/space/underscore-normalized,
# and matched against a known field name. REQUIRED_FIELDS must all be
# present for an event to fire at all; OPTIONAL_FIELDS (Hour/Minute/Second)
# only refine the event's timestamp when present — the fallback source
# (userCfg.wagonPartNumberTags) never has these 3, so making them required
# would break that fallback entirely.
REQUIRED_FIELDS = ("GETPUT", "STNNO", "YEAR", "MONTH", "DATE", "LOADNO")
OPTIONAL_FIELDS = ("HOUR", "MINUTE", "SECOND", "LOADTYPE")
_FIELD_ALIASES = {
    "GETPUT": ("get_1_put_2", "get1_put2", "getput", "get_put"),
    "STNNO": ("stn_no", "station_no", "stnno"),
    "YEAR": ("year_event_occurance", "year"),
    "MONTH": ("month_event_occurance", "month"),
    "DATE": ("date_event_occurance", "day_event_occurance", "date"),
    "LOADNO": ("load_no", "load_number", "loadno"),
    "HOUR": ("hours_event_occurance", "hour_event_occurance", "hour"),
    "MINUTE": ("minutes_event_occurance", "minute_event_occurance", "minute"),
    "SECOND": ("seconds_event_occurance", "second_event_occurance", "second"),
    "LOADTYPE": ("load_type", "loadtype"),
}
_WAGON_GROUP_RE = re.compile(r"^wagon\s+(\S+)$", re.IGNORECASE)
TAGS_RELOAD_MIN = 5  # re-read the table at most this often, not every poll tick


def _norm_tagname(s: str) -> str:
    return re.sub(r"[\s_]+", "_", (s or "").strip().lower()).strip("_").replace("occurrence", "occurance")


def _match_field(tag_name: str, wagon_id: str):
    norm = _norm_tagname(tag_name)
    prefix = _norm_tagname(f"w{wagon_id}")
    if norm.startswith(prefix + "_"):
        norm = norm[len(prefix) + 1:]
    for field, aliases in _FIELD_ALIASES.items():
        for alias in aliases:
            a = _norm_tagname(alias)
            if norm == a or a in norm:
                return field
    return None


def _parse_station_nos(spec: str) -> list[int]:
    """Dynamic parse of a "Station" row's own StationNos column — whatever
    the table actually contains, no station numbers/ranges hardcoded here:
    '3' -> [3]; '11,12' -> [11, 12]; '11-14' -> [11, 12, 13, 14]; combined
    forms like '11-14,18' also work — same flexible format the spec's own
    §3.3 table shows ('4 | 18,19,20 | 11-18')."""
    out: list[int] = []
    for part in (spec or "").split(","):
        part = part.strip()
        if not part:
            continue
        if "-" in part:
            a, b = part.split("-", 1)
            try:
                a, b = int(a.strip()), int(b.strip())
                out.extend(range(min(a, b), max(a, b) + 1))
                continue
            except ValueError:
                pass  # not a clean A-B range — fall through, try as a plain number
        try:
            out.append(int(part))
        except ValueError:
            pass  # not parseable — skip rather than crash the whole reload
    return out


def _read_tag_store(db_cfg: dict, database, table: str) -> tuple[dict, dict]:
    """Reads dbo.<table> ONCE and splits it into:
      - wagons: {wagon_id: {field: (address, dataType)}} — "Wagon N" rows.
      - stations: {station_id: {db_column: (address, dataType)}} — "Station"
        rows, StationNos expanded via _parse_station_nos (a station only
        ends up here if it's actually listed; nothing assumed). Multiple
        rows for the same station (temperature + current + pH + ...) all
        merge into that station's own dict, keyed by DbColumn — exactly
        what a dip-event write needs, no further translation required.
    "Next Load" rows (and anything else) aren't consumed yet."""
    rows = db_client._fetchall_with_retry(
        db_cfg,
        f"SELECT TagGroup, TagName, PLCAddress, DataType, DbColumn, StationNos, IsActive "
        f"FROM {db_client._qualify_table(database, table)}",
    )
    wagons: dict = {}
    stations: dict = {}
    for tag_group, tag_name, plc_address, data_type, db_column, station_nos, is_active in rows:
        if is_active is not None and not is_active:
            continue
        if not plc_address:
            continue
        dtype = (data_type or "int16").strip().lower()
        addr = str(plc_address).strip()
        tg = (tag_group or "").strip()

        m = _WAGON_GROUP_RE.match(tg)
        if m:
            wagon_id = m.group(1)
            field = _match_field(tag_name or "", wagon_id)
            if field:
                wagons.setdefault(wagon_id, {})[field] = (addr, dtype)
            continue

        if tg.lower() == "station":
            col = (db_column or "").strip()
            if not col:
                continue
            for stn in _parse_station_nos(station_nos):
                stations.setdefault(stn, {})[col] = (addr, dtype)
            continue

        # "Next Load" or anything unrecognized — not consumed yet.
    return wagons, stations


def _wagon_tag_cache_path() -> Path:
    return _base_dir() / "wagon_tags_cache.json"


_tag_store_cache: dict = {"wagons": {}, "stations": {}}
_tag_store_cache_at = 0.0


def _load_tag_store_definitions(dl_cfg: dict, db_cfg: dict) -> tuple[dict, dict]:
    """(wagons, stations) — see _read_tag_store — or ({}, {}) if no Wagon Tag
    Store table is configured (the caller then falls back to
    userCfg.wagonPartNumberTags for wagons, userCfg.stationParams for
    stations). Reloads at most every TAGS_RELOAD_MIN minutes — this is
    schema-ish config, not a live value, no need to hit the DB every 0.5s
    tick. Falls back to a local JSON cache (same role as the spec's own
    wagon_tags_cache.json) if the live read fails, so a transient DB hiccup
    doesn't blank out every wagon/station's tag mapping."""
    global _tag_store_cache, _tag_store_cache_at
    tbl = dl_cfg["tables"].get("wagonTagStore") or {}
    table_name = (tbl.get("tableName") or "").strip()
    if not table_name:
        return {}, {}
    now = time.monotonic()
    if (_tag_store_cache["wagons"] or _tag_store_cache["stations"]) and (now - _tag_store_cache_at) < TAGS_RELOAD_MIN * 60:
        return _tag_store_cache["wagons"], _tag_store_cache["stations"]
    try:
        wagons, stations = _read_tag_store(db_cfg, tbl.get("database") or None, table_name)
        if wagons or stations:
            _tag_store_cache = {"wagons": wagons, "stations": stations}
            _tag_store_cache_at = now
            try:
                _wagon_tag_cache_path().write_text(json.dumps(_tag_store_cache), encoding="utf-8")
            except Exception:
                pass
            log(f"tag store reloaded from {table_name}: {len(wagons)} wagon(s), {len(stations)} station(s)")
            return wagons, stations
    except Exception as e:
        log(f"tag store read failed ({type(e).__name__}: {e}) — using cache/fallback")
    if not (_tag_store_cache["wagons"] or _tag_store_cache["stations"]):
        try:
            cached = json.loads(_wagon_tag_cache_path().read_text(encoding="utf-8"))
            _tag_store_cache = {
                "wagons": {wid: {f: tuple(v) for f, v in fields.items()} for wid, fields in cached.get("wagons", {}).items()},
                "stations": {int(sid): {c: tuple(v) for c, v in cols.items()} for sid, cols in cached.get("stations", {}).items()},
            }
            _tag_store_cache_at = now
        except Exception:
            pass
    return _tag_store_cache["wagons"], _tag_store_cache["stations"]


# ── This worker's OWN PLC connection — separate state from plc_publisher's
# (a different process entirely, can't share module globals across
# processes anyway), but the exact same connect/reuse/drop shape, and
# reusing plc_publisher's own brand-dispatch + batched-read helpers rather
# than re-implementing them. ─────────────────────────────────────────────
_held_client = None
_held_cfg_key = None

# On request — testing over AnyDesk with nobody watching the console live,
# this log's only entries used to be FAILURES (connect returned False, a
# read raised). Silence looked identical whether everything was working or
# the worker had quietly died hours ago; there was no line anywhere saying
# connectivity or tag reads were actually succeeding. _last_connect_logged_key
# logs "PLC connected OK" once per NEW connection (reset in _drop_held_client
# so a genuine reconnect logs again, not spammed every 0.5s tick while the
# same connection stays held); HEARTBEAT_INTERVAL_S logs a periodic "tag read
# OK" line the same way, so a quick skim of today's log file answers both
# "did it ever connect" and "is it still reading" without watching it live.
_last_connect_logged_key = None
HEARTBEAT_INTERVAL_S = 60
_last_heartbeat_at = 0.0


def _drop_held_client() -> None:
    global _held_client, _held_cfg_key, _last_connect_logged_key
    if _held_client is not None:
        try:
            _held_client.close()
        except Exception:
            pass
    _held_client, _held_cfg_key = None, None
    _last_connect_logged_key = None


def _get_client(plc_cfg: dict):
    global _held_client, _held_cfg_key, _last_connect_logged_key
    key = plc_publisher._cfg_key(plc_cfg)
    if _held_client is not None and _held_cfg_key == key:
        return _held_client
    _drop_held_client()
    client = plc_publisher._plc_client(plc_cfg)
    if client is None:
        return None
    if not client.connect():
        log(f"PLC connect FAILED — connect() returned False "
            f"({plc_cfg.get('brand')} {plc_cfg.get('ip')}:{plc_cfg.get('port')})")
        return None
    _held_client, _held_cfg_key = client, key
    if _last_connect_logged_key != key:
        log(f"PLC connected OK — {plc_cfg.get('brand')} {plc_cfg.get('ip')}:{plc_cfg.get('port')}")
        _last_connect_logged_key = key
    return client


def _log_read_heartbeat(tag_count: int, wagon_count: int) -> None:
    """Periodic positive confirmation that tag reads are actually
    succeeding — logs immediately on the first successful read (module-level
    _last_heartbeat_at starts at 0.0) and then at most once every
    HEARTBEAT_INTERVAL_S, never every 0.5s tick."""
    global _last_heartbeat_at
    now = time.monotonic()
    if now - _last_heartbeat_at < HEARTBEAT_INTERVAL_S:
        return
    _last_heartbeat_at = now
    log(f"tag read OK — {tag_count} tag(s) across {wagon_count} wagon(s)")


_no_tags_logged = False


def _log_no_tags_once() -> None:
    """Connectivity can be fine while there's nothing to read at all — no
    Wagon Tag Store table AND no userCfg.wagonPartNumberTags configured.
    Logged once (not every tick) so this doesn't get silently mistaken for
    "still working, just quiet" when skimming the log."""
    global _no_tags_logged
    if _no_tags_logged:
        return
    _no_tags_logged = True
    log("no wagon tags configured (Wagon Tag Store and wagonPartNumberTags both empty) — nothing to read")


def _read_batch(client, tags: list[tuple[str, str, str]]) -> dict:
    """tags: [(name, address, dtype)] -> {name: value}. Same
    read_tags_batch-over-per-tag convention as plc_publisher._poll_once —
    one combined request, never one request per tag."""
    out = {}
    batch_read = getattr(client, "read_tags_batch", None)
    if batch_read is not None:
        values = batch_read([(address, dtype) for _, address, dtype in tags])
        for name, address, _dtype in tags:
            v = values.get(address)
            out[name] = int(v) if isinstance(v, bool) else v
    else:
        for name, address, dtype in tags:
            v = client.read_tag(address, dtype)
            out[name] = int(v) if isinstance(v, bool) else v
    return out


def _station_param_values(client, station_id, saved_cfg: dict) -> dict:
    """On-demand read of ONE station's configured parameter addresses
    (Actual Temperature/Current/PH, ...) — only called at the moment of a
    dip event, never every tick (see module docstring). FALLBACK path, used
    only when the Wagon Tag Store has no "Station" rows for this station —
    see _station_tag_store_values for the preferred, dynamic path."""
    entries = (saved_cfg.get("stationParams") or {}).get(str(station_id)) or []
    tags, kind_by_tag = [], {}
    for i, p in enumerate(entries):
        addr = (p.get("address") or "").strip()
        if not addr:
            continue
        tag_name = f"__dip_{station_id}_{i}"
        tags.append((tag_name, addr, p.get("type") or "float32"))
        kind_by_tag[tag_name] = p.get("label")
    if not tags:
        return {}
    values = _read_batch(client, tags)
    return {kind_by_tag[name]: v for name, v in values.items() if kind_by_tag.get(name)}


def _station_tag_store_values(client, station_id, station_defs: dict) -> dict:
    """On-demand read of ONE station's Wagon-Tag-Store-configured DbColumn
    mappings — only called at the moment of a dip event. Returns
    {db_column: value} directly: DbColumn in the table IS the real target
    column name already (e.g. "Temperature1", "PHValue", "SetCurrent"), no
    translation needed, unlike the stationParams/PARAM_KINDS fallback above.
    Nothing about which columns or how many a station has is hardcoded —
    whatever _read_tag_store found for this station_id is what gets read."""
    cols = station_defs.get(station_id) or {}
    if not cols:
        return {}
    tags = [(f"__wts_stn_{station_id}_{db_col}", addr, dtype) for db_col, (addr, dtype) in cols.items()]
    values = _read_batch(client, tags)
    out = {}
    for db_col in cols:
        tag_name = f"__wts_stn_{station_id}_{db_col}"
        if tag_name in values:
            out[db_col] = values[tag_name]
    return out


# ── Event queue + DB writer thread — PLC reading never waits on this. ────
_event_queue: "queue.Queue" = queue.Queue()
_TRANSIENT_MARKERS = ("08S01", "08001", "HYT00", "HYT01", "(701)", "(1205)", "(8645)", "Communication link")


def _queue_write(desc: str, fn, wagon_id, get_put, stn, load_no, load_number, event_time) -> None:
    write_csv_row(wagon_id, get_put, stn, load_no, load_number, event_time, "queued")
    _event_queue.put({"desc": desc, "fn": fn})


def _db_writer_loop() -> None:
    while True:
        item = _event_queue.get()
        attempts = 0
        while True:
            try:
                item["fn"]()
                log(f"{item['desc']}: done")
                break
            except Exception as e:
                attempts += 1
                transient = any(code in str(e) for code in _TRANSIENT_MARKERS)
                if transient and attempts < DB_EVENT_RETRIES:
                    log(f"{item['desc']}: DB error (attempt {attempts}/{DB_EVENT_RETRIES}), "
                        f"retrying in {DB_RETRY_SEC}s: {e}")
                    time.sleep(DB_RETRY_SEC)
                    continue
                log(f"{item['desc']}: EVENT FAILED permanently: {type(e).__name__}: {e}")
                break
        _event_queue.task_done()


# ── Event classification (spec §7) ───────────────────────────────────────
def _process_event(dl_cfg: dict, db_cfg: dict, client, saved_cfg: dict, station_defs: dict,
                    wagon_id, get_put: int, stn: int, year: int, month: int, date_: int, load_no: int,
                    load_type, event_time: dt.datetime) -> None:
    load_station = dl_cfg["loadStation"]
    unload_station = dl_cfg["unloadStation"]
    tables = dl_cfg["tables"]
    load_tbl = tables.get("loadData", {})
    part_tbl = tables.get("loadPartDetails", {})
    dip_tbl = tables.get("loadDipTime", {})
    load_number = _composed_load_number(year, month, date_, load_no)

    if load_no == 0:
        log(f"W{wagon_id}: Load No is 0 — nothing written")
        write_csv_row(wagon_id, get_put, stn, load_no, "", event_time, "Load No is 0 - nothing written")
        return

    if get_put == 1 and stn == load_station:
        def _do():
            if db_client.log_row_exists(db_cfg, load_tbl.get("database") or None,
                                         load_tbl.get("tableName"), {"LoadNumber": load_number}):
                log(f"W{wagon_id} new load {load_number}: already present, nothing written")
                return
            # Shift is NVARCHAR in the real table, not numeric — pass the
            # text form, confirmed against the real LoadData/LoadPartDetails
            # schema (both: [Shift] [nvarchar](255) NULL).
            shift = str(_shift_for(event_time))
            db_client.write_log_row(db_cfg, load_tbl.get("database") or None, load_tbl.get("tableName"), {
                "LoadNumber": load_number, "LoadInTime": event_time, "LoadOutTime": event_time,
                "LoadType": str(load_type) if load_type is not None else None,
                "Shift": shift, "Operator": "NA", "Status": 0,
                "SetCurrentAnodic": 0, "SetCurrentZinc": 0,
            })
            # Spec §7.1 step 4: LoadPartDetails gets a basic row too, keyed
            # by LoadNumber + DateTimeCol=t. On request: this plant's real
            # LoadPartDetails has NO Shift/Operator/Status columns at all —
            # it's instead built around Part-Master-style fields (PartNumber/
            # PartName/CustomerName/SurfaceAreaPerPart/.../LoadType — the
            # same 8 fields Part Master already shows), confirmed from the
            # real CREATE TABLE script. Only LoadNumber/DateTimeCol/LoadType
            # are populated here for now; the richer Part-Master-style
            # fields need a "next load" PLC tag/selection this app doesn't
            # have wired up yet (see CLAUDE.md's Data Logger feature note —
            # same "Next Load fields, explicitly deferred" item as before,
            # now with the exact real column names confirmed). Optional:
            # only written if a table name is actually configured.
            if part_tbl.get("tableName"):
                # LoadType is INT here (unlike LoadData's own NVARCHAR
                # LoadType column, confirmed from the real schemas — same
                # column name, different type per table) — pass it through
                # as the raw int, not str().
                db_client.write_log_row(db_cfg, part_tbl.get("database") or None, part_tbl.get("tableName"), {
                    "LoadNumber": load_number, "DateTimeCol": event_time,
                    "LoadType": load_type,
                })
        _queue_write(f"W{wagon_id} new load {load_number}", _do, wagon_id, get_put, stn, load_no, load_number, event_time)
        return

    if get_put == 1:  # dip out at a process station
        def _do():
            # Dynamic path first (Wagon Tag Store's own "Station" rows —
            # DbColumn already names the real column, no translation, and
            # covers whatever stations/columns that table actually lists,
            # ranges included); the old per-station stationParams config
            # only as a fallback for a station the tag store doesn't cover.
            if stn in station_defs:
                set_vals = _station_tag_store_values(client, stn, station_defs)
            else:
                vals = _station_param_values(client, stn, saved_cfg)
                set_vals = {_KIND_TO_COLUMN[k]: v for k, v in vals.items() if k in _KIND_TO_COLUMN}
            set_vals.update({"DipOutTime": event_time, "Status": 1, "isStationDipTimeExceed": 0})
            affected, warnings = db_client.write_log_row(
                db_cfg, dip_tbl.get("database") or None, dip_tbl.get("tableName"), set_vals,
                key={"LoadNumber": load_number, "StationNo": stn, "Status": 0},
            )
            if warnings:
                log(f"W{wagon_id} dip out @ {stn}: column warning(s) {warnings}")
            if not affected:
                log(f"W{wagon_id} dip out @ {stn}: no open LoadDipTime row (Status=0) — nothing to close")
        _queue_write(f"W{wagon_id} dip out @ {stn}", _do, wagon_id, get_put, stn, load_no, load_number, event_time)
        return

    if get_put == 2 and stn == unload_station:
        def _do():
            affected, _w = db_client.write_log_row(
                db_cfg, load_tbl.get("database") or None, load_tbl.get("tableName"),
                {"LoadOutTime": event_time, "Status": 1}, key={"LoadNumber": load_number, "Status": 0},
            )
            if not affected:
                log(f"W{wagon_id} load finished {load_number}: load not open")
        _queue_write(f"W{wagon_id} load finished {load_number}", _do, wagon_id, get_put, stn, load_no, load_number, event_time)
        return

    # get_put == 2, a process station — dip in
    def _do():
        if db_client.log_row_exists(db_cfg, dip_tbl.get("database") or None,
                                     dip_tbl.get("tableName"), {"LoadNumber": load_number, "StationNo": stn}):
            log(f"W{wagon_id} dip in @ {stn}: already present, nothing written")
            return
        db_client.write_log_row(db_cfg, dip_tbl.get("database") or None, dip_tbl.get("tableName"), {
            "LoadNumber": load_number, "StationNo": stn,
            "DipInTime": event_time, "DipOutTime": event_time, "Status": 0,
        })
    _queue_write(f"W{wagon_id} dip in @ {stn}", _do, wagon_id, get_put, stn, load_no, load_number, event_time)


# ── Per-wagon stable-read tracking (spec §5, adapted to this app's 0.5s
# poll cadence instead of a dedicated read loop). ────────────────────────
class _WagonState:
    __slots__ = ("last_signature", "stable_count", "last_processed")

    def __init__(self):
        self.last_signature = None
        self.stable_count = 0
        self.last_processed = None


_wagon_states: dict = {}


def _poll_once(dl_cfg: dict, saved_cfg: dict, plc_cfg: dict, db_cfg: dict) -> None:
    client = _get_client(plc_cfg)
    if client is None:
        return

    # Wagon Tag Store (database-driven, dbo.PY_Wagon_TagStore-style — kept
    # as a genuinely SEPARATE source on request) is used first, when Data
    # Logger Config has a table configured for it; the existing Station
    # Info "Configure Part Number Tags" panel (userCfg.wagonPartNumberTags
    # — "the common one") is the fallback whenever it isn't, so this works
    # standalone immediately and can switch to the shared config later with
    # no code change, just clearing that one table name. station_defs (the
    # tag store's own "Station" rows) has no fallback equivalent built from
    # wagonPartNumberTags — _process_event falls back to stationParams
    # per-station config instead, only for a station station_defs doesn't
    # cover (see _station_tag_store_values / _station_param_values).
    wagon_defs, station_defs = _load_tag_store_definitions(dl_cfg, db_cfg)
    if wagon_defs:
        wagon_ids = list(wagon_defs.keys())
        tags = [(f"__wts_{wid}_{field}", addr, dtype)
                for wid, fields in wagon_defs.items() for field, (addr, dtype) in fields.items()]

        def _tag_name(wid, field):
            return f"__wts_{wid}_{field}"
    else:
        wagon_cfg = saved_cfg.get("wagonPartNumberTags") or {}
        wagon_ids = list(wagon_cfg.keys())
        tags = plc_publisher._wagon_part_number_source_tags(saved_cfg)

        def _tag_name(wid, field):
            return plc_publisher.wagon_part_source_tag_name(wid, field)

    if not tags:
        _log_no_tags_once()
        return
    try:
        values = _read_batch(client, tags)
    except Exception as e:
        log(f"PLC read failed this tick: {type(e).__name__}: {e} — reconnecting next tick")
        _drop_held_client()
        return
    _log_read_heartbeat(len(tags), len(wagon_ids))

    for wagon_id in wagon_ids:
        raw = {field: values.get(_tag_name(wagon_id, field)) for field in REQUIRED_FIELDS + OPTIONAL_FIELDS}
        if any(raw[f] is None for f in REQUIRED_FIELDS):
            continue
        try:
            get_put = int(raw["GETPUT"]); stn = int(raw["STNNO"])
            year = int(raw["YEAR"]); month = int(raw["MONTH"]); date_ = int(raw["DATE"])
            load_no = int(raw["LOADNO"])
            hour = int(raw["HOUR"]) if raw["HOUR"] is not None else None
            minute = int(raw["MINUTE"]) if raw["MINUTE"] is not None else None
            second = int(raw["SECOND"]) if raw["SECOND"] is not None else None
            load_type = raw["LOADTYPE"]
        except (TypeError, ValueError):
            continue
        if get_put not in (1, 2):
            continue

        # Hour/Minute/Second refine the signature too when available (spec
        # §5's own signature includes them) — otherwise two genuinely
        # different events on the same day with the same load number could
        # be mistaken for "already processed". None,None,None (the common-
        # config fallback, which never has these) is just a constant part
        # of every signature in that mode — harmless, changes nothing there.
        sig = (get_put, stn, year, month, date_, load_no, hour, minute, second)
        st = _wagon_states.setdefault(wagon_id, _WagonState())
        if sig == st.last_signature:
            st.stable_count += 1
        else:
            st.last_signature = sig
            st.stable_count = 1
        if st.stable_count < STABLE_READS or sig == st.last_processed:
            continue
        st.last_processed = sig

        # Exact PLC event time when Hour/Minute/Second are available (from
        # the Wagon Tag Store); PC clock otherwise — same "invalid -> PC
        # time" fallback the spec itself documents, now also covering an
        # out-of-range PLC value (e.g. hour=99) via the ValueError catch.
        if hour is not None and minute is not None and second is not None:
            try:
                event_time = dt.datetime(2000 + year, month, date_, hour, minute, second)
            except ValueError:
                event_time = dt.datetime.now()
        else:
            event_time = dt.datetime.now()

        try:
            _process_event(dl_cfg, db_cfg, client, saved_cfg, station_defs, wagon_id,
                            get_put, stn, year, month, date_, load_no, load_type, event_time)
        except Exception as e:
            log(f"W{wagon_id}: event processing error: {type(e).__name__}: {e}")


def run_forever() -> None:
    """The worker's own entrypoint — invoked via `main.py --datalogger-worker`
    (see restart_worker below). Never returns; any unexpected exception is
    logged and the outer loop restarts after a short pause (spec's "never
    dies" rule) rather than letting the process exit."""
    log("=== Data Logger worker starting ===")
    threading.Thread(target=_db_writer_loop, daemon=True).start()
    last_purge_day = None
    while True:
        try:
            today = dt.date.today()
            if today != last_purge_day:
                _purge_old_logs()
                last_purge_day = today

            plc_cfg = config_store.load_json("savedPlcConfig.json")
            if not plc_cfg or not (plc_cfg.get("ip") or "").strip():
                _drop_held_client()
                time.sleep(POLL_INTERVAL_S)
                continue
            db_cfg = config_store.load_json("savedDbConfig.json")
            if not db_cfg or not (db_cfg.get("server") or "").strip() or db_client is None:
                time.sleep(POLL_INTERVAL_S)
                continue
            saved_cfg = config_store.load_json("savedUserConfig.json") or {}
            dl_cfg = _load_datalogger_config()
            _poll_once(dl_cfg, saved_cfg, plc_cfg, db_cfg)
        except Exception as e:
            log(f"MAIN LOOP ERROR (continuing): {type(e).__name__}: {e}")
        time.sleep(POLL_INTERVAL_S)


# ── Process model — singleton kill + detached respawn ────────────────────
# Called once by main.py on every normal start (manual double-click today;
# any future auto-start the same way) — BEFORE uvicorn.run, never after.
def _is_pid_alive(pid: int) -> bool:
    if sys.platform != "win32":
        return False
    try:
        result = subprocess.run(
            ["tasklist", "/FI", f"PID eq {pid}"], capture_output=True, text=True, timeout=5,
        )
        return str(pid) in (result.stdout or "")
    except Exception:
        return False


def _kill_pid(pid: int) -> None:
    try:
        subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"], capture_output=True, timeout=5)
    except Exception as e:
        log(f"could not stop previous worker (pid {pid}): {type(e).__name__}: {e}")


def stop_worker() -> None:
    """Called instead of restart_worker() when Data Logger is switched off
    (App Builder's "Data Logger Config" page unchecked — see main.py's
    `_datalogger_enabled()`) — stops whatever worker this app started last
    time, if it's still running, and removes the PID file. Without this, a
    worker started by an EARLIER build that had logging enabled would keep
    running forever, unmanaged, even after a later build turns it off —
    same best-effort/short-timeout/never-raises shape as restart_worker."""
    try:
        pf = pid_file()
        if pf.exists():
            try:
                old_pid = int(pf.read_text().strip())
            except (ValueError, OSError):
                old_pid = None
            if old_pid and _is_pid_alive(old_pid):
                log(f"Data Logger disabled — stopping worker (pid {old_pid})")
                _kill_pid(old_pid)
            pf.unlink(missing_ok=True)
    except Exception as e:
        print(f"[LOGGER] stop_worker failed (main app continues normally): "
              f"{type(e).__name__}: {e}", flush=True)


def restart_worker() -> None:
    """Stops whatever worker this app started last time (if it's still
    running) and spawns a fresh, fully detached one — so there's never more
    than one logging at once, and a stale worker from an earlier/crashed
    run never lingers. Everything here is best-effort with short timeouts
    and swallows its own exceptions: this must never delay or break the
    main app's own startup ("should not affect application load")."""
    try:
        pf = pid_file()
        if pf.exists():
            try:
                old_pid = int(pf.read_text().strip())
            except (ValueError, OSError):
                old_pid = None
            if old_pid and _is_pid_alive(old_pid):
                log(f"stopping previous worker (pid {old_pid})")
                _kill_pid(old_pid)

        if getattr(sys, "frozen", False):
            args = [sys.executable, "--datalogger-worker"]
        else:
            # Must be main.py — its own "if __name__ == '__main__'" block is
            # what dispatches --datalogger-worker to run_forever() below.
            # datalogger.py itself (this module's own __file__) has no such
            # guard, so running IT directly would just import this module
            # and exit immediately, never calling run_forever() at all.
            main_py = Path(__file__).resolve().parent / "main.py"
            args = [sys.executable, str(main_py), "--datalogger-worker"]

        creationflags = 0
        if sys.platform == "win32":
            creationflags = (
                getattr(subprocess, "DETACHED_PROCESS", 0x00000008)
                | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x00000200)
                | getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
            )
        proc = subprocess.Popen(
            args, creationflags=creationflags, close_fds=True,
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        pf.parent.mkdir(parents=True, exist_ok=True)
        pf.write_text(str(proc.pid), encoding="utf-8")
        log(f"started new worker (pid {proc.pid})")
    except Exception as e:
        print(f"[LOGGER] restart_worker failed — main app continues normally, "
              f"but no data logger is running: {type(e).__name__}: {e}", flush=True)
