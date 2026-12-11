"""Live PLC tag polling for tank "has load" status AND wagon location.

Runs continuously (always, not behind SCADA_MOCK) alongside the rest of the
backend. On every tick it:
  1. Re-reads the saved PLC connection config, tank tags, and wagon location
     tags — so editing the Tank Tags / Wagon Tags page or the PLC Connection
     Test screen takes effect on the very next poll, no restart needed.
  2. Skips entirely (idles) if no PLC is configured yet, or no tag at all
     (tank or wagon) has a PLC address set — a tank/wagon with no address
     simply never gets a live value (no mock fallback).
  3. Reuses ONE PLC connection across every tick (tank and wagon tags share
     it too, not a separate one each) rather than reconnecting every 1.5s —
     confirmed on real hardware (an FX5U over MC protocol) that this PLC's
     Ethernet port doesn't tolerate connection-per-request/connection churn
     well; a long-lived connection, reused across many reads and only
     reconnected on failure or a config change, is the pattern proven to
     work (see mitsubishi_client.py and the Quick Test EXE's plc_test_logger.py,
     which both do the same). Reads every configured tag at its OWN
     configured data type (bool / int16 / uint16 / int32 / uint32 / float32
     — see tagConfig.js's TAG_DATA_TYPES, same ids the PLC client layer
     itself accepts), and publishes it into the TagStore under that tag's
     configured NAME — the exact same store POST /api/tags writes to, so
     the frontend's existing live WebSocket stream delivers it with no
     changes on that end:
       - a tank counts as "loaded" on any non-zero value, not just a bare
         boolean 1 (see WagonScada3D.jsx's tankTags live-override effect)
       - a wagon's tag value is read as a tank NUMBER — the wagon moves
         there (see WagonScada3D.jsx's wagonTags live-override effect)
     Any read failure (bad tag address, or the connection itself going bad)
     drops the held connection so the next tick reconnects cleanly, rather
     than keep hammering a socket that may already be dead.
"""

import asyncio
import datetime as dt
import sys
import time
from pathlib import Path

import config_store
from tag_store import TagStore

# PLC brand drivers now live in sanket_librarys/ as private, pip-installed
# packages (protovec-mc-driver/protovec-siemens-driver/protovec-omron-driver)
# — never committed to git (see .gitignore). Each is independently guarded:
# a brand whose driver isn't installed in THIS venv just stays unselectable
# in _plc_client() below (falls through to None, same as an unknown brand
# already did) instead of taking down the whole app at import time.
try:
    from protovec_mc_driver import MitsubishiClient
except ImportError as _mc_import_err:
    print(f"[PLC] protovec-mc-driver unavailable — Mitsubishi brand will stay unusable: "
          f"{type(_mc_import_err).__name__}: {_mc_import_err}", flush=True)
    MitsubishiClient = None
try:
    from protovec_siemens_driver import SiemensClient
except ImportError as _siemens_import_err:
    print(f"[PLC] protovec-siemens-driver unavailable — Siemens brand will stay unusable: "
          f"{type(_siemens_import_err).__name__}: {_siemens_import_err}", flush=True)
    SiemensClient = None
try:
    from protovec_omron_driver import OmronClient
except ImportError as _omron_import_err:
    print(f"[PLC] protovec-omron-driver unavailable — Omron brand will stay unusable: "
          f"{type(_omron_import_err).__name__}: {_omron_import_err}", flush=True)
    OmronClient = None

try:
    import db_client
except ImportError as _db_import_err:
    # pymssql not installed/importable in THIS process — the Part Number
    # column simply stays dark (see _resolve_wagon_part_numbers) rather than
    # taking down the rest of PLC polling, which must keep working
    # regardless. Logged unconditionally (not behind DEBUG_LOG) because a
    # deployed exe silently missing this is exactly the "Part Number always
    # reads 0/null" symptom with nothing in the console to explain it —
    # most commonly pymssql's own DLLs not having been bundled into the exe
    # (see exe_builder.py's --collect-all pymssql).
    print(f"[DB] db_client unavailable — Part Number column will stay empty: "
          f"{type(_db_import_err).__name__}: {_db_import_err}", flush=True)
    db_client = None

