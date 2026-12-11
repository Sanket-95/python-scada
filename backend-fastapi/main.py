"""SCADA backend — FastAPI.

Replaces the Node gRPC client (backend/) and the .NET gRPC tag server
(dotnet-grpc/) with one process that serves exactly what the existing
frontend already expects, so the frontend needs no changes:

  WebSocket  ws://<host>:50054/      live tag stream, JSON {name,value,unit,timestamp};
                                     last published batch is replayed on connect
  POST /api/tags                     publish tags (was gRPC SetTags)
  POST /api/tags/text                same, from "key: value, key2 = value2" text
  GET  /api/tags                     everything currently in the store
  GET/POST /api/scada-config         saved line/tank/wagon configuration
  GET/POST /api/header-config        saved header branding
  GET/POST /api/page-selection       which app pages are switched on
  GET/POST /api/plc-config           saved PLC brand/connection info (App Builder gate + exe seed)
  GET/POST /api/db-config            saved SQL Server connection info (Part Number column lookup)
  GET  /api/master-config/export     every saved config file above, bundled into one JSON (backup)
  POST /api/master-config/import     restores that bundle, writing each file back
  POST /api/db-test-connection       live connect check against that SQL Server
  POST /api/generate-app-exe         build a standalone exe of this whole app
  GET  /api/generate-app-exe/{id}/status    poll a build started above
  GET  /api/generate-app-exe/{id}/download  fetch the finished exe
  GET/POST /api/trend-config         saved Trend kind<->table/column mapping
  GET/POST /api/datalogger-config    saved Data Logger target table names (step 1 only, see GET_PUT_DATALOGGING.md)
  GET/POST /api/next-load-config     saved Next Load Entry Current Density rows (name + PLC address/type/range)
  POST /api/next-load-config/download-to-plc   writes each row's calculated current to its PLC address — all-or-nothing, gated on address + current range being configured and the value falling inside it
  POST /api/settings-field/write     writes ONE value to a Settings sub-screen's configured per-station address (e.g. Temperature's Low/High Set Point, deployed-exe only) — the second PLC WRITE in this app, same one-shot-connection shape as the one above
  GET  /api/trend/{id}/tail          default/"jump to live" read: the last N rows
  GET  /api/trend/{id}/range         windowed, optimised chart data (pan/zoom to the past)
  GET  /api/trend/{id}/latest        incremental tail read (Live polling)
  POST /api/plc-test-connection      live connect check against a real PLC
  POST /api/build-plc-test-exe       build a tiny console-only exe that just
                                      logs a handful of tags (PLC Connection
                                      Test page "Quick Test EXE")
  GET  /api/build-plc-test-exe/{id}/status    poll a build started above
  GET  /api/build-plc-test-exe/{id}/download  fetch the finished exe

If frontend/dist exists it is also served at "/", so a production build runs
from this one process — this is also what a generated exe does: PyInstaller
bundles this backend together with frontend/dist, so the exe is the frontend
*and* the backend in one file (see exe_builder.py).
"""

import asyncio
import contextlib
import json
import mimetypes
import os
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal, Optional

# StaticFiles (below) guesses each file's Content-Type from Python's
# mimetypes module, which on Windows reads its mapping from the registry —
# a machine with a misconfigured/missing .js registry entry serves JS bundles
# as text/plain, which browsers refuse to load as a module script (blank
# page). Registering the correct type here overrides that unconditionally,
# so this works the same on every machine regardless of registry state —
# including a client PC running a generated exe.
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("text/css", ".css")

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

import config_store
import exe_builder
import mock_publisher
import plc_publisher
import tag_parser
import test_exe_builder
from tag_store import TagStore

# Same private-package guarded-import pattern as plc_publisher.py — see that
# file for why. This module's own _plc_client() below (Test Connection /
# Settings Field Write) checks for None the same way.
try:
    from protovec_mc_driver import MitsubishiClient
except ImportError:
    MitsubishiClient = None
try:
    from protovec_omron_driver import OmronClient
except ImportError:
    OmronClient = None
try:
    from protovec_siemens_driver import SiemensClient
except ImportError:
    SiemensClient = None

try:
    import db_client
except ImportError:
    # pymssql not installed in this venv yet — see plc_publisher.py's own
    # guarded import for why the rest of the app must keep working anyway.
    db_client = None

try:
    import datalogger
except ImportError as _datalogger_import_err:
    print(f"[LOGGER] protovec-datalog-worker unavailable — GET/PUT event logging "
          f"will stay disabled: {type(_datalogger_import_err).__name__}: {_datalogger_import_err}", flush=True)
    datalogger = None

store = TagStore()


@contextlib.asynccontextmanager
async def lifespan(_: FastAPI):
    mock_task = None
    if os.environ.get("SCADA_MOCK") == "1":
        mock_task = asyncio.create_task(mock_publisher.run(store))
    # Always on (not behind SCADA_MOCK) — it idles harmlessly until a PLC
    # and at least one tank tag address are actually configured.
    plc_task = asyncio.create_task(plc_publisher.run(store))
    yield
    if mock_task:
        mock_task.cancel()
    plc_task.cancel()