POLL_INTERVAL_S = 0.5  # was 1.5 — the one real source of tag-change latency

# ── Default connectivity/monitoring log — ALWAYS on, not behind DEBUG_LOG
# and not behind Data Logger Config being enabled (datalogger.py's own
# logs/log_*.txt only exists when that separate opt-in worker is running).
# On request, after a client-site deployment where the PLC wasn't actually
# connected: app start, console-visible, confirmed fine over AnyDesk — but
# there was nothing durable to check afterward, and no DEFAULT log at all if
# nobody happened to be watching the console live. This is that default:
# written by THIS module specifically because it's the one piece that always
# runs in every deployment (unlike the optional Data Logger worker), to its
# own logs/plc_log_<date>.txt (kept separate from datalogger.py's own log
# file — two different processes/concerns, each still simple to find in the
# same logs/ folder). Same daily-file + console + retention-purge shape as
# datalogger.py's log(), independently implemented since these are two
# separate processes that can't share Python module state.
_LOG_RETENTION_DAYS = 10


def _log_base_dir() -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent


def _log_path(day: dt.date) -> Path:
    d = _log_base_dir() / "logs"
    d.mkdir(parents=True, exist_ok=True)
    return d / f"plc_log_{day.isoformat()}.txt"


def log(msg: str) -> None:
    line = f"{dt.datetime.now().isoformat(sep=' ', timespec='seconds')}  {msg}"
    print(f"[PLC-LOG] {line}", flush=True)
    try:
        with open(_log_path(dt.date.today()), "a", encoding="utf-8") as f:
            f.write(line + "\n")
    except Exception:
        pass  # logging itself must never take down polling


def _purge_old_logs() -> None:
    cutoff = dt.date.today() - dt.timedelta(days=_LOG_RETENTION_DAYS)
    d = _log_base_dir() / "logs"
    if not d.is_dir():
        return
    for f in d.glob("plc_log_*.txt"):
        try:
            day = dt.date.fromisoformat(f.stem[len("plc_log_"):])
            if day < cutoff:
                f.unlink()
        except Exception:
            pass


# Logged once per new connection (reset on drop/reconnect) / once per "no
# PLC configured"/"no tags configured" state / at most once a minute for a
# successful read — never every 0.5s tick, or the file would be unusable
# within hours. Mirrors the exact same gating shape added to datalogger.py.
_last_connect_logged_key = None
_HEARTBEAT_INTERVAL_S = 60
_last_heartbeat_at = 0.0
_no_plc_logged = False
_no_tags_logged = False

# Held across ticks so the connection is reused instead of reconnected every
# poll — see the module docstring. _cfg_key lets a PLC Connection Test page
# edit force a fresh connection with the new settings on the very next poll.
_held_client = None
_held_cfg_key = None


def _cfg_key(cfg: dict):
    return (cfg.get("brand"), cfg.get("ip"), cfg.get("port"), cfg.get("plcType"), cfg.get("commType"),
            cfg.get("rack"), cfg.get("slot"), cfg.get("destNode"), cfg.get("srcNode"), cfg.get("timeout"))


def _drop_held_client():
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
    key = _cfg_key(plc_cfg)
    if _held_client is not None and _held_cfg_key == key:
        return _held_client
    _drop_held_client()
    client = _plc_client(plc_cfg)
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


def _plc_client(cfg: dict):
    brand = cfg.get("brand")
    ip = cfg.get("ip", "")
    if brand == "siemens" and SiemensClient is not None:
        return SiemensClient(ip, int(cfg.get("port") or 102), int(cfg.get("rack") or 0), int(cfg.get("slot") or 0))
    if brand == "omron" and OmronClient is not None:
        return OmronClient(ip, cfg.get("destNode") or "0.0.0", cfg.get("srcNode") or "0.127.0", float(cfg.get("timeout") or 2))
    if brand == "mitsubishi" and MitsubishiClient is not None:
        return MitsubishiClient(ip, int(cfg.get("port") or 5002), cfg.get("plcType") or "Q", cfg.get("commType") or "binary")
    return None


def _addressed_tags(saved_cfg: dict, key: str, default_type: str) -> list[tuple[str, str, str]]:
    """[(tagName, plcAddress, dataType), ...] for every tag under
    savedUserConfig.json's `key` (tankTags or wagonTags) that has BOTH a
    name and a PLC address configured."""
    out = []
    for tag in (saved_cfg.get(key) or {}).values():
        name = (tag.get("name") or "").strip()
        address = (tag.get("address") or "").strip()
        if name and address:
            out.append((name, address, tag.get("type") or default_type))
    return out


def _wagon_bool_subtags(saved_cfg: dict, keys: tuple[str, ...]) -> list[tuple[str, str, str]]:
    """[(tagName, plcAddress, "bool"), ...] for every wagon's configured
    sub-tag under one of `keys` (Wagon Tags page) that has both a name and
    a PLC address set. Always bool — these are bit tags, not user-selectable."""
    out = []
    for tag in (saved_cfg.get("wagonTags") or {}).values():
        for key in keys:
            sub = tag.get(key) or {}
            name = (sub.get("name") or "").strip()
            address = (sub.get("address") or "").strip()
            if name and address:
                out.append((name, address, "bool"))
    return out


def _lift_tags(saved_cfg: dict) -> list[tuple[str, str, str]]:
    """Every wagon's configured up-lift/down-lift tag (Wagon Tags page)."""
    return _wagon_bool_subtags(saved_cfg, ("upLiftTag", "downLiftTag"))


def _mode_tags(saved_cfg: dict) -> list[tuple[str, str, str]]:
    """Every wagon's configured Auto/Manual/Service mode tag (Wagon Tags page)."""
    return _wagon_bool_subtags(saved_cfg, ("autoTag", "manualTag", "serviceTag"))


def _tray_slide_tags(saved_cfg: dict) -> list[tuple[str, str, str]]:
    """Every configured dip tray's own slide-direction tag (Dip Tray
    Config) that has both a name and a PLC address set — skipped
    otherwise, same "blank = not configured" convention as every other
    optional tag here; the frontend then falls back to its own simulated
    rule (see WagonScada3D.jsx's Wagon3D). Unlike wagonTags (a dict keyed
    by wagon id), dipTrays is a flat list — one entry per wagon that
    actually has a tray, fully opt-in (Dip Tray Config)."""
    out = []
    for dt in saved_cfg.get("dipTrays") or []:
        tag = dt.get("slideTag") or {}
        name = (tag.get("name") or "").strip()
        address = (tag.get("address") or "").strip()
        if name and address:
            out.append((name, address, tag.get("type") or "bool"))
    return out


def station_param_tag_name(station_id, index: int) -> str:
    """The published tag NAME for one station parameter entry (Station Info
    page's flexible label/address/type/unit list) — synthesized, since the
    user only configures a label/unit for display, not a separate tag name.
    Shared convention with the frontend (WagonScada3D.jsx's
    stationParamValues), which must look values up under this exact name."""
    return f"STATION_{station_id}_P{index}"


def _station_param_tags(saved_cfg: dict) -> list[tuple[str, str, str]]:
    """[(tagName, plcAddress, dataType), ...] for every station's configured
    parameter entries (Station Info page) that have an address set — zero or
    more per station, nothing required."""
    out = []
    for station_id, params in (saved_cfg.get("stationParams") or {}).items():
        for i, p in enumerate(params or []):
            address = (p.get("address") or "").strip()
            if address:
                out.append((station_param_tag_name(station_id, i), address, p.get("type") or "float32"))
    return out


def station_load_number_tag_name(station_id) -> str:
    """The published tag NAME for a station's Load Number — a single
    dedicated per-station tag (Station Info page's own "LOAD NUMBER"
    column), unlike the flexible stationParams list. Shared convention with
    the frontend (WagonScada3D.jsx's stationParamValues)."""
    return f"STATION_{station_id}_LOADNUM"