app = FastAPI(title="SCADA API", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


# ── Tags ──────────────────────────────────────────────────────────────────────

@app.post("/api/tags")
async def set_tags(request: Request):
    try:
        items = tag_parser.normalize_payload(await request.json())
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    written = store.set_many(items)
    return {"success": True, "count": len(written)}


@app.post("/api/tags/text")
async def set_tags_text(request: Request):
    items, errors = tag_parser.parse_line((await request.body()).decode("utf-8"))
    written = store.set_many(items)
    return {"success": not errors, "count": len(written), "errors": errors}


@app.get("/api/tags")
def list_tags():
    return store.get_all()


@app.get("/api/health")
def health():
    # "frozen" tells the frontend whether it's running inside a generated exe
    # (vs. the dev app) — the only signal that distinguishes them, since both
    # serve the exact same built frontend bundle. The frontend uses this to
    # apply the App Builder's page selection ONLY inside a generated exe; the
    # dev app always shows every page regardless of what's saved there.
    return {"status": "ok", "frozen": getattr(sys, "frozen", False)}


# ── Live stream ───────────────────────────────────────────────────────────────

@app.websocket("/")
@app.websocket("/ws")
async def tag_stream(ws: WebSocket):
    await ws.accept()
    # Subscribe BEFORE replaying current state: anything published while the
    # replay is being sent lands in the queue instead of being missed. At worst
    # a tag shows up twice, which is harmless for a latest-value stream.
    # Replays get_all() (every tag ever published, merged) rather than just the
    # most recent set_many() call's batch — several independent pollers each
    # call set_many() with their own small slice (the main PLC batch, the Part
    # Number resolver, custom-column extras, ...), so "only the last batch" was
    # whichever of those happened to run most recently, not the full picture. A
    # client reconnecting right after a Part Number set_many() call used to see
    # it; one reconnecting after the next ordinary tag batch would not, even
    # though the value hadn't actually changed or gone away.
    queue = store.subscribe()
    disconnect = asyncio.create_task(ws.receive())  # also notices the client closing
    try:
        for tag in store.get_all():
            await ws.send_text(json.dumps(tag))

        while True:
            next_tag = asyncio.create_task(queue.get())
            done, _ = await asyncio.wait({next_tag, disconnect}, return_when=asyncio.FIRST_COMPLETED)
            if next_tag in done:
                await ws.send_text(json.dumps(next_tag.result()))
            else:
                next_tag.cancel()
            if disconnect in done:
                if disconnect.result()["type"] == "websocket.disconnect":
                    break
                disconnect = asyncio.create_task(ws.receive())  # ignore anything the client sends
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        store.unsubscribe(queue)
        disconnect.cancel()


# ── Saved configuration (same GET/POST-a-JSON-file contract the Vite dev
#    middleware provides today) ───────────────────────────────────────────────

def _register_config_route(route: str, filename: str) -> None:
    def read() -> Response:
        return Response(content=config_store.read_json_text(filename), media_type="application/json")

    async def write(request: Request):
        try:
            data = await request.json()
        except ValueError:
            raise HTTPException(status_code=400, detail="body is not valid JSON")
        config_store.write_json(filename, data)
        return {"ok": True}

    app.add_api_route(route, read, methods=["GET"])
    app.add_api_route(route, write, methods=["POST"])


_register_config_route("/api/scada-config", "savedUserConfig.json")
_register_config_route("/api/header-config", "savedHeaderConfig.json")
_register_config_route("/api/page-selection", "savedPageSelection.json")
_register_config_route("/api/plc-config", "savedPlcConfig.json")
_register_config_route("/api/db-config", "savedDbConfig.json")


# ── Master config — export/import ALL saved configuration as one file ───────
# Bundles every file _register_config_route manages above (the exact same
# set exe_builder.py seeds into a generated exe, so this covers everything
# that can ever end up in one — lines/tanks/wagons/every tag, PLC
# connection, DB connection, branding, page selection) into one JSON, so a
# whole project's setup can be backed up/restored without needing to keep
# the original exe around. See AppBuilderPage.jsx's Export/Import Master
# Config buttons — this is what makes working on multiple client projects
# over time safe: export one before moving to the next, import it back to
# resume work on an older one.
MASTER_CONFIG_FILES = [
    "savedUserConfig.json",
    "savedHeaderConfig.json",
    "savedPageSelection.json",
    "savedPlcConfig.json",
    "savedDbConfig.json",
]


@app.get("/api/master-config/export")
def export_master_config():
    return {
        "formatVersion": 1,
        "exportedAt": datetime.now(timezone.utc).isoformat(),
        "files": {name: config_store.load_json(name) for name in MASTER_CONFIG_FILES},
    }


@app.post("/api/master-config/import")
async def import_master_config(request: Request):
    try:
        data = await request.json()
    except ValueError:
        raise HTTPException(status_code=400, detail="body is not valid JSON")
    files = data.get("files") if isinstance(data, dict) else None
    if not isinstance(files, dict):
        raise HTTPException(status_code=400, detail='expected a {"files": {...}} master config export')
    written = [name for name in MASTER_CONFIG_FILES if name in files]
    for name in written:
        config_store.write_json(name, files[name])
    return {"ok": True, "written": written}


# ── PLC Connection Test — live connect check against a real PLC, straight
# from the running app (no exe to build or file to save first). One request,
# one connect attempt, one answer — nothing here is persisted.

class PlcTestRequest(BaseModel):
    brand: Literal["siemens", "omron", "mitsubishi"]
    ip: str
    port: Optional[int] = None
    # Optional SEPARATE port for one-shot write connections (Next Load
    # Config's Download-To-PLC, Settings field writes) — on request, after
    # a live test showed writes timing out on the read port (4999) while
    # reads on that same port kept working fine the whole time: this
    # specific FX5U's Open Setting only tolerates ONE active connection at a
    # time, and plc_publisher.py's poll loop never lets go of its one
    # connection on `port`. Falls back to `port` when unset — see
    # _write_plc_client below. Configured on PLC Connection Test alongside
    # the main port.
    writePort: Optional[int] = None
    # Siemens (S7)
    rack: Optional[int] = None
    slot: Optional[int] = None
    # Omron (FINS)
    destNode: Optional[str] = None
    srcNode: Optional[str] = None
    timeout: Optional[float] = None
    # Mitsubishi (SLMP / MC)
    plcType: Optional[str] = None
    commType: Optional[str] = None


def _write_plc_client(plc_cfg: dict):
    """One-shot connection for a PLC WRITE (never plc_publisher's own held
    read connection) — uses `writePort` instead of `port` when one is
    configured, since this PLC's Open Setting on the read port can't also
    serve a second, simultaneous write connection (see writePort above)."""
    write_cfg = dict(plc_cfg)
    if plc_cfg.get("writePort"):
        write_cfg["port"] = plc_cfg["writePort"]
    return _plc_client(PlcTestRequest(**write_cfg))


def _plc_client(cfg: PlcTestRequest):
    if cfg.brand == "siemens":
        if SiemensClient is None:
            raise RuntimeError("protovec-siemens-driver not installed in this venv")
        return SiemensClient(cfg.ip, int(cfg.port or 102), int(cfg.rack or 0), int(cfg.slot or 0))
    if cfg.brand == "omron":
        if OmronClient is None:
            raise RuntimeError("protovec-omron-driver not installed in this venv")
        return OmronClient(cfg.ip, cfg.destNode or "0.0.0", cfg.srcNode or "0.127.0", float(cfg.timeout or 2))
    if MitsubishiClient is None:
        raise RuntimeError("protovec-mc-driver not installed in this venv")
    return MitsubishiClient(cfg.ip, int(cfg.port or 5002), cfg.plcType or "Q", cfg.commType or "binary")


def _run_plc_test(cfg: PlcTestRequest) -> dict:
    started = time.monotonic()
    try:
        client = _plc_client(cfg)
        ok = client.connect()
    except Exception as e:
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}
    finally:
        try:
            client.close()
        except NameError:
            pass
    if not ok:
        return {"ok": False, "error": "PLC did not confirm connection"}
    return {"ok": True, "latencyMs": round((time.monotonic() - started) * 1000)}


@app.post("/api/plc-test-connection")
async def plc_test_connection(cfg: PlcTestRequest):
    # snap7 / fins / pymcprotocol are all synchronous network I/O — run off
    # the event loop so a slow or unreachable PLC doesn't stall the tag
    # WebSocket for every other connected client while this waits.
    return await asyncio.to_thread(_run_plc_test, cfg)


# ── Database Connection Test — same one-shot pattern as the PLC test above,
# but against SQL Server (db_client.py), for the Part Number column's
# [dbo].[LoadPartDetails] lookup. Nothing here is persisted either.

class DbTestRequest(BaseModel):
    server: str
    port: Optional[int] = None
    database: str
    username: str
    password: str


@app.post("/api/db-test-connection")
async def db_test_connection(cfg: DbTestRequest):
    if db_client is None:
        return {"ok": False, "error": "pymssql is not installed in this backend's environment"}
    # pymssql is synchronous network I/O too — same reasoning as the PLC
    # test above for running it off the event loop.
    return await asyncio.to_thread(db_client.test_connection, cfg.model_dump())


# ── Part Master — Next Load Entry's "Part Master" page ──────────────────────
# Full CRUD against the same SQL Server [dbo].[PartMaster] above is
# configured for — db_client.py's list_part_master_part_numbers/
# get_part_master/search_part_master/insert_part_master/update_part_master/
# delete_part_master. Same savedDbConfig.json this whole file already uses
# for the Part Number column; nothing new to configure.
#
# Literal-path routes (part-numbers, search) are registered BEFORE the
# dynamic /{part_number} ones below — FastAPI/Starlette matches routes in
# registration order, so a dynamic path registered first would swallow
# "part-numbers"/"search" as if they were literal PartNumber values.