def _load_number_tags(saved_cfg: dict) -> list[tuple[str, str, str]]:
    """[(tagName, plcAddress, dataType), ...] for every station's configured
    Load Number address. Data type used to be hardcoded "int16" — now a
    single user-selectable type shared by every station (Station Info
    Column Config page's LOAD NO TAG column header), stored in
    userCfg.stationLoadNumberType; "int16" remains the default for any
    config saved before that field existed."""
    data_type = saved_cfg.get("stationLoadNumberType") or "int16"
    out = []
    for station_id, address in (saved_cfg.get("stationLoadNumbers") or {}).items():
        addr = (address or "").strip()
        if addr:
            out.append((station_load_number_tag_name(station_id), addr, data_type))
    return out


def station_extra_col_tag_name(station_id, col_id) -> str:
    """The published tag NAME for one user-added custom column's per-station
    address (Station Info Column Config page's "+ Add Column"). Shared
    convention with the frontend (WagonScada3D.jsx's stationExtraLiveValues),
    which must look values up under this exact name."""
    return f"STATION_{station_id}_X_{col_id}"


def _station_extra_col_tags(saved_cfg: dict) -> list[tuple[str, str, str]]:
    """[(tagName, plcAddress, dataType), ...] for every station's configured
    custom-column address (Column Config page's user-added columns) that has
    an address set. dataType comes from that column's own definition."""
    cols_by_id = {c.get("id"): c for c in (saved_cfg.get("stationExtraCols") or [])}
    out = []
    for station_id, addrs in (saved_cfg.get("stationExtraValues") or {}).items():
        for col_id, address in (addrs or {}).items():
            addr = (address or "").strip()
            col = cols_by_id.get(col_id)
            if addr and col:
                out.append((station_extra_col_tag_name(station_id, col_id), addr, col.get("dataType") or "float32"))
    return out


def settings_field_tag_name(page_id, field_id, station_id) -> str:
    """The published tag NAME for one Settings sub-screen's own per-station
    address field (e.g. the Temperature screen's Low/High Set Point) — same
    per-station address-column shape as station_extra_col_tag_name, but
    scoped under its own settingsFieldAddresses structure rather than the
    generic Column Config "+Add Column" one, since a Settings screen's own
    fields are fixed by that screen's design (declared once in its own
    component), not user-named. Shared convention with the frontend
    (TemperatureSettingsPage.jsx and any later Settings sub-screen built the
    same way), which must look values up under this exact name."""
    return f"STATION_{station_id}_SET_{page_id}_{field_id}"


def _settings_field_tags(saved_cfg: dict) -> list[tuple[str, str, str]]:
    """[(tagName, plcAddress, dataType), ...] for every Settings sub-screen's
    configured per-station address field that has an address set. dataType
    is ONE per (pageId, fieldId) — same shared-by-column, not per-station,
    shape as a Column Config "+Add Column" column's dataType — sourced from
    saved_cfg["settingsFieldTypes"][pageId][fieldId], user-editable via a
    dropdown in that field's column header (TemperatureSettingsPage.jsx);
    defaults to "int16" when never set, same default the frontend's
    getSettingsFieldType (tagConfig.js) falls back to."""
    field_types = saved_cfg.get("settingsFieldTypes") or {}
    out = []
    for page_id, fields in (saved_cfg.get("settingsFieldAddresses") or {}).items():
        page_types = field_types.get(page_id) or {}
        for field_id, addrs in (fields or {}).items():
            dtype = page_types.get(field_id) or "int16"
            for station_id, address in (addrs or {}).items():
                addr = (address or "").strip()
                if addr:
                    out.append((settings_field_tag_name(page_id, field_id, station_id), addr, dtype))
    return out