def _db_cfg_or_503() -> dict:
    cfg = config_store.load_json("savedDbConfig.json")
    if not cfg or not (cfg.get("server") or "").strip():
        raise HTTPException(status_code=503, detail="Database not configured — set it on the Database Connection Test page")
    if db_client is None:
        raise HTTPException(status_code=503, detail="pymssql is not installed in this backend's environment")
    return cfg


_NOT_NULL_COLUMN_RE = re.compile(r"Cannot insert the value NULL into column '([^']+)'")
_INVALID_COLUMN_RE = re.compile(r"Invalid column name '([^']+)'")
_INVALID_OBJECT_RE = re.compile(r"Invalid object name '([^']+)'")
_FK_CONFLICT_RE = re.compile(r"conflicted with the REFERENCE constraint")


def _part_master_error_detail(e: Exception, op: str = "save") -> str:
    """Translates a raw pymssql/SQL Server exception into a short, safe
    detail string — on request, the raw SQL/DB error text must never reach
    the frontend (PartMasterPage.jsx only validates that Part Number is
    filled in client-side; every OTHER required-ness lives as a NOT NULL
    constraint in the real table, so a user leaving one blank hits the DB,
    not a form check). A recognized NOT NULL violation becomes
    "required:<column>"; a column SQL Server doesn't recognize at all
    (someone mapped a field to a column that doesn't exist, on
    PartMasterConfigPage.jsx) becomes "mapping:<column>" — both name the
    actual DATABASE column (what the SQL error itself names), and the
    frontend's friendlyMessage (config/partMaster.js) looks that column up
    against the current field list to show its own friendly label when it
    can. Note: a BAD mapping on a value field never actually reaches here in
    the normal get/search/insert/update flows any more — db_client.py now
    drops that one column and retries instead of failing outright, so only
    the KEY column's own mapping being wrong (nothing left to fall back to)
    still surfaces this way. A recognized FK conflict (only relevant to
    delete) and anything else unrecognized fall back to a generic, still-safe
    message instead of ever showing the SQL text itself. op picks that
    fallback's wording: "save" (create/update, default), "delete", or "load"
    (every read below — a connection drop reads here exactly like it would
    on any write, so reads need the same treatment, not just writes)."""
    msg = str(e)
    m = _NOT_NULL_COLUMN_RE.search(msg)
    if m:
        return f"required:{m.group(1)}"
    m = _INVALID_COLUMN_RE.search(msg)
    if m:
        return f"mapping:{m.group(1)}"
    if _FK_CONFLICT_RE.search(msg):
        return ("This part cannot be deleted — other records still depend on it."
                if op == "delete" else "Could not save this part — check the values and try again.")
    if op == "delete":
        return "Could not delete this part."
    if op == "load":
        return "Could not load Part Master data — check the database connection and try again."
    return "Could not save this part — check the values and try again."


# ── Part Master field<->DB-column mapping (PartMasterConfigPage.jsx,
# sidebar: MONITOR > Part Master Config) ────────────────────────────────────
# The field set shown on the Part Master page, and which real
# [dbo].[PartMaster] column each one reads/writes, is no longer fixed in
# code — on request, a client's real table may not use these exact column
# names, and the field set itself may need to grow. Saved into
# userCfg.partMasterFields — a new FIELD inside savedUserConfig.json, which
# is already one of the files exe_builder.py seeds and MASTER_CONFIG_FILES
# exports, so (per the STANDING RULE above) this needed no change to either
# — only a brand-new persisted FILE would.

PART_MASTER_FIELDS_KEY = "partMasterFields"
_SAFE_IDENTIFIER_RE = re.compile(r"^[A-Za-z0-9_ ]+$")


def _part_master_fields() -> list:
    """The saved field<->column mapping, falling back to db_client's shipped
    default shape when nothing's been saved yet. Read fresh from disk on
    every request — no caching — so editing the mapping takes effect
    immediately, same as every other saved*.json-backed config in this
    app."""
    cfg = config_store.load_json("savedUserConfig.json") or {}
    fields = cfg.get(PART_MASTER_FIELDS_KEY)
    if not isinstance(fields, list) or not fields:
        return db_client.DEFAULT_PART_MASTER_FIELDS
    return fields


def _part_master_key_and_fields():
    """Splits the saved field list into (key column, [(fieldId, dbColumn),
    ...] for every OTHER field) — the exact shape every db_client.py Part
    Master function takes."""
    fields = _part_master_fields()
    key = next((f for f in fields if f.get("isKey")), fields[0])
    key_column = (key.get("dbColumn") or "PartNumber").strip()
    value_fields = [
        (f["id"], (f.get("dbColumn") or f["id"]).strip())
        for f in fields if f is not key and f.get("id")
    ]
    return key_column, value_fields


@app.get("/api/part-master-config")
async def part_master_config_get():
    return {"fields": _part_master_fields()}


@app.post("/api/part-master-config")
async def part_master_config_save(request: Request):
    try:
        body = await request.json()
    except ValueError:
        raise HTTPException(status_code=400, detail="body is not valid JSON")
    fields = body.get("fields") if isinstance(body, dict) else None
    if not isinstance(fields, list) or not fields:
        raise HTTPException(status_code=400, detail="At least one field (the Part Number key) is required.")

    cleaned = []
    seen_ids = set()
    key_count = 0
    for f in fields:
        if not isinstance(f, dict):
            raise HTTPException(status_code=400, detail="Malformed field entry.")
        fid = str(f.get("id") or "").strip()
        label = str(f.get("label") or "").strip()
        db_col = str(f.get("dbColumn") or "").strip()
        if not fid or not label or not db_col:
            raise HTTPException(status_code=400, detail="Every field needs a name and a database column.")
        # Only word characters/spaces — this is interpolated straight into a
        # SQL identifier ([col]) by db_client.py, which can't parameterize a
        # column name the way it does a value; this closes off anything that
        # could break out of the bracket-quoting.
        if not _SAFE_IDENTIFIER_RE.match(db_col):
            raise HTTPException(status_code=400, detail=f"'{db_col}' isn't a valid database column name — use only letters, numbers, underscores and spaces.")
        if fid in seen_ids:
            raise HTTPException(status_code=400, detail=f"Duplicate field id: {fid}")
        seen_ids.add(fid)
        is_key = bool(f.get("isKey"))
        if is_key:
            key_count += 1
        cleaned.append({
            "id": fid,
            "label": label,
            "dbColumn": db_col,
            "type": f.get("type") if f.get("type") in ("text", "number") else "text",
            "unit": str(f.get("unit") or "").strip(),
            "isKey": is_key,
        })
    if key_count != 1:
        raise HTTPException(status_code=400, detail="Exactly one field must be the Part Number key.")

    cfg = config_store.load_json("savedUserConfig.json") or {}
    cfg[PART_MASTER_FIELDS_KEY] = cleaned
    config_store.write_json("savedUserConfig.json", cfg)
    return {"ok": True, "fields": cleaned}


@app.get("/api/part-master/part-numbers")
async def part_master_part_numbers():
    cfg = _db_cfg_or_503()
    key_column, _fields = _part_master_key_and_fields()
    try:
        part_numbers = await asyncio.to_thread(db_client.list_part_master_part_numbers, cfg, key_column)
    except Exception as e:
        raise HTTPException(status_code=502, detail=_part_master_error_detail(e, op="load"))
    return {"partNumbers": part_numbers}


@app.get("/api/part-master/search")
async def part_master_search(q: str):
    cfg = _db_cfg_or_503()
    key_column, fields = _part_master_key_and_fields()
    try:
        results, warnings = await asyncio.to_thread(db_client.search_part_master, cfg, key_column, fields, q)
    except Exception as e:
        raise HTTPException(status_code=502, detail=_part_master_error_detail(e, op="load"))
    return {"results": results, "warnings": warnings}