# ── Part Number column — wagon event tags + a DB lookup ───────────────────
# Each wagon logs its last Get/Put event: which station, what load, and
# when. A Put (not Get) carries a load identity worth looking up — see
# _resolve_wagon_part_numbers below, which runs after every poll's batch
# read. Source of truth for the 6 required addresses per wagon:
# userCfg.wagonPartNumberTags, keyed by wagon id (string) ->
# {getPut, stnNo, year, month, date, loadNo}, configured on the Station Info
# Column Config page's "⚙ Configure Part Number Tags" panel.
_PART_NUMBER_FIELDS = (
    ("getPut", "GETPUT", "int16"),
    ("stnNo",  "STNNO",  "int16"),
    ("year",   "YEAR",   "int16"),
    ("month",  "MONTH",  "int16"),
    ("date",   "DATE",   "int16"),
    ("loadNo", "LOADNO", "uint16"),
)


def wagon_part_source_tag_name(wagon_id, suffix: str) -> str:
    """The published tag NAME for one of a wagon's 6 Part-Number source
    tags — synthesized (see _PART_NUMBER_FIELDS for the suffixes used)."""
    return f"W{wagon_id}_PN_{suffix}"


def _wagon_part_number_source_tags(saved_cfg: dict) -> list[tuple[str, str, str]]:
    """[(tagName, plcAddress, dataType), ...] for every wagon's configured
    Part Number source tag (all 6 required, but reads whichever has an
    address set — see _resolve_wagon_part_numbers for what happens when one
    is missing)."""
    out = []
    for wagon_id, tags in (saved_cfg.get("wagonPartNumberTags") or {}).items():
        for cfg_key, suffix, dtype in _PART_NUMBER_FIELDS:
            address = ((tags or {}).get(cfg_key) or "").strip()
            if address:
                out.append((wagon_part_source_tag_name(wagon_id, suffix), address, dtype))
    return out


def station_part_number_tag_name(station_id) -> str:
    """The published tag NAME for a station's live Part Number — looked up
    from the DB, not read straight off the PLC. Shared convention with the
    frontend (WagonScada3D.jsx's partNumberValues)."""
    return f"STATION_{station_id}_PARTNUMBER"


# Latches the composed load-number string last looked up per wagon, so a
# wagon sitting at Get/Put == 2 across many poll ticks doesn't re-query the
# DB every 0.5s — only a genuinely new Put event (a different composed
# string) triggers another lookup. Reset on the wagon's next Get (1) — see
# the get_put == 1 branch below — so that if the SAME composed load number
# ever comes around again on a later Put, it's treated as a fresh event
# instead of being silently skipped as "unchanged" (this was the cause of
# the app occasionally missing a Part Number that Movicon showed correctly:
# Movicon reads the raw tags live with no such dedupe).
_last_part_lookup: dict[str, str] = {}