@app.post("/api/part-master")
async def part_master_create(request: Request):
    cfg = _db_cfg_or_503()
    data = await request.json()
    part_number = str((data or {}).get("PartNumber") or "").strip()
    if not part_number:
        raise HTTPException(status_code=400, detail="Part Number is required.")
    data["PartNumber"] = part_number
    key_column, fields = _part_master_key_and_fields()
    try:
        warnings = await asyncio.to_thread(db_client.insert_part_master, cfg, key_column, part_number, fields, data)
    except Exception as e:
        raise HTTPException(status_code=400, detail=_part_master_error_detail(e))
    return {"ok": True, "warnings": warnings}


class PartMasterBulkRequest(BaseModel):
    # Deliberately list[dict], NOT a strict per-row model — a strict model
    # here would make pydantic validate the WHOLE batch before any row ever
    # reaches insert_part_master_bulk, so one malformed row (e.g. stray
    # text in a numeric column from a messy Excel file) would 422 the
    # entire request instead of failing just that one row. Loose dicts let
    # every row reach the DB and be judged (and reported) independently. The
    # field set is dynamic now too, so a fixed per-row model couldn't
    # describe it even if this weren't already the reason to avoid one.
    rows: list[dict]


@app.post("/api/part-master/bulk")
async def part_master_bulk_create(req: PartMasterBulkRequest):
    """PartMasterImportModal.jsx's Excel bulk import — one row per mapped
    Excel data row, already built client-side from whatever column mapping
    the user picked (manual mapping, on request, not auto-detected header
    matching like StationParamsImportModal.jsx — PartMaster's own field set
    may grow later, see PartMasterConfigPage.jsx)."""
    cfg = _db_cfg_or_503()
    key_column, fields = _part_master_key_and_fields()
    result = await asyncio.to_thread(db_client.insert_part_master_bulk, cfg, key_column, fields, req.rows)
    for f in result["failed"]:
        f["error"] = _part_master_error_detail(Exception(f["error"]))
    return result


@app.get("/api/part-master/{part_number}")
async def part_master_detail(part_number: str):
    cfg = _db_cfg_or_503()
    key_column, fields = _part_master_key_and_fields()
    try:
        row, warnings = await asyncio.to_thread(db_client.get_part_master, cfg, key_column, part_number, fields)
    except Exception as e:
        raise HTTPException(status_code=502, detail=_part_master_error_detail(e, op="load"))
    if row is None:
        raise HTTPException(status_code=404, detail=f"No PartMaster row for PartNumber '{part_number}'")
    return {"data": row, "warnings": warnings}


@app.put("/api/part-master/{part_number}")
async def part_master_update(part_number: str, request: Request):
    cfg = _db_cfg_or_503()
    data = await request.json()
    key_column, fields = _part_master_key_and_fields()
    try:
        affected, warnings = await asyncio.to_thread(db_client.update_part_master, cfg, key_column, part_number, fields, data or {})
    except Exception as e:
        raise HTTPException(status_code=400, detail=_part_master_error_detail(e))
    if affected == 0:
        raise HTTPException(status_code=404, detail=f"No PartMaster row for PartNumber '{part_number}'")
    return {"ok": True, "warnings": warnings}


@app.delete("/api/part-master/{part_number}")
async def part_master_delete(part_number: str):
    cfg = _db_cfg_or_503()
    key_column, _fields = _part_master_key_and_fields()
    try:
        affected = await asyncio.to_thread(db_client.delete_part_master, cfg, key_column, part_number)
    except Exception as e:
        raise HTTPException(status_code=400, detail=_part_master_error_detail(e, op="delete"))
    if affected == 0:
        raise HTTPException(status_code=404, detail=f"No PartMaster row for PartNumber '{part_number}'")
    return {"ok": True}


# ── Trend (TrendConfigPage.jsx / TrendPage.jsx) ──────────────────────────────
# Same savedDbConfig.json connection as Part Master above — nothing new to
# configure there. The per-trend-kind mapping (which table, which time
# column, which parameter columns, and whether it's "deployed" at all) lives
# in userCfg.trendConfig — a new FIELD inside the already-exe-seeded
# savedUserConfig.json, same as partMasterFields, so no exe_builder.py/
# MASTER_CONFIG_FILES change is needed for this to survive into a generated
# exe either.

TREND_CONFIG_KEY = "trendConfig"


def _trend_configs() -> list:
    """Read fresh from disk every time (no caching) — same convention as
    _part_master_fields(), so an edit on Trend Config takes effect on the
    very next request."""
    cfg = config_store.load_json("savedUserConfig.json") or {}
    trends = cfg.get(TREND_CONFIG_KEY)
    if not isinstance(trends, list) or not trends:
        return db_client.DEFAULT_TREND_CONFIG
    return trends


def _trend_by_id(trend_id: str) -> Optional[dict]:
    return next((t for t in _trend_configs() if t.get("id") == trend_id), None)


def _trend_error_detail(e: Exception) -> str:
    """Same never-leak-raw-SQL translation as _part_master_error_detail,
    plus a bad TABLE name (Part Master never has this problem — its table
    is fixed in code; Trend's is user-configured per kind)."""
    msg = str(e)
    m = _INVALID_OBJECT_RE.search(msg)
    if m:
        return f"Table '{m.group(1)}' was not found — check the Database/Table fields on Trend Config."
    m = _INVALID_COLUMN_RE.search(msg)
    if m:
        return f"Column '{m.group(1)}' was not found — check the Time Column (or a parameter's Database Column) on Trend Config."
    return "Could not load trend data — check the database connection and the mapping on Trend Config."


@app.get("/api/trend-config")
async def trend_config_get():
    return {"trends": _trend_configs()}


@app.post("/api/trend-config")
async def trend_config_save(request: Request):
    try:
        body = await request.json()
    except ValueError:
        raise HTTPException(status_code=400, detail="body is not valid JSON")
    trends = body.get("trends") if isinstance(body, dict) else None
    if not isinstance(trends, list) or not trends:
        raise HTTPException(status_code=400, detail="At least one trend definition is required.")

    cleaned = []
    seen_ids = set()
    for t in trends:
        if not isinstance(t, dict):
            raise HTTPException(status_code=400, detail="Malformed trend entry.")
        tid = str(t.get("id") or "").strip()
        label = str(t.get("label") or "").strip()
        if not tid or not label:
            raise HTTPException(status_code=400, detail="Every trend needs an id and a label.")
        if tid in seen_ids:
            raise HTTPException(status_code=400, detail=f"Duplicate trend id: {tid}")
        seen_ids.add(tid)
        enabled = bool(t.get("enabled"))
        database = str(t.get("database") or "").strip()
        table = str(t.get("table") or "").strip()
        time_col = str(t.get("timeColumn") or "").strip() or "LocalCol"
        # Every identifier here is interpolated straight into a SQL
        # identifier by db_client.py (can't parameterize a table/column
        # NAME the way a value is parameterized) — same whitelist Part
        # Master's own dbColumn mapping already uses.
        for name, val in (("Database", database), ("Table", table), ("Time Column", time_col)):
            if val and not _SAFE_IDENTIFIER_RE.match(val):
                raise HTTPException(status_code=400, detail=f"'{val}' isn't a valid {name} — use only letters, numbers, underscores and spaces.")
        params = t.get("parameters") if isinstance(t.get("parameters"), list) else []
        cleaned_params = []
        seen_param_ids = set()
        for p in params:
            if not isinstance(p, dict):
                continue
            pid = str(p.get("id") or "").strip()
            plabel = str(p.get("label") or "").strip()
            pcol = str(p.get("dbColumn") or "").strip()
            if not pid or not plabel or not pcol:
                continue
            if not _SAFE_IDENTIFIER_RE.match(pcol):
                raise HTTPException(status_code=400, detail=f"'{pcol}' isn't a valid database column name — use only letters, numbers, underscores and spaces.")
            if pid in seen_param_ids:
                continue
            seen_param_ids.add(pid)
            cleaned_params.append({"id": pid, "label": plabel, "dbColumn": pcol})
        if enabled and (not table or not cleaned_params):
            raise HTTPException(status_code=400, detail=f"'{label}' is marked deployed but has no table or no parameters configured yet.")
        cleaned.append({
            "id": tid, "label": label, "enabled": enabled,
            "database": database, "table": table, "timeColumn": time_col,
            "parameters": cleaned_params,
        })

    cfg = config_store.load_json("savedUserConfig.json") or {}
    cfg[TREND_CONFIG_KEY] = cleaned
    config_store.write_json("savedUserConfig.json", cfg)
    return {"ok": True, "trends": cleaned}


# ── Data Logger Config — the GET/PUT wagon-event data logger's config
# surface (see GET_PUT_DATALOGGING.md; the actual engine is datalogger.py).
# Same new-FIELD-inside-savedUserConfig shape as trendConfig/
# partMasterFields, so no exe_builder.py/MASTER_CONFIG_FILES change is
# needed for this to survive into a generated exe either. `createTableSql`
# is pure reference text, never executed by this app — no identifier
# validation needed on it, unlike database/tableName below (those get
# interpolated into SQL identifiers by datalogger.py, same reasoning as
# every other table/column name in this app).
DATALOGGER_CONFIG_KEY = "dataLoggerConfig"


def _datalogger_enabled() -> bool:
    """Mirrors pageSelection.js's own isPageEnabled semantics exactly
    (missing from the saved selection = enabled, only an explicit `false`
    disables it) — reusing the Data Logger Config page's own id
    ('nav:datalogger-config') as the gate for whether the REAL background
    worker runs at all, not just that config page's sidebar visibility.
    Checked once at startup (main.py's `__main__` block), not per-request —
    starting/stopping the worker process isn't something to redo on every
    page load."""
    selection = config_store.load_json("savedPageSelection.json") or {}
    return selection.get("nav:datalogger-config") is not False


def _datalogger_config() -> dict:
    """Read fresh from disk every time (no caching) — same convention as
    _trend_configs()/_part_master_fields(), so an edit here takes effect
    immediately. Returns {"tables": [...], "loadStation": int,
    "unloadStation": int} — datalogger.py reads this exact same shape
    straight off disk itself (it isn't an HTTP client), so this helper and
    datalogger.py's own loader must stay in agreement if this shape ever
    changes again."""
    cfg = config_store.load_json("savedUserConfig.json") or {}
    saved = cfg.get(DATALOGGER_CONFIG_KEY)
    saved = saved if isinstance(saved, dict) else {}
    tables = saved.get("tables")
    if not isinstance(tables, list) or not tables:
        tables = db_client.DEFAULT_DATALOGGER_TABLES
    load_station = saved.get("loadStation")
    unload_station = saved.get("unloadStation")
    return {
        "tables": tables,
        "loadStation": load_station if isinstance(load_station, int) else db_client.DEFAULT_LOAD_STATION,
        "unloadStation": unload_station if isinstance(unload_station, int) else db_client.DEFAULT_UNLOAD_STATION,
    }


@app.get("/api/datalogger-config")
async def datalogger_config_get():
    return _datalogger_config()


@app.post("/api/datalogger-config")
async def datalogger_config_save(request: Request):
    try:
        body = await request.json()
    except ValueError:
        raise HTTPException(status_code=400, detail="body is not valid JSON")
    tables = body.get("tables") if isinstance(body, dict) else None
    if not isinstance(tables, list) or not tables:
        raise HTTPException(status_code=400, detail="At least one table definition is required.")

    cleaned = []
    seen_ids = set()
    for t in tables:
        if not isinstance(t, dict):
            raise HTTPException(status_code=400, detail="Malformed table entry.")
        tid = str(t.get("id") or "").strip()
        label = str(t.get("label") or "").strip()
        if not tid or not label:
            raise HTTPException(status_code=400, detail="Every table needs an id and a label.")
        if tid in seen_ids:
            raise HTTPException(status_code=400, detail=f"Duplicate table id: {tid}")
        seen_ids.add(tid)
        description = str(t.get("description") or "").strip()
        database = str(t.get("database") or "").strip()
        table_name = str(t.get("tableName") or "").strip()
        create_table_sql = str(t.get("createTableSql") or "")
        for name, val in (("Database", database), ("Table Name", table_name)):
            if val and not _SAFE_IDENTIFIER_RE.match(val):
                raise HTTPException(status_code=400, detail=f"'{val}' isn't a valid {name} — use only letters, numbers, underscores and spaces.")
        cleaned.append({
            "id": tid, "label": label, "description": description,
            "database": database, "tableName": table_name, "createTableSql": create_table_sql,
        })

    try:
        load_station = int(body.get("loadStation"))
        unload_station = int(body.get("unloadStation"))
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="Load Station # and Unload Station # must be whole numbers.")
    if load_station == unload_station:
        raise HTTPException(status_code=400, detail="Load Station # and Unload Station # must be different.")

    cfg = config_store.load_json("savedUserConfig.json") or {}
    cfg[DATALOGGER_CONFIG_KEY] = {"tables": cleaned, "loadStation": load_station, "unloadStation": unload_station}
    config_store.write_json("savedUserConfig.json", cfg)
    return {"ok": True, "tables": cleaned, "loadStation": load_station, "unloadStation": unload_station}


# ── Next Load Config — Current Density rows ─────────────────────────────────
# Next Load Entry's own "Current Density" panel (see NextLoadEntryPage.jsx)
# shows a user-defined set of rows, each one just a plain typed-in name
# (e.g. "Anodic", "Alkaline") — on request, after an earlier version that
# picked a row from a dropdown of Trend Config's existing Set/Act current
# pairs was explicitly rejected ("not like that dropdown list just add row
# and enter name manually"). Each row ALSO carries its own PLC write target —
# address, data type, and a safe current range (lower/upper) — on request,
# so the "Download To PLC" button can write that row's calculated current
# for real. This is the first PLC WRITE in this app (everything else is
# read-only); see next_load_download_to_plc below for the actual write path
# and its safety gate.
NEXT_LOAD_CONFIG_KEY = "nextLoadConfig"
# Seed shown before anything's ever been saved — the two names actually in
# use right now, per request ("currently use those 2 names anodic and
# alkaline"). Address/range are deliberately blank — nothing to invent, and
# a blank address is exactly what keeps Download To PLC from writing until
# someone configures it on purpose. Same before-first-save/Reset-to-Default
# role as DEFAULT_DATALOGGER_TABLES/DEFAULT_PART_MASTER_FIELDS.
DEFAULT_CURRENT_DENSITY = [
    {"id": "anodic", "name": "Anodic", "address": "", "dataType": "float32", "rangeLow": None, "rangeHigh": None},
    {"id": "alkaline", "name": "Alkaline", "address": "", "dataType": "float32", "rangeLow": None, "rangeHigh": None},
]