def _resolve_wagon_part_numbers(saved_cfg: dict, store: TagStore, values_by_name: dict) -> None:
    wagon_cfg = saved_cfg.get("wagonPartNumberTags") or {}
    if not wagon_cfg:
        if DEBUG_LOG:
            print("[DB] no wagonPartNumberTags configured — Part Number stays empty", flush=True)
        return
    if db_client is None:
        if DEBUG_LOG:
            print("[DB] db_client is None (pymssql import failed earlier — see startup log) "
                  "— Part Number stays empty", flush=True)
        return
    db_cfg = config_store.load_json("savedDbConfig.json")
    if not db_cfg or not (db_cfg.get("server") or "").strip():
        if DEBUG_LOG:
            print("[DB] savedDbConfig.json has no server set — Part Number stays empty", flush=True)
        return

    for wagon_id, _tags in wagon_cfg.items():
        raw = {suffix: values_by_name.get(wagon_part_source_tag_name(wagon_id, suffix))
               for _, suffix, _dt in _PART_NUMBER_FIELDS}
        if any(v is None for v in raw.values()):
            if DEBUG_LOG:
                missing = [suffix for suffix, v in raw.items() if v is None]
                print(f"[DB] W{wagon_id}: missing source tag(s) {missing} "
                      f"(not configured, or PLC hasn't answered yet) — skipping", flush=True)
            continue  # one of the 6 required tags isn't configured/answered yet

        try:
            get_put = int(raw["GETPUT"])
            stn_no  = int(raw["STNNO"])
            year    = int(raw["YEAR"])
            month   = int(raw["MONTH"])
            date    = int(raw["DATE"])
            load_no = int(raw["LOADNO"])
        except (TypeError, ValueError) as e:
            if DEBUG_LOG:
                print(f"[DB] W{wagon_id}: non-numeric source tag value {raw!r} ({e}) — skipping", flush=True)
            continue

        if get_put == 1:
            # Get event — on request, the station no longer keeps showing
            # its last Part Number once the wagon has picked the load back
            # up; clear it immediately. Also drop this wagon's dedupe entry
            # so the next Put (even one with the exact same composed load
            # number as before) always triggers a fresh DB lookup + publish
            # rather than being skipped as "unchanged".
            _last_part_lookup.pop(wagon_id, None)
            if stn_no > 0:
                store.set_many([(station_part_number_tag_name(stn_no), "", "")])
            if DEBUG_LOG:
                print(f"[DB] W{wagon_id}: GETPUT=1 (Get) — cleared Part Number at station {stn_no}", flush=True)
            continue

        if get_put != 2 or stn_no <= 0:
            if DEBUG_LOG:
                print(f"[DB] W{wagon_id}: GETPUT={get_put} STNNO={stn_no} — not a Put event, skipping", flush=True)
            continue  # only a Put event with a real station number is worth looking up

        # PLC stores the year as 2 digits (26 = 2026) — see CLAUDE.md.
        composed = f"{2000 + year}/{month:02d}/{date:02d}-{load_no}"
        if _last_part_lookup.get(wagon_id) == composed:
            continue

        try:
            part_name = db_client.query_part_name(db_cfg, composed)
        except Exception as e:
            if DEBUG_LOG:
                print(f"[DB] PartName lookup failed for W{wagon_id} ({composed}): {type(e).__name__}: {e}", flush=True)
            continue  # leave _last_part_lookup alone so the next tick retries

        _last_part_lookup[wagon_id] = composed
        if part_name:
            store.set_many([(station_part_number_tag_name(stn_no), part_name, "")])
            if DEBUG_LOG:
                print(f"[DB]   W{wagon_id} Put {composed} -> station {stn_no} PartName={part_name!r}", flush=True)
        elif DEBUG_LOG:
            # Query ran fine but no [dbo].[LoadPartDetails] row matched this
            # exact LoadNumber string — composed is logged so it can be
            # pasted straight into SSMS to check for a formatting mismatch
            # (e.g. zero-padding, separators) against what's actually stored.
            print(f"[DB]   W{wagon_id} Put — no LoadPartDetails row for LoadNumber={composed!r}, "
                  f"station {stn_no} Part Number stays unset", flush=True)


# TEMP DEBUG — prints every poll's PLC connection + each tag's live read to
# the console (this shows up in the exe's own console window too, since it's
# built without --noconsole), so values can be eyeballed live against
# another HMI (e.g. Movicon) while diagnosing why a tank isn't showing
# loaded. Remove this flag + the print() calls below once that's resolved.
DEBUG_LOG = True


def _log_read_heartbeat(tag_count: int) -> None:
    """Periodic positive confirmation that tag reads are actually
    succeeding — logs immediately on the first successful read of this
    process's lifetime, then at most once every _HEARTBEAT_INTERVAL_S,
    never every 0.5s tick."""
    global _last_heartbeat_at
    now = time.monotonic()
    if now - _last_heartbeat_at < _HEARTBEAT_INTERVAL_S:
        return
    _last_heartbeat_at = now
    log(f"tag read OK — {tag_count} tag(s)")


def _poll_once(store: TagStore) -> None:
    global _no_plc_logged, _no_tags_logged
    plc_cfg = config_store.load_json("savedPlcConfig.json")
    if not plc_cfg or not (plc_cfg.get("ip") or "").strip():
        _drop_held_client()  # config cleared — don't keep a stale connection around
        if not _no_plc_logged:
            _no_plc_logged = True
            log("no PLC connection configured yet — set one up on PLC Connection Test")
        return
    _no_plc_logged = False
    user_cfg = config_store.load_json("savedUserConfig.json") or {}
    tags = (_addressed_tags(user_cfg, "tankTags", "bool")
            + _addressed_tags(user_cfg, "wagonTags", "int16")
            + _lift_tags(user_cfg)
            + _mode_tags(user_cfg)
            + _tray_slide_tags(user_cfg)
            + _station_param_tags(user_cfg)
            + _load_number_tags(user_cfg)
            + _station_extra_col_tags(user_cfg)
            + _settings_field_tags(user_cfg)
            + _wagon_part_number_source_tags(user_cfg))
    if not tags:
        if not _no_tags_logged:
            _no_tags_logged = True
            log("PLC configured but no tag has a PLC address set yet — nothing to read")
        return
    _no_tags_logged = False

    port = plc_cfg.get("port") or (5002 if plc_cfg.get("brand") == "mitsubishi" else None)
    try:
        client = _get_client(plc_cfg)
    except Exception as e:
        log(f"PLC connect failed: {type(e).__name__}: {e} "
            f"(configured: {plc_cfg.get('brand')} {plc_cfg.get('ip')}:{port})")
        _drop_held_client()
        return
    if client is None:
        return

    if DEBUG_LOG:
        print(f"[PLC] polling {plc_cfg.get('ip')}:{port} ({plc_cfg.get('brand')}) — {len(tags)} tag(s)", flush=True)

    batch = []

    def _wire(value):
        # bool reads back as a Python bool, not 0/1 — normalize so the
        # frontend's Number(value) !== 0 check works uniformly across
        # every data type.
        return int(value) if isinstance(value, bool) else value

    try:
        batch_read = getattr(client, "read_tags_batch", None)
        if batch_read is not None:
            # One combined request for every tag instead of one request per
            # tag — some PLCs (confirmed: an FX5U over MC protocol) close the
            # connection when hit with many sequential individual requests on
            # one connection, but answer a single combined block read fine.
            # See mitsubishi_client.py's read_tags_batch.
            values = batch_read([(address, dtype) for _, address, dtype in tags])
            for name, address, dtype in tags:
                wire_value = _wire(values.get(address))
                batch.append((name, wire_value, ""))
                if DEBUG_LOG:
                    print(f"[PLC]   {name} @ {address} ({dtype}) = {wire_value}", flush=True)
        else:
            for name, address, dtype in tags:
                wire_value = _wire(client.read_tag(address, dtype))
                batch.append((name, wire_value, ""))
                if DEBUG_LOG:
                    print(f"[PLC]   {name} @ {address} ({dtype}) = {wire_value}", flush=True)
        if batch:
            store.set_many(batch)
        _resolve_wagon_part_numbers(user_cfg, store, {name: val for name, val, _unit in batch})
        _log_read_heartbeat(len(tags))
    except Exception as e:
        # Could be one bad address or the connection itself going bad — can't
        # tell which from here, so drop the held connection either way and
        # let the next tick reconnect cleanly rather than keep reading on a
        # socket that may already be dead.
        log(f"PLC read failed this tick: {type(e).__name__}: {e} — reconnecting next tick "
            f"(configured: {plc_cfg.get('brand')} {plc_cfg.get('ip')}:{port})")
        _drop_held_client()


async def run(store: TagStore) -> None:
    _purge_old_logs()
    log("=== App started — PLC publisher running ===")
    while True:
        # snap7 / fins / pymcprotocol are all synchronous network I/O — run
        # off the event loop so a slow/unreachable PLC doesn't stall the
        # tag WebSocket for every other connected client while this waits.
        await asyncio.to_thread(_poll_once, store)
        await asyncio.sleep(POLL_INTERVAL_S)