def _next_load_config() -> dict:
    """Read fresh from disk every time — same no-caching convention as
    _datalogger_config()/_trend_configs()/_part_master_fields(). Defaults
    to DEFAULT_CURRENT_DENSITY only when nothing has EVER been saved (the
    key itself is missing) — an explicitly-saved empty list (every row
    removed, then Save) must stay genuinely empty, not bounce back to the
    seed, or "remove" would never be able to clear the last row(s)."""
    cfg = config_store.load_json("savedUserConfig.json") or {}
    if NEXT_LOAD_CONFIG_KEY not in cfg:
        return {"currentDensity": DEFAULT_CURRENT_DENSITY}
    saved = cfg.get(NEXT_LOAD_CONFIG_KEY)
    rows = saved.get("currentDensity") if isinstance(saved, dict) else None
    return {"currentDensity": rows if isinstance(rows, list) else DEFAULT_CURRENT_DENSITY}


def _optional_number(value, field_name):
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail=f"'{field_name}' must be a number.")


@app.get("/api/next-load-config")
async def next_load_config_get():
    return _next_load_config()


@app.post("/api/next-load-config")
async def next_load_config_save(request: Request):
    try:
        body = await request.json()
    except ValueError:
        raise HTTPException(status_code=400, detail="body is not valid JSON")
    rows = body.get("currentDensity") if isinstance(body, dict) else None
    if not isinstance(rows, list):
        raise HTTPException(status_code=400, detail='expected {"currentDensity": [...]}')

    cleaned = []
    seen_ids = set()
    for r in rows:
        if not isinstance(r, dict):
            raise HTTPException(status_code=400, detail="Malformed current density row.")
        rid = str(r.get("id") or "").strip()
        name = str(r.get("name") or "").strip()
        if not rid or not name:
            raise HTTPException(status_code=400, detail="Every row needs a name.")
        if rid in seen_ids:
            raise HTTPException(status_code=400, detail=f"Duplicate row id: {rid}")
        seen_ids.add(rid)
        address = str(r.get("address") or "").strip()
        data_type = str(r.get("dataType") or "").strip() or "float32"
        range_low = _optional_number(r.get("rangeLow"), f"{name} — Lower Range")
        range_high = _optional_number(r.get("rangeHigh"), f"{name} — Upper Range")
        if range_low is not None and range_high is not None and range_low > range_high:
            raise HTTPException(status_code=400, detail=f"'{name}': Lower Range can't be greater than Upper Range.")
        cleaned.append({
            "id": rid, "name": name, "address": address, "dataType": data_type,
            "rangeLow": range_low, "rangeHigh": range_high,
        })

    cfg = config_store.load_json("savedUserConfig.json") or {}
    cfg[NEXT_LOAD_CONFIG_KEY] = {"currentDensity": cleaned}
    config_store.write_json("savedUserConfig.json", cfg)
    return {"ok": True, "currentDensity": cleaned}


# ── Next Load Entry — Download To PLC ───────────────────────────────────────
# The FIRST real PLC WRITE in this app (see settings_field_write below for
# the second) — every other feature only ever reads the PLC. Writes each
# submitted row's already-calculated current to that
# row's configured address, but ONLY when every submitted row is fully
# configured (address + both range bounds) AND its value actually falls
# inside [rangeLow, rangeHigh] — on request ("if there is no tag configure
# show warning and do not perform operation", "range of current ... then
# and then only allow to write"). All-or-nothing: if ANY row fails either
# check, NOTHING is written and every failing reason is reported together —
# never a partial write from one bad row dragging good ones down with it,
# and never a silent guess at a missing safety range.
@app.post("/api/next-load-config/download-to-plc")
async def next_load_download_to_plc(request: Request):
    try:
        body = await request.json()
    except ValueError:
        raise HTTPException(status_code=400, detail="body is not valid JSON")
    values = body.get("values") if isinstance(body, dict) else None
    if not isinstance(values, dict) or not values:
        raise HTTPException(status_code=400, detail="Nothing to write — no calculated current values given.")

    rows_by_id = {r["id"]: r for r in _next_load_config()["currentDensity"]}
    to_write = []
    problems = []
    for row_id, raw_value in values.items():
        row = rows_by_id.get(row_id)
        name = row["name"] if row else row_id
        try:
            value = float(raw_value)
        except (TypeError, ValueError):
            problems.append(f"'{name}': no calculated current value.")
            continue
        if row is None:
            problems.append(f"'{name}': no longer configured on Next Load Config.")
            continue
        address = (row.get("address") or "").strip()
        range_low, range_high = row.get("rangeLow"), row.get("rangeHigh")
        if not address or range_low is None or range_high is None:
            problems.append(f"'{name}': no PLC address/current range configured yet — set it on Next Load Config first.")
            continue
        if not (range_low <= value <= range_high):
            problems.append(f"'{name}': calculated current {value:g} is outside its configured range ({range_low:g}–{range_high:g}).")
            continue
        to_write.append({"id": row_id, "name": name, "address": address, "dataType": row.get("dataType") or "float32", "value": value})

    if problems:
        raise HTTPException(status_code=400, detail=" ".join(problems))

    plc_cfg = config_store.load_json("savedPlcConfig.json")
    if not isinstance(plc_cfg, dict) or not (plc_cfg.get("ip") or "").strip():
        raise HTTPException(status_code=400, detail="No PLC connection configured — set one up on PLC Connection Test first.")

    written, failed = [], []
    try:
        client = _write_plc_client(plc_cfg)
        if not client.connect():
            raise HTTPException(status_code=502, detail="Could not connect to the PLC.")
        for item in to_write:
            try:
                client.write_tag(item["address"], item["value"], item["dataType"])
                written.append(item)
            except Exception as e:
                failed.append(f"'{item['name']}': {e}")
    finally:
        try:
            client.close()
        except Exception:
            pass

    if failed:
        # Report exactly what did and didn't make it — a multi-tag write
        # can't be made atomic at the PLC protocol level, so never pretend
        # it was; same "report everything, never silently partial" rule as
        # the rest of this app's PLC/DB write paths.
        raise HTTPException(status_code=502, detail=f"Wrote {len(written)} of {len(to_write)}. Failed: " + " ".join(failed))
    return {"ok": True, "written": written}


# ── Settings sub-screen field write (e.g. Temperature's Low/High Set
# Point) ─────────────────────────────────────────────────────────────────
# The SECOND real PLC write in this app, same one-shot-connection shape as
# download-to-plc above — generic over (pageId, fieldId, stationId) since
# settingsFieldAddresses/settingsFieldTypes already are (tagConfig.js's
# getSettingsFieldAddress/getSettingsFieldType), so this covers any future
# Settings sub-screen's per-station address field the same way, not just
# Temperature's. On request: a deployed exe's Temperature screen lets an
# operator edit the Low/High Set Point LIVE VALUE (not the address — that's
# a one-time dev-time setup step, unchanged) and write it straight to the
# already-configured PLC address. The address/type must already be
# configured (set up in the dev app before building) — this endpoint never
# creates one, it only writes to what's already there.
class SettingsFieldWriteRequest(BaseModel):
    pageId: str
    fieldId: str
    stationId: str
    value: float


@app.post("/api/settings-field/write")
async def settings_field_write(body: SettingsFieldWriteRequest):
    # Every attempt — success or failure — also goes to plc_publisher's own
    # logs/plc_log_<date>.txt (same file the connectivity/read heartbeat
    # already writes to, on request, after a live test showed reads
    # succeeding but a Set Point write failing with no durable record of
    # why). Logged here rather than a separate file so a write attempt lines
    # up on the same timeline as the read activity around it — exactly what
    # you need to tell "PLC dropped the connection" apart from "this address
    # specifically rejected the write".
    tag = f"page={body.pageId} field={body.fieldId} station={body.stationId} value={body.value}"

    cfg = config_store.load_json("savedUserConfig.json") or {}
    addr_map = ((cfg.get("settingsFieldAddresses") or {}).get(body.pageId) or {}).get(body.fieldId) or {}
    address = str(addr_map.get(body.stationId) or "").strip()
    if not address:
        plc_publisher.log(f"SETTINGS WRITE FAILED — {tag} — no PLC address configured for this field")
        raise HTTPException(status_code=400, detail="No PLC address configured for this field yet — set it up in the dev app first.")
    data_type = ((cfg.get("settingsFieldTypes") or {}).get(body.pageId) or {}).get(body.fieldId) or "int16"

    plc_cfg = config_store.load_json("savedPlcConfig.json")
    if not isinstance(plc_cfg, dict) or not (plc_cfg.get("ip") or "").strip():
        plc_publisher.log(f"SETTINGS WRITE FAILED — {tag} addr={address} — no PLC connection configured")
        raise HTTPException(status_code=400, detail="No PLC connection configured — set one up on PLC Connection Test first.")

    write_port = plc_cfg.get("writePort") or plc_cfg.get("port")
    plc_publisher.log(f"SETTINGS WRITE attempt — {tag} addr={address} type={data_type} "
                       f"-> {plc_cfg.get('brand')} {plc_cfg.get('ip')}:{write_port}")
    try:
        try:
            client = _write_plc_client(plc_cfg)
            connected = client.connect()
        except Exception as e:
            plc_publisher.log(f"SETTINGS WRITE FAILED — {tag} addr={address} — connect error: {type(e).__name__}: {e}")
            raise HTTPException(status_code=502, detail=f"Could not connect to the PLC: {type(e).__name__}: {e}")
        if not connected:
            plc_publisher.log(f"SETTINGS WRITE FAILED — {tag} addr={address} — connect() returned False")
            raise HTTPException(status_code=502, detail="Could not connect to the PLC.")
        try:
            client.write_tag(address, body.value, data_type)
        except Exception as e:
            plc_publisher.log(f"SETTINGS WRITE FAILED — {tag} addr={address} — write error: {type(e).__name__}: {e}")
            raise HTTPException(status_code=502, detail=f"Write failed: {type(e).__name__}: {e}")
    finally:
        try:
            client.close()
        except Exception:
            pass
    plc_publisher.log(f"SETTINGS WRITE OK — {tag} addr={address}")
    return {"ok": True, "address": address, "value": body.value}


def _trend_cfg_or_404(trend_id: str, require_enabled: bool = True) -> dict:
    t = _trend_by_id(trend_id)
    if t is None:
        raise HTTPException(status_code=404, detail=f"Unknown trend '{trend_id}'")
    if require_enabled and not t.get("enabled"):
        raise HTTPException(status_code=409, detail=f"Trend '{t.get('label', trend_id)}' is not deployed — enable it on Trend Config.")
    return t


def _trend_selected_params(t: dict, params_qs: Optional[str]) -> list:
    all_params = [(p["id"], p["dbColumn"]) for p in t.get("parameters", [])]
    if not params_qs:
        return all_params
    wanted = {p.strip() for p in params_qs.split(",") if p.strip()}
    return [(pid, col) for pid, col in all_params if pid in wanted]


def _rows_to_trend_points(rows, cols) -> list:
    points = []
    for row in rows:
        t = row[0]
        point = {"t": t.isoformat() if hasattr(t, "isoformat") else str(t)}
        for (fid, _c), v in zip(cols, row[1:]):
            point[fid] = v
        points.append(point)
    return points


def _parse_trend_dt(s: str, field: str) -> str:
    s = (s or "").strip()
    if not s:
        raise HTTPException(status_code=400, detail=f"'{field}' is required")
    return s


@app.get("/api/trend/{trend_id}/tail")
async def trend_tail(trend_id: str, params: Optional[str] = None, limit: int = 500):
    """The default/"jump to live" read — literally the last `limit` rows,
    see db_client.query_trend_tail's own docstring for why this replaced the
    old bounds-then-range round trip (a separate `/bounds` endpoint that
    found "latest" via its own query, then a second `/range` fetch for the
    window around it — removed along with this, see git history if that
    shape is ever needed again). `/range` stays as it is for everything
    else (pan/zoom to an explicit past window, which this single-tail shape
    can't serve)."""
    cfg = _db_cfg_or_503()
    t = _trend_cfg_or_404(trend_id)
    columns = _trend_selected_params(t, params)
    limit = max(1, min(int(limit or 500), 5000))
    try:
        rows, cols, warnings = await asyncio.to_thread(
            db_client.query_trend_tail, cfg, t.get("database") or None, t["table"], t["timeColumn"],
            columns, limit,
        )
    except Exception as e:
        raise HTTPException(status_code=502, detail=_trend_error_detail(e))
    return {
        "points": _rows_to_trend_points(rows, cols),
        "columns": [fid for fid, _c in cols],
        "warnings": warnings,
    }


@app.get("/api/trend/{trend_id}/range")
async def trend_range(trend_id: str, start: str, end: str, params: Optional[str] = None, maxPoints: int = 1500):
    cfg = _db_cfg_or_503()
    t = _trend_cfg_or_404(trend_id)
    start = _parse_trend_dt(start, "start")
    end = _parse_trend_dt(end, "end")
    columns = _trend_selected_params(t, params)
    max_points = max(50, min(int(maxPoints or 1500), 5000))
    try:
        rows, cols, warnings, total = await asyncio.to_thread(
            db_client.query_trend_range, cfg, t.get("database") or None, t["table"], t["timeColumn"],
            columns, start, end, max_points,
        )
    except Exception as e:
        raise HTTPException(status_code=502, detail=_trend_error_detail(e))
    return {
        "points": _rows_to_trend_points(rows, cols),
        "columns": [fid for fid, _c in cols],
        "warnings": warnings,
        "totalRows": total,
        "downsampled": total > max_points,
    }


@app.get("/api/trend/{trend_id}/latest")
async def trend_latest(trend_id: str, since: str, params: Optional[str] = None, limit: int = 1000):
    cfg = _db_cfg_or_503()
    t = _trend_cfg_or_404(trend_id)
    since = _parse_trend_dt(since, "since")
    columns = _trend_selected_params(t, params)
    try:
        rows, cols, warnings = await asyncio.to_thread(
            db_client.query_trend_latest, cfg, t.get("database") or None, t["table"], t["timeColumn"],
            columns, since, max(1, min(int(limit or 1000), 2000)),
        )
    except Exception as e:
        raise HTTPException(status_code=502, detail=_trend_error_detail(e))
    return {
        "points": _rows_to_trend_points(rows, cols),
        "columns": [fid for fid, _c in cols],
        "warnings": warnings,
    }


# ── App Builder — package this whole app (frontend + backend) as one exe ──────

@app.post("/api/generate-app-exe")
async def generate_app_exe(request: Request):
    try:
        payload = await request.json()
    except ValueError:
        raise HTTPException(status_code=400, detail="body is not valid JSON")
    plc_cfg = config_store.load_json("savedPlcConfig.json")
    if not plc_cfg or not (plc_cfg.get("ip") or "").strip():
        raise HTTPException(
            status_code=400,
            detail="No PLC connection info saved yet — fill in the PLC Connection Test form first.",
        )
    build_id = exe_builder.start_build(payload.get("clientName") or "", payload.get("selection") or {})
    return {"ok": True, "buildId": build_id}


@app.get("/api/generate-app-exe/{build_id}/status")
def app_exe_status(build_id: str):
    job = exe_builder.get_build(build_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Unknown build id")
    return {
        "status": job["status"],
        "error": job["error"],
        "exeName": job["exe_name"],
        "log": job["log"][-4000:] if job["log"] else "",
    }


@app.get("/api/generate-app-exe/{build_id}/download")
def app_exe_download(build_id: str):
    job = exe_builder.get_build(build_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Unknown build id")
    if job["status"] != "done" or not job["exe_path"]:
        raise HTTPException(status_code=409, detail=f"Build not ready (status: {job['status']})")
    return FileResponse(job["exe_path"], filename=job["exe_name"], media_type="application/octet-stream")


# ── PLC Connection Test page — quick test exe (a few ad-hoc tags only) ─────────

@app.post("/api/build-plc-test-exe")
async def build_plc_test_exe(request: Request):
    try:
        payload = await request.json()
    except ValueError:
        raise HTTPException(status_code=400, detail="body is not valid JSON")
    # Uses the connection fields straight from the request body (the PLC
    # Connection Test page's current form state) rather than re-reading the
    # backend's own saved file — this build is meant to work from whatever
    # is on the page right now, with no separate successful save required.
    plc_cfg = payload.get("plcConfig") or {}
    if not (plc_cfg.get("ip") or "").strip():
        raise HTTPException(
            status_code=400,
            detail="Fill in the IP address field above first — the test exe needs it to know what to connect to.",
        )
    tags = payload.get("tags") or []
    if not tags:
        raise HTTPException(status_code=400, detail="Add at least one tag to test")
    build_id = test_exe_builder.start_build(plc_cfg, tags)
    return {"ok": True, "buildId": build_id}


@app.get("/api/build-plc-test-exe/{build_id}/status")
def plc_test_exe_status(build_id: str):
    job = test_exe_builder.get_build(build_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Unknown build id")
    return {
        "status": job["status"],
        "error": job["error"],
        "exeName": job["exe_name"],
        "log": job["log"][-4000:] if job["log"] else "",
    }


@app.get("/api/build-plc-test-exe/{build_id}/download")
def plc_test_exe_download(build_id: str):
    job = test_exe_builder.get_build(build_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Unknown build id")
    if job["status"] != "done" or not job["exe_path"]:
        raise HTTPException(status_code=409, detail=f"Build not ready (status: {job['status']})")
    return FileResponse(job["exe_path"], filename=job["exe_name"], media_type="application/octet-stream")


# ── Built frontend (optional) — mounted last so it never shadows the routes
# above. Bundled at a fixed location inside a generated exe (see
# exe_builder.py); a plain dev/prod run instead looks next to this file.
def _frontend_dist() -> Path:
    if getattr(sys, "frozen", False):
        meipass = getattr(sys, "_MEIPASS", None)
        if meipass:
            return Path(meipass) / "frontend_dist"
    return Path(__file__).resolve().parent.parent / "frontend" / "dist"


# ── Private 3D rules (sanket_librarys/protovec_3d_rules/) ──────────────────
# The actual 3D rendering (WagonScada3D.jsx's react-three-fiber components)
# stays normal, public JS — that can never be hidden from a browser's dev
# tools regardless of where it comes from. What CAN stay private is the
# small set of tuned business values that code reads (wagon move speed
# multiplier, PH scale, which axis a load type spins on, the one highlighted
# rack clip row/speed) — frontend/src/config/rules3d.js ships only generic,
# untuned fallback defaults baked into the git-tracked bundle, and fetches
# the real tuned values from here at runtime. A teammate's build without
# sanket_librarys/ (or an exe built without it) gets a 404 here and just
# keeps running on the generic fallback — the app still works, it's just
# not tuned the way ours is. Defined BEFORE the catch-all frontend mount
# below, same reason every other /api route here is.
def _private_3d_rules_path():
    if getattr(sys, "frozen", False):
        meipass = getattr(sys, "_MEIPASS", None)
        if not meipass:
            return None
        path = Path(meipass) / "seed_config" / "private3dRules.json"
    else:
        path = Path(__file__).resolve().parent.parent / "sanket_librarys" / "protovec_3d_rules" / "rules.json"
    return path if path.exists() else None


@app.get("/api/private-3d-rules")
def private_3d_rules():
    path = _private_3d_rules_path()
    if path is None:
        raise HTTPException(status_code=404, detail="not configured on this machine")
    return json.loads(path.read_text(encoding="utf-8"))


_dist = _frontend_dist()
if _dist.is_dir():
    app.mount("/", StaticFiles(directory=_dist, html=True), name="frontend")


if __name__ == "__main__":
    # The data logger's own worker mode — see datalogger.py's module
    # docstring and restart_worker() below. Checked FIRST, before any
    # uvicorn/FastAPI import: this process never serves the web app or the
    # PLC tag WebSocket, it's purely the GET/PUT event logger, spawned as a
    # separate, fully detached process so it survives the main app's own
    # console/website being closed.
    if "--datalogger-worker" in sys.argv:
        if datalogger is None:
            print("[LOGGER] protovec-datalog-worker not installed — worker exiting without starting.", flush=True)
            sys.exit(0)
        if not _datalogger_enabled():
            # Closes the one loophole restart_worker()/stop_worker() can't:
            # someone (or something) launching this flag directly even
            # though Data Logger Config is unchecked in App Builder.
            print("[LOGGER] Data Logger is disabled (App Builder's \"Data Logger Config\" "
                  "is unchecked) — worker exiting without starting.", flush=True)
            sys.exit(0)
        datalogger.run_forever()
        sys.exit(0)

    import threading
    import webbrowser

    import uvicorn

    # Data Logger only actually runs when its App Builder checkbox ("Data
    # Logger Config", nav:datalogger-config — same page id used for the
    # config screen's own sidebar visibility) is selected — on request:
    # unlike every other background bit in this app (PLC polling, the tag
    # WebSocket, ...), this one has a real side effect (writing to the
    # plant's own database), so it should be something a build deliberately
    # opts into, not always-on. Same "missing from the saved selection =
    # enabled" default as pageSelection.js's own isPageEnabled, so builds
    # saved before this flag existed still start it (opt-OUT, not
    # opt-in, for anyone already relying on it).
    if datalogger is None:
        print("[LOGGER] protovec-datalog-worker not installed — GET/PUT event logging stays disabled.", flush=True)
    elif _datalogger_enabled():
        # Every normal start (manual double-click today; any future
        # auto-start the same way) stops whatever worker this app started
        # last time (if still running) and spawns a fresh one — see
        # restart_worker()'s own docstring for why this is safe to call
        # unconditionally here: it's best-effort, has its own short
        # timeouts, and never raises, so it can't delay or break the main
        # app's own startup below.
        datalogger.restart_worker()
    else:
        # Still worth cleaning up: a worker started by an EARLIER build
        # that had this enabled must not keep running forever just because
        # THIS build turned it off.
        datalogger.stop_worker()

    # 127.0.0.1 by default: tag ingestion is unauthenticated, so opening it to
    # the LAN should be a deliberate choice (HOST=0.0.0.0), not the default.
    host = os.environ.get("HOST", "127.0.0.1")
    port = int(os.environ.get("PORT", "50054"))

    # A generated exe is meant to be double-clicked by someone at the client
    # site with no dev tools around — open the app for them instead of
    # leaving a bare console window as the only sign anything happened.
    if getattr(sys, "frozen", False):
        threading.Timer(1.5, lambda: webbrowser.open(f"http://{host}:{port}/")).start()

    uvicorn.run(app, host=host, port=port)
