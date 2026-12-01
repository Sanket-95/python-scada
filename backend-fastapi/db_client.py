"""Live SQL Server lookups for the Part Number column (Station Info Column
Config page's "Part Number" column — see plc_publisher.py's
_resolve_wagon_part_numbers for how this plugs into the poll loop).

Uses pymssql (a pure-Python TDS implementation) rather than pyodbc on
purpose: pyodbc needs the Microsoft ODBC Driver for SQL Server separately
installed on whatever machine the app runs on, which a generated exe can't
guarantee — pymssql has no such external dependency, same reasoning as why
PLC config has to survive into userCfg (see CLAUDE.md's Gotchas).
"""

import re
import time

import pymssql

# Held across polls so the connection is reused instead of reconnected every
# tick — same pattern as plc_publisher.py's _held_client. Only reconnects on
# a config change or a failed query.
_held_conn = None
_held_cfg_key = None


def _cfg_key(cfg: dict):
    return (cfg.get("server"), cfg.get("port"), cfg.get("database"), cfg.get("username"), cfg.get("password"))


def _drop_held_conn():
    global _held_conn, _held_cfg_key
    if _held_conn is not None:
        try:
            _held_conn.close()
        except Exception:
            pass
    _held_conn, _held_cfg_key = None, None


def _connect(cfg: dict):
    kwargs = dict(
        server=cfg.get("server") or "",
        database=cfg.get("database") or "",
        user=cfg.get("username") or "",
        password=cfg.get("password") or "",
        login_timeout=5,
        timeout=5,
    )
    # Only pass a port when one is actually set. A named instance (e.g.
    # ".\SQLEXPRESS") resolves its own (often dynamic) port via the SQL
    # Server Browser service (UDP 1434) when no port is given — forcing 1433
    # here would break that resolution and fail to connect for the common
    # "default/standalone instance on 1433" case, port stays optional.
    port = cfg.get("port")
    if port:
        kwargs["port"] = str(port)
    return pymssql.connect(**kwargs)


def _get_conn(cfg: dict):
    global _held_conn, _held_cfg_key
    key = _cfg_key(cfg)
    if _held_conn is not None and _held_cfg_key == key:
        return _held_conn
    _drop_held_conn()
    conn = _connect(cfg)
    _held_conn, _held_cfg_key = conn, key
    return conn


def test_connection(cfg: dict) -> dict:
    """One-shot connect + SELECT 1, used by the Database Connection Test
    page — never touches the held/reused connection above."""
    started = time.monotonic()
    try:
        conn = _connect(cfg)
        try:
            cur = conn.cursor()
            cur.execute("SELECT 1")
            cur.fetchall()
        finally:
            conn.close()
    except Exception as e:
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}
    return {"ok": True, "latencyMs": round((time.monotonic() - started) * 1000)}


def _fetchall_with_retry(cfg: dict, sql: str, params: tuple = ()):
    """Parameterized query (never string-formats a value into the SQL text).
    Retries once on a fresh connection if the held one has gone stale, same
    resilience pattern plc_publisher.py's PLC reads use. Shared by every
    query in this module so each one doesn't repeat this retry shape."""
    try:
        conn = _get_conn(cfg)
        cur = conn.cursor()
        cur.execute(sql, params)
        return cur.fetchall()
    except Exception:
        _drop_held_conn()
        conn = _get_conn(cfg)
        cur = conn.cursor()
        cur.execute(sql, params)
        return cur.fetchall()


def _execute_with_retry(cfg: dict, sql: str, params: tuple = ()) -> int:
    """Same retry shape as _fetchall_with_retry, for INSERT/UPDATE/DELETE —
    commits after a successful execute (pymssql connections are NOT
    autocommit by default, see _connect) and returns the affected row
    count."""
    try:
        conn = _get_conn(cfg)
        cur = conn.cursor()
        cur.execute(sql, params)
        conn.commit()
        return cur.rowcount
    except Exception:
        _drop_held_conn()
        conn = _get_conn(cfg)
        cur = conn.cursor()
        cur.execute(sql, params)
        conn.commit()
        return cur.rowcount


_PART_NAME_QUERY = "SELECT [PartName] FROM [dbo].[LoadPartDetails] WHERE LoadNumber = %s"


def query_part_name(cfg: dict, load_number: str) -> str | None:
    rows = _fetchall_with_retry(cfg, _PART_NAME_QUERY, (load_number,))
    return rows[0][0] if rows else None


# ── Part Master — Next Load Entry's "Part Master" page ─────────────────────
# Full CRUD against [dbo].[PartMaster] — maintained outside this app (an ERP
# or similar), but editable from here on request.
#
# The field set and its DB column mapping are NOT fixed in code — on
# request, a client's real PartMaster table may not use these exact column
# names, and the field set itself may need to grow/shrink per project. The
# mapping (each field's label <-> dbColumn, plus which one field is the
# lookup key) now lives in userCfg.partMasterFields, edited on
# PartMasterConfigPage.jsx (sidebar: MONITOR > Part Master Config) and read
# fresh on every request by main.py's _part_master_fields() — never cached
# here, so a saved mapping change takes effect on the very next request, no
# backend restart needed. Every function below takes that mapping as plain
# arguments instead of assuming PART_MASTER_COLUMNS, so this module has no
# idea what the "real" field set is — it's whatever main.py hands it.
#
# DEFAULT_PART_MASTER_FIELDS is only the fallback used before anyone's ever
# saved a mapping (fresh install) — the "sample default" this feature
# originally shipped with. frontend/src/config/partMaster.js keeps its OWN
# copy of this same shape (its own DEFAULT_PART_MASTER_FIELDS, for the
# Config page's "Reset to Default" button and as the value shown before its
# GET /api/part-master-config fetch resolves) — the two must stay in sync,
# same convention as every other frontend/backend naming pair in this app
# (e.g. station_param_tag_name). The real table has more columns than this
# default ever listed (TotalWeight, Quantity, TotalSurfaceArea,
# AnodicCleaningCurrent, AlkalineZincCurrent, LoadType,
# isSelectedForNextLoad) — a user can now add any of those as a field
# themselves on the Config page; nothing here needs to change for that.
DEFAULT_PART_MASTER_FIELDS = [
    {"id": "PartNumber", "label": "Part Number", "dbColumn": "PartNumber", "type": "text", "isKey": True},
    {"id": "PartName", "label": "Part Name", "dbColumn": "PartName", "type": "text"},
    {"id": "CustomerName", "label": "Client Name", "dbColumn": "CustomerName", "type": "text"},
    {"id": "PartDescription", "label": "Description", "dbColumn": "PartDescription", "type": "text"},
    {"id": "SurfaceAreaPerPart", "label": "Area Per Part", "dbColumn": "SurfaceAreaPerPart", "type": "number", "unit": "sq ft"},
    {"id": "WeightPerPart", "label": "Weight Per Part", "dbColumn": "WeightPerPart", "type": "number", "unit": "kg"},
    {"id": "AnodicCleaningCD", "label": "Anodic Cleaning CD", "dbColumn": "AnodicCleaningCD", "type": "number"},
    {"id": "AlkalineZincCD", "label": "Alkaline ZnNi CD", "dbColumn": "AlkalineZincCD", "type": "number"},
]

_INVALID_COLUMN_RE = re.compile(r"Invalid column name '([^']+)'")


def _invalid_columns(e: Exception) -> set[str]:
    return set(_INVALID_COLUMN_RE.findall(str(e)))


def list_part_master_part_numbers(cfg: dict, key_column: str = "PartNumber") -> list[str]:
    """Every distinct value of the configured key column, for the Select
    Part Number dropdown — populated once up front, not per-keystroke. If
    key_column itself is misconfigured (doesn't exist in the real table)
    there's nothing to fall back to — it's the one column this whole page
    depends on — so the exception just propagates; main.py's
    _part_master_error_detail turns it into a "mapping:<column>" message
    naming the exact bad column, not a generic connection-sounding one."""
    rows = _fetchall_with_retry(
        cfg, f"SELECT DISTINCT [{key_column}] FROM [dbo].[PartMaster] ORDER BY [{key_column}]"
    )
    return [r[0] for r in rows if r[0] is not None]


def _select_with_fallback(cfg: dict, fixed_col: str, columns: list[tuple], from_where_sql: str, params: tuple):
    """Runs `SELECT [fixed_col], [col1], [col2], ... <from_where_sql>`,
    dropping any configured column SQL Server reports as not existing
    ("Invalid column name") and retrying without it — on request, one wrong
    mapping must not take down the rest of the record; other fields should
    still work. fixed_col (the key column) is never droppable — if IT's
    wrong, the whole query fails with nothing to fall back to (see
    list_part_master_part_numbers above). columns is a list of
    (field_id, dbColumn) pairs. Returns (rows, surviving_columns, warnings)
    — warnings is a list of {"field": field_id, "column": dbColumn} for
    every column that had to be dropped."""
    cols = list(columns)
    warnings: list[dict] = []
    while True:
        col_sql = ", ".join([f"[{fixed_col}]"] + [f"[{c}]" for _, c in cols])
        try:
            rows = _fetchall_with_retry(cfg, f"SELECT {col_sql} {from_where_sql}", params)
            return rows, cols, warnings
        except Exception as e:
            bad = _invalid_columns(e)
            keep, drop = [], []
            for fid, c in cols:
                (drop if c in bad else keep).append((fid, c))
            if not drop:
                raise  # not a (droppable) column-mapping issue — let it propagate
            for fid, c in drop:
                warnings.append({"field": fid, "column": c})
            cols = keep


def get_part_master(cfg: dict, key_column: str, key_value: str, fields: list[tuple]):
    """The one row for a selected key value, as {field_id: value} (plus
    "PartNumber": key_value itself) — fields is every OTHER configured
    field's (id, dbColumn). Returns (row_dict | None, warnings): None only
    when no row matches; a bad column shows up in warnings instead of
    failing the whole fetch — its value is just missing from row_dict, every
    other field still comes back."""
    rows, cols, warnings = _select_with_fallback(
        cfg, key_column, fields,
        f"FROM [dbo].[PartMaster] WHERE [{key_column}] = %s", (key_value,),
    )
    if not rows:
        return None, warnings
    row = rows[0]
    result = {"PartNumber": row[0]}
    result.update({fid: v for (fid, _c), v in zip(cols, row[1:])})
    return result, warnings


def search_part_master(cfg: dict, key_column: str, fields: list[tuple], query: str):
    """Key-column LIKE '%query%' — the free-text Search box, separate from
    the exact-match Select Part Number dropdown. Returns
    (list of row dicts (same shape as get_part_master), warnings)."""
    rows, cols, warnings = _select_with_fallback(
        cfg, key_column, fields,
        f"FROM [dbo].[PartMaster] WHERE [{key_column}] LIKE %s ORDER BY [{key_column}]",
        (f"%{query}%",),
    )
    results = []
    for row in rows:
        d = {"PartNumber": row[0]}
        d.update({fid: v for (fid, _c), v in zip(cols, row[1:])})
        results.append(d)
    return results, warnings


# The key field is the lookup key for update/delete — never itself dropped
# from an INSERT/UPDATE's column list the way a bad VALUE field is (renaming
# it in place would silently orphan it from whatever else in the DB is keyed
# by the old value; a rename is really "delete + insert under the new key",
# not offered here since it wasn't asked for). If the key column itself is
# misconfigured, insert/update/delete all just fail outright — there's no
# row to identify without it.

def insert_part_master(cfg: dict, key_column: str, key_value: str, fields: list[tuple], data: dict):
    """INSERT one new row. fields is every OTHER configured field's (id,
    dbColumn); data is {field_id: value}, including data["PartNumber"] ==
    key_value. Same column-mapping resilience as the read side: a field
    whose dbColumn doesn't exist is dropped from the INSERT — so its value
    just isn't written, the row is still created with whatever columns ARE
    valid — and reported back as a warning rather than failing the whole
    insert. Returns the list of warnings (empty when every column was
    fine)."""
    cols = list(fields)
    warnings: list[dict] = []
    while True:
        all_cols = [("PartNumber", key_column)] + cols
        col_sql = ", ".join(f"[{c}]" for _, c in all_cols)
        placeholders = ", ".join(["%s"] * len(all_cols))
        values = tuple(data.get(fid) for fid, _c in all_cols)
        try:
            _execute_with_retry(cfg, f"INSERT INTO [dbo].[PartMaster] ({col_sql}) VALUES ({placeholders})", values)
            return warnings
        except Exception as e:
            bad = _invalid_columns(e)
            keep, drop = [], []
            for fid, c in cols:
                (drop if c in bad else keep).append((fid, c))
            if not drop:
                raise
            for fid, c in drop:
                warnings.append({"field": fid, "column": c})
            cols = keep


def insert_part_master_bulk(cfg: dict, key_column: str, fields: list[tuple], rows: list[dict]) -> dict:
    """Excel bulk import (PartMasterImportModal.jsx) — inserts each row
    independently so one bad row (a required field left unmapped, a
    duplicate key already in the table, ...) doesn't abort the rest of the
    file, same as before. Also collects a deduped set of column-mapping
    warnings across every row — the same wrong mapping would otherwise
    repeat once per row. Returns {"inserted": N, "failed": [...], "warnings":
    [...]}; main.py's bulk endpoint turns each failed row's raw error into
    the same friendly message insert_part_master's own caller gets."""
    inserted = 0
    failed = []
    warnings_seen = set()
    warnings: list[dict] = []
    for i, row in enumerate(rows):
        key_value = row.get("PartNumber")
        try:
            row_warnings = insert_part_master(cfg, key_column, key_value, fields, row)
            inserted += 1
            for w in row_warnings:
                wkey = (w["field"], w["column"])
                if wkey not in warnings_seen:
                    warnings_seen.add(wkey)
                    warnings.append(w)
        except Exception as e:
            failed.append({"row": i, "partNumber": key_value, "error": str(e)})
    return {"inserted": inserted, "failed": failed, "warnings": warnings}


def update_part_master(cfg: dict, key_column: str, key_value: str, fields: list[tuple], data: dict):
    """UPDATE every configured OTHER field for one existing key value.
    Returns (affected row count, warnings) — 0 affected means that key value
    doesn't exist (caller turns that into a 404, not a silent no-op). Same
    per-column drop-and-retry resilience as insert."""
    cols = list(fields)
    warnings: list[dict] = []
    while True:
        if not cols:
            return 0, warnings  # every configured field was misconfigured — nothing left to update
        set_sql = ", ".join(f"[{c}] = %s" for _, c in cols)
        values = tuple(data.get(fid) for fid, _c in cols) + (key_value,)
        try:
            affected = _execute_with_retry(
                cfg, f"UPDATE [dbo].[PartMaster] SET {set_sql} WHERE [{key_column}] = %s", values
            )
            return affected, warnings
        except Exception as e:
            bad = _invalid_columns(e)
            keep, drop = [], []
            for fid, c in cols:
                (drop if c in bad else keep).append((fid, c))
            if not drop:
                raise
            for fid, c in drop:
                warnings.append({"field": fid, "column": c})
            cols = keep


def delete_part_master(cfg: dict, key_column: str, key_value: str) -> int:
    """DELETE one row by the configured key column. Returns the affected row
    count (0 means it was already gone). No fallback possible — the key
    column is the only column involved."""
    return _execute_with_retry(
        cfg, f"DELETE FROM [dbo].[PartMaster] WHERE [{key_column}] = %s", (key_value,)
    )


# ── Trend (TrendConfigPage.jsx / TrendPage.jsx) ─────────────────────────────
# A plant has several independent historian tables (TrendCurrentData,
# TrendTempData, a PH one, ...), each written by something outside this app
# (the PLC's own SCADA/historian software, not plc_publisher.py) at a steady
# tick, every table holding a `LocalCol` datetime column plus a wide set of
# per-process-tank numeric columns (e.g. ALK_ZN_NI_PLT_8_SetCurrent). Neither
# the table/column NAMES nor how many trend "kinds" exist is fixed in code —
# same reasoning as Part Master's mapping above: a different plant's DB uses
# different table/column names entirely. The mapping (one entry per trend
# kind: {id, label, enabled, database, table, timeColumn, parameters:
# [{id, label, dbColumn}]}) lives in userCfg.trendConfig, edited on
# TrendConfigPage.jsx (sidebar: CONFIGS > Trend Config) and read fresh on
# every request by main.py's _trend_configs() — same "no caching, no
# exe_builder change needed" shape as _part_master_fields().
#
# `database` is optional per trend — blank means "use whatever database
# savedDbConfig.json is already connected to"; set it only when a trend's
# table actually lives in a DIFFERENT database on the same SQL Server
# instance (the sample query this shipped from qualified TrendCurrentData as
# [SVI_STDB].[dbo].[TrendCurrentData] — a three-part name), via _qualify_table
# below.
#
# These tables are reported to hold 100k+ rows — every read here is always
# bounded by a time-range WHERE clause (never "give me everything") and
# never returns more than max_points rows to the frontend regardless of how
# much history falls inside that range; see query_trend_range's own comment
# for exactly how.
DEFAULT_TREND_CONFIG = [
    {
        "id": "current", "label": "Current", "enabled": True,
        "database": "", "table": "TrendCurrentData", "timeColumn": "LocalCol",
        "parameters": [
            {"id": "alkZnNiPlt8Set", "label": "ALK ZN NI PLT 8 Set Current", "dbColumn": "ALK_ZN_NI_PLT_8_SetCurrent"},
            {"id": "alkZnNiPlt7Set", "label": "ALK ZN NI PLT 7 Set Current", "dbColumn": "ALK_ZN_NI_PLT_7_SetCurrent"},
            {"id": "alkZnNiPlt6Set", "label": "ALK ZN NI PLT 6 Set Current", "dbColumn": "ALK_ZN_NI_PLT_6_SetCurrent"},
            {"id": "alkZnNiPlt5Set", "label": "ALK ZN NI PLT 5 Set Current", "dbColumn": "ALK_ZN_NI_PLT_5_SetCurrent"},
            {"id": "alkZnNiPlt4Set", "label": "ALK ZN NI PLT 4 Set Current", "dbColumn": "ALK_ZN_NI_PLT_4_SetCurrent"},
            {"id": "alkZnNiPlt3Set", "label": "ALK ZN NI PLT 3 Set Current", "dbColumn": "ALK_ZN_NI_PLT_3_SetCurrent"},
            {"id": "alkZnNiPlt2Set", "label": "ALK ZN NI PLT 2 Set Current", "dbColumn": "ALK_ZN_NI_PLT_2_SetCurrent"},
            {"id": "alkZnNiPlt1Set", "label": "ALK ZN NI PLT 1 Set Current", "dbColumn": "ALK_ZN_NI_PLT_1_SetCurrent"},
            {"id": "anodicCleaningSet", "label": "Anodic Cleaning Set Current", "dbColumn": "ANODIC_CLEANING_SetCurrent"},
            {"id": "alkZnNiPlt8Act", "label": "ALK ZN NI PLT 8 Act Current", "dbColumn": "ALK_ZN_NI_PLT_8_ActCurrent"},
            {"id": "alkZnNiPlt7Act", "label": "ALK ZN NI PLT 7 Act Current", "dbColumn": "ALK_ZN_NI_PLT_7_ActCurrent"},
            {"id": "alkZnNiPlt6Act", "label": "ALK ZN NI PLT 6 Act Current", "dbColumn": "ALK_ZN_NI_PLT_6_ActCurrent"},
            {"id": "alkZnNiPlt5Act", "label": "ALK ZN NI PLT 5 Act Current", "dbColumn": "ALK_ZN_NI_PLT_5_ActCurrent"},
            {"id": "alkZnNiPlt4Act", "label": "ALK ZN NI PLT 4 Act Current", "dbColumn": "ALK_ZN_NI_PLT_4_ActCurrent"},
            {"id": "alkZnNiPlt3Act", "label": "ALK ZN NI PLT 3 Act Current", "dbColumn": "ALK_ZN_NI_PLT_3_ActCurrent"},
            # Real table's own column is "ALK_ZN_NI_PLT_2__ActCurrent" (double
            # underscore) — kept exactly as given, it names a real column.
            {"id": "alkZnNiPlt2Act", "label": "ALK ZN NI PLT 2 Act Current", "dbColumn": "ALK_ZN_NI_PLT_2__ActCurrent"},
            {"id": "alkZnNiPlt1Act", "label": "ALK ZN NI PLT 1 Act Current", "dbColumn": "ALK_ZN_NI_PLT_1_ActCurrent"},
            {"id": "anodicCleaningAct", "label": "Anodic Cleaning Act Current", "dbColumn": "ANODIC_CLEANING_ActCurrent"},
        ],
    },
    {
        "id": "temperature", "label": "Temperature", "enabled": True,
        "database": "", "table": "TrendTempData", "timeColumn": "LocalCol",
        "parameters": [
            {"id": "acidPickling", "label": "Acid Pickling Act Temp", "dbColumn": "ACID_PICKLING_ActTemp"},
            {"id": "alkZnNiPlating14", "label": "ALK ZN NI Plating 1-4 Act Temp", "dbColumn": "ALK_ZN_NI_PLATING_1_4_ActTemp"},
            {"id": "alkZnNiPlating58", "label": "ALK ZN NI Plating 5-8 Act Temp", "dbColumn": "ALK_ZN_NI_PLATING_5_8_ActTemp"},
            {"id": "anodicCleaningTemp", "label": "Anodic Cleaning Act Temp", "dbColumn": "ANODIC_CLEANING_ActTemp"},
            {"id": "basketWash", "label": "Basket Wash Act Temp", "dbColumn": "BASKET_WASH_ActTemp"},
            {"id": "degreasing", "label": "Degreasing Act Temp", "dbColumn": "DEGREASING_ActTemp"},
            {"id": "dryer", "label": "Dryer Act Temp", "dbColumn": "DRYER_ActTemp"},
            {"id": "hotWaterRinse", "label": "Hot Water Rinse Act Temp", "dbColumn": "HOT_WATER_RINSE_ActTemp"},
            {"id": "hotWaterRinse2", "label": "Hot Water Rinse 2 Act Temp", "dbColumn": "HOT_WATER_RINSE_2_ActTemp"},
            {"id": "passivation1Silver", "label": "Passivation 1 (Silver) Act Temp", "dbColumn": "PASSIVATION_1_SILVER_ActTemp"},
            {"id": "passivation2Black", "label": "Passivation 2 (Black) Act Temp", "dbColumn": "PASSIVATION_2_BLACK_ActTemp"},
            {"id": "topCoat1", "label": "Top Coat 1 Act Temp", "dbColumn": "TOP_COAT_1_ActTemp"},
            {"id": "topCoat2", "label": "Top Coat 2 Act Temp", "dbColumn": "TOP_COAT_2_ActTemp"},
        ],
    },
    {
        # Scaffold only — disabled, no table yet. Mentioned alongside
        # Current/Temperature on request ("multiple different trend...like
        # PH, Temperature, Current") but no sample query was given for it;
        # left here so Trend Config's "which trends to deploy" list already
        # shows all three kinds, ready to fill in rather than needing a new
        # entry added by hand first.
        "id": "ph", "label": "PH", "enabled": False,
        "database": "", "table": "", "timeColumn": "LocalCol",
        "parameters": [],
    },
]

# ── Data Logger — the GET/PUT wagon-event logger, see GET_PUT_DATALOGGING.md
# and datalogger.py (the actual engine). Frontend mirror: config/
# dataLogger.js's own DEFAULT_DATALOGGER_TABLES/DEFAULT_LOAD_STATION/
# DEFAULT_UNLOAD_STATION — same before-first-save-and-Reset-to-Default
# role, and same keep-in-sync convention, as DEFAULT_TREND_CONFIG/
# DEFAULT_PART_MASTER_FIELDS above. `createTableSql` is pure reference text
# (never executed by this app). Only 3 DATA tables — this plant has just
# one LoadData table, not a second "LoadData1" (the reference spec's own
# optional extra row, removed on request — don't re-add it). Plus one
# OPTIONAL 4th entry, "wagonTagStore" — the spec's own database-driven tag
# table (dbo.PY_Wagon_TagStore, §3): when its tableName is set,
# datalogger.py's _load_wagon_tag_definitions reads wagon GET/PUT PLC
# addresses from THAT table first; left blank (the default), it falls back
# to the existing Station Info Column Config "Configure Part Number Tags"
# panel (userCfg.wagonPartNumberTags) — "the common one".
DEFAULT_LOAD_STATION = 1
DEFAULT_UNLOAD_STATION = 66

DEFAULT_DATALOGGER_TABLES = [
    {
        "id": "wagonTagStore", "label": "WagonTagStore",
        "description": "Optional — database-driven PLC addresses for each wagon's GET/PUT event "
                        "(the spec's own dbo.PY_Wagon_TagStore). Leave blank to keep using Station Info's "
                        "\"Configure Part Number Tags\" panel instead.",
        "database": "", "tableName": "",
        # Verbatim from the real reference database (RahulTechBarrelLine) —
        # not hand-written. Confirmed column-for-column against what
        # _read_wagon_tag_store below actually SELECTs (TagGroup/TagName/
        # PLCAddress/DataType/IsActive); Description/DbColumn/StationNos
        # also exist here for the Next Load/Station rows not consumed yet.
        "createTableSql": (
            "USE [RahulTechBarrelLine]\n"
            "GO\n\n"
            "/****** Object:  Table [dbo].[PY_Wagon_TagStore] ******/\n"
            "SET ANSI_NULLS ON\n"
            "GO\n\n"
            "SET QUOTED_IDENTIFIER ON\n"
            "GO\n\n"
            "CREATE TABLE [dbo].[PY_Wagon_TagStore](\n"
            "    [Id] [int] IDENTITY(1,1) NOT NULL,\n"
            "    [TagGroup] [nvarchar](50) NOT NULL,     -- 'Wagon 0'..'Wagon 6' | 'Next Load' | 'Station'\n"
            "    [TagName] [nvarchar](100) NOT NULL,     -- for wagons it tells the field: W1_Stn_No, W1_Load_No ...\n"
            "    [Description] [nvarchar](200) NULL,\n"
            "    [PLCAddress] [nvarchar](100) NOT NULL,  -- this plant's own PLC tag name / address\n"
            "    [DataType] [nvarchar](20) NOT NULL,     -- INT16 INT32 UINT16 UINT32 FLOAT BOOL STRING\n"
            "    [DbColumn] [nvarchar](100) NULL,        -- Next Load / Station rows only — not yet read by this logger\n"
            "    [StationNos] [nvarchar](100) NULL,      -- Station rows only — not yet read by this logger\n"
            "    [IsActive] [bit] NOT NULL,              -- defaulted to 1 below; 0 = ignored\n"
            "PRIMARY KEY CLUSTERED\n"
            "(\n"
            "    [Id] ASC\n"
            ")WITH (PAD_INDEX = OFF, STATISTICS_NORECOMPUTE = OFF, IGNORE_DUP_KEY = OFF, "
            "ALLOW_ROW_LOCKS = ON, ALLOW_PAGE_LOCKS = ON, OPTIMIZE_FOR_SEQUENTIAL_KEY = OFF) ON [PRIMARY]\n"
            ") ON [PRIMARY]\n"
            "GO\n\n"
            "ALTER TABLE [dbo].[PY_Wagon_TagStore] ADD  DEFAULT ((1)) FOR [IsActive]\n"
            "GO\n\n"
            "-- Only \"Wagon N\" TagGroup rows (the 6 GET/PUT fields per wagon) are read by\n"
            "-- this app's logger today — Next Load / Station rows are part of the fuller\n"
            "-- reference spec but not consumed yet (see CLAUDE.md's Data Logger feature note).\n"
            "-- Change the leading USE statement to this plant's own database name before running."
        ),
    },
    {
        "id": "loadData", "label": "LoadData",
        "description": "One row per load: load-in time, load-out time, status, and part/customer/weight fields.",
        "database": "", "tableName": "LoadData",
        # Verbatim from the real reference database — confirmed column-for-
        # column against what _process_event actually writes on a new load
        # (LoadNumber/LoadInTime/LoadOutTime/Shift/Operator/Status/
        # SetCurrentAnodic/SetCurrentZinc) and on a load finishing
        # (LoadOutTime/Status). Every other column (PartNumber, ClientName,
        # AreaperPart, ...) is a "Next Load" field not populated yet.
        "createTableSql": (
            "USE [RahulTechBarrelLine]\nGO\n\n"
            "/****** Object:  Table [dbo].[LoadData] ******/\n"
            "SET ANSI_NULLS ON\nGO\n\nSET QUOTED_IDENTIFIER ON\nGO\n\n"
            "CREATE TABLE [dbo].[LoadData](\n"
            "    [ID] [int] NULL,\n"
            "    [LoadNumber] [nvarchar](255) NULL,\n"
            "    [LoadInTime] [datetime] NULL,\n"
            "    [LoadOutTime] [datetime] NULL,\n"
            "    [LoadType] [nvarchar](255) NULL,\n"
            "    [Shift] [nvarchar](255) NULL,\n"
            "    [Operator] [nvarchar](255) NULL,\n"
            "    [Status] [bit] NULL,\n"
            "    [PartNumber] [nvarchar](255) NULL,\n"
            "    [ClientName] [nvarchar](255) NULL,\n"
            "    [AreaperPart] [float] NULL,\n"
            "    [WeightPerPart] [float] NULL,\n"
            "    [TotalWeight] [float] NULL,\n"
            "    [TotalArea] [float] NULL,\n"
            "    [ZincCD] [float] NULL,\n"
            "    [PartDesc] [nvarchar](255) NULL,\n"
            "    [BarrelNo] [nvarchar](255) NULL,\n"
            "    [Anodic1CD] [float] NULL,\n"
            "    [Anodic2CD] [float] NULL,\n"
            "    [AmpAkZinc] [float] NULL,\n"
            "    [isStationDipTimeExceed] [bit] NULL,\n"
            "    [Recipe_No] [nvarchar](255) NULL,\n"
            "    [SetCurrentAnodic] [float] NULL,\n"
            "    [SetCurrentZinc] [float] NULL,\n"
            "    [Thickness] [float] NULL,\n"
            "    [RouteCardNo] [nvarchar](255) NULL,\n"
            "    [FlatBarNo] [nvarchar](255) NULL,\n"
            "    [NoOfHanger] [nvarchar](255) NULL,\n"
            "    [Quantity] [float] NULL,\n"
            "    [AmpAnodic1] [nvarchar](255) NULL,\n"
            "    [AmpAnodic2] [nvarchar](255) NULL,\n"
            "    [AmpAlZinc] [nvarchar](255) NULL,\n"
            "    [AmpZinc] [nvarchar](255) NULL,\n"
            "    [NoOfBin] [nchar](10) NULL,\n"
            "    [NoOfBinP2] [nchar](10) NULL,\n"
            "    [PartNumber2] [nvarchar](255) NULL,\n"
            "    [ClientName2] [nvarchar](255) NULL,\n"
            "    [AreaperPart2] [float] NULL,\n"
            "    [WeightPerPart2] [float] NULL,\n"
            "    [Quantity2] [float] NULL,\n"
            "    [AmpAkZinc2] [float] NULL,\n"
            "    [ZincCD2] [float] NULL,\n"
            "    [PartDesc2] [nvarchar](255) NULL,\n"
            "    [Anodic1CD2] [float] NULL,\n"
            "    [Anodic2CD2] [float] NULL,\n"
            "    [RouteCardNo2] [nvarchar](255) NULL,\n"
            "    [PartName] [nvarchar](255) NULL,\n"
            "    [PartName2] [nvarchar](255) NULL,\n"
            "    [Recipe_No2] [nvarchar](15) NULL,\n"
            "    [SrNo] [int] IDENTITY(1,1) NOT NULL,\n"
            "    [updateStatus] [varchar](50) NULL\n"
            ") ON [PRIMARY]\nGO\n\n"
            "-- Change the leading USE statement to this plant's own database name before running."
        ),
    },
    {
        "id": "loadPartDetails", "label": "LoadPartDetails",
        "description": "Same table the Part Number lookup already reads — a basic row (LoadNumber + "
                        "DateTimeCol + LoadType) is now also written here on every new load.",
        "database": "", "tableName": "LoadPartDetails",
        # Verbatim from the user's own real SVI_STDB database — replaced the
        # earlier RahulTechBarrelLine reference-plant schema, which turned
        # out to be structured completely differently for THIS table (no
        # Shift/Operator/Status at all; built around Part-Master-style
        # fields instead — PartNumber/PartName/CustomerName/
        # SurfaceAreaPerPart/WeightPerPart/AnodicCleaningCD+Current/
        # AlkalineZincCD+Current, the exact same 8 fields Part Master
        # already shows). _process_event writes exactly LoadNumber/
        # DateTimeCol/LoadType here — everything else is a "Next Load"
        # field, explicitly deferred (no PLC tag config exists for these
        # yet). Constraint renamed PK_py_LoadPartDetails (not the original
        # script's PK_LoadPartDetails) — that name collided with the real
        # live table's own PK when first run; SQL Server constraint names
        # must be unique per-database, not just per-table.
        "createTableSql": (
            "USE [SVI_STDB]\nGO\n\n"
            "IF OBJECT_ID('dbo.py_LoadPartDetails', 'U') IS NOT NULL DROP TABLE [dbo].[py_LoadPartDetails];\nGO\n\n"
            "/****** Object:  Table [dbo].[py_LoadPartDetails] ******/\n"
            "SET ANSI_NULLS ON\nGO\n\nSET QUOTED_IDENTIFIER ON\nGO\n\n"
            "CREATE TABLE [dbo].[py_LoadPartDetails](\n"
            "    [PartNumber] [nvarchar](100) NULL,\n"
            "    [PartName] [nvarchar](100) NULL,\n"
            "    [CustomerName] [nvarchar](100) NULL,\n"
            "    [PartDescription] [nvarchar](max) NULL,\n"
            "    [SurfaceAreaPerPart] [float] NULL,\n"
            "    [WeightPerPart] [float] NULL,\n"
            "    [TotalWeight] [int] NULL,\n"
            "    [Quantity] [float] NULL,\n"
            "    [TotalSurfaceArea] [float] NULL,\n"
            "    [AnodicCleaningCD] [float] NULL,\n"
            "    [AnodicCleaningCurrent] [float] NULL,\n"
            "    [AlkalineZincCD] [float] NULL,\n"
            "    [AlkalineZincCurrent] [float] NULL,\n"
            "    [LoadType] [int] NULL,\n"
            "    [LoadNumber] [nvarchar](100) NULL,\n"
            "    [DateTimeCol] [datetime] NULL,\n"
            "    [updateStatus] [varchar](50) NULL,\n"
            "    [SrNo] [int] IDENTITY(1,1) NOT NULL,\n"
            " CONSTRAINT [PK_py_LoadPartDetails] PRIMARY KEY CLUSTERED\n"
            "(\n"
            "    [SrNo] ASC\n"
            ")WITH (PAD_INDEX = OFF, STATISTICS_NORECOMPUTE = OFF, IGNORE_DUP_KEY = OFF, "
            "ALLOW_ROW_LOCKS = ON, ALLOW_PAGE_LOCKS = ON, OPTIMIZE_FOR_SEQUENTIAL_KEY = OFF) ON [PRIMARY]\n"
            ") ON [PRIMARY] TEXTIMAGE_ON [PRIMARY]\nGO\n\n"
            "-- Change the leading USE statement / table name here to match whatever you actually create."
        ),
    },
    {
        "id": "loadDipTime", "label": "LoadDipTime",
        "description": "One row per station dip: dip-in/dip-out time, plus temperature/current/voltage/pH at that dip.",
        "database": "", "tableName": "LoadDipTime",
        # Verbatim from the user's own real SVI_STDB database — replaced
        # the earlier RahulTechBarrelLine reference schema, which used
        # DIFFERENT column names for several of the same values (LoadNo ->
        # LoadNumber; Temperature1 -> TemperatureActual; PHValue ->
        # ActualpH; Amp -> AmpHr; Voltage1 -> ActualVoltage) — all now fixed
        # in _process_event/_KIND_TO_COLUMN to match this real schema.
        # ALSO FIX the WagonTagStore table's own "Station" rows if any
        # DbColumn still says Temperature1/PHValue/Amp/Voltage1 — those are
        # DATA in that table, not something this file controls, and the
        # tag-store path is tried BEFORE this file's own _KIND_TO_COLUMN
        # fallback, so a stale DbColumn there silently drops the value
        # again regardless of this fix. Constraint/table-name mismatch
        # note: the user's own first attempt at this script correctly
        # created [dbo].[py_LoadDipTime], but then ran `ALTER TABLE
        # [dbo].[LoadDipTime] ADD DEFAULT ...` (missing the "py_" prefix) —
        # that targeted the LIVE table, which already had a default on
        # that column, hence "Column already has a DEFAULT bound to it."
        # Fixed below by qualifying the ALTER with the same py_ table name
        # the CREATE TABLE actually used.
        "createTableSql": (
            "USE [SVI_STDB]\nGO\n\n"
            "IF OBJECT_ID('dbo.py_LoadDipTime', 'U') IS NOT NULL DROP TABLE [dbo].[py_LoadDipTime];\nGO\n\n"
            "/****** Object:  Table [dbo].[py_LoadDipTime] ******/\n"
            "SET ANSI_NULLS ON\nGO\n\nSET QUOTED_IDENTIFIER ON\nGO\n\n"
            "CREATE TABLE [dbo].[py_LoadDipTime](\n"
            "    [ID] [float] NULL,\n"
            "    [LoadNumber] [nvarchar](max) NULL,\n"
            "    [StationNo] [float] NULL,\n"
            "    [DipInTime] [datetime] NULL,\n"
            "    [DipOutTime] [datetime] NULL,\n"
            "    [DipInShift] [nvarchar](max) NULL,\n"
            "    [DipOutShift] [nvarchar](max) NULL,\n"
            "    [Status] [bit] NULL,\n"
            "    [PartNumber] [nvarchar](max) NULL,\n"
            "    [TemperatureLowSP] [float] NULL,\n"
            "    [TemperatureHighSP] [float] NULL,\n"
            "    [TemperatureActual] [float] NULL,\n"
            "    [SetCurrent] [float] NULL,\n"
            "    [ActualCurrent] [float] NULL,\n"
            "    [AvgCurrent] [float] NULL,\n"
            "    [AmpHr] [float] NULL,\n"
            "    [SetVoltage] [float] NULL,\n"
            "    [ActualVoltage] [float] NULL,\n"
            "    [AvgVoltage] [float] NULL,\n"
            "    [HighSetpH] [float] NULL,\n"
            "    [LowSetpH] [float] NULL,\n"
            "    [ActualpH] [float] NULL,\n"
            "    [ConductivityActual] [float] NULL,\n"
            "    [ConductivityHighSP] [float] NULL,\n"
            "    [ConductivityLowSP] [float] NULL,\n"
            "    [Oven1Temp] [float] NULL,\n"
            "    [Oven2Temp] [float] NULL,\n"
            "    [Oven3Temp] [float] NULL,\n"
            "    [Oven4Temp] [float] NULL,\n"
            "    [isStationTimeOutOfRange] [bit] NULL,\n"
            "    [isStationTempOutOfRange] [bit] NULL,\n"
            "    [isStationCurrentOutOfRange] [bit] NULL,\n"
            "    [isStationpHOutOfRange] [bit] NULL,\n"
            "    [SrNo] [int] IDENTITY(1,1) NOT NULL,\n"
            "    [updateStatus] [varchar](50) NULL,\n"
            "    [isStationDipTimeExceed] [bit] NULL\n"
            ") ON [PRIMARY] TEXTIMAGE_ON [PRIMARY]\nGO\n\n"
            "ALTER TABLE [dbo].[py_LoadDipTime] ADD  DEFAULT ((0)) FOR [isStationDipTimeExceed]\nGO\n\n"
            "-- Change the leading USE statement / table name here to match whatever you actually create."
        ),
    },
]

_INVALID_OBJECT_RE = re.compile(r"Invalid object name '([^']+)'")


def _qualify_table(database: str | None, table: str) -> str:
    db_prefix = f"[{database}]." if database else ""
    return f"{db_prefix}[dbo].[{table}]"


def write_log_row(cfg: dict, database: str | None, table: str, values: dict, key: dict | None = None):
    """Generic Data Logger write — INSERT (key=None) or UPDATE (key =
    {col: value} WHERE clause, every key AND-ed together) into one of the
    tables configured on Data Logger Config. `values`' keys are the
    column names datalogger.py writes (LoadNumber, LoadInTime,
    TemperatureActual, ActualpH, ...) — a DIFFERENT real table may not have
    every one of them, so this reuses the exact same column-drop-and-retry
    resilience as query_trend_range/Part Master's own insert/update
    (_invalid_columns) rather than introducing a new approach: attempt the
    full write, and on "Invalid column name", drop just that column (warn),
    and retry with what's left — one wrong/missing column never blocks
    every other value this row would otherwise carry. A `None` value is
    never written (nothing to set) — same "don't write what wasn't given"
    rule the spec itself calls for. A bad KEY column (the UPDATE's own
    WHERE) is fatal, same reasoning as Part Master's key column: there's
    nothing left to reliably identify the row by. `table` blank (not
    configured on Data Logger Config) is a deliberate no-op, not an error —
    same "blank = skip this table" meaning used everywhere on that page.
    Returns (affected_row_count, warnings)."""
    if not table:
        return 0, []
    cols = {k: v for k, v in values.items() if v is not None}
    key = dict(key or {})
    from_sql = _qualify_table(database, table)
    warnings: list[dict] = []
    while True:
        if not cols:
            return 0, warnings
        try:
            if key:
                set_sql = ", ".join(f"[{c}] = %s" for c in cols)
                where_sql = " AND ".join(f"[{c}] = %s" for c in key)
                sql = f"UPDATE {from_sql} SET {set_sql} WHERE {where_sql}"
                params = tuple(cols.values()) + tuple(key.values())
            else:
                col_sql = ", ".join(f"[{c}]" for c in cols)
                placeholders = ", ".join(["%s"] * len(cols))
                sql = f"INSERT INTO {from_sql} ({col_sql}) VALUES ({placeholders})"
                params = tuple(cols.values())
            affected = _execute_with_retry(cfg, sql, params)
            return affected, warnings
        except Exception as e:
            bad = _invalid_columns(e)
            if not bad or any(c in bad for c in key):
                raise
            for c in list(cols):
                if c in bad:
                    warnings.append({"column": c})
                    cols.pop(c)


def log_row_exists(cfg: dict, database: str | None, table: str, where: dict) -> bool:
    """True if at least one row in `table` matches every (column, value) in
    `where`, AND-ed together — backs the Data Logger's own "already
    present" duplicate checks (spec: before a new-load or dip-in insert).
    `table` blank is a deliberate no-op (False, nothing configured there —
    same "blank = skip this table" meaning as write_log_row), but unlike
    write_log_row a bad WHERE column here is NOT silently dropped — a
    duplicate check that silently ignored its own filter could report a
    false "exists" against unrelated rows, which is worse than just letting
    the caller see the real error and decide how to proceed."""
    if not table:
        return False
    where_sql = " AND ".join(f"[{c}] = %s" for c in where)
    sql = f"SELECT TOP (1) 1 FROM {_qualify_table(database, table)}"
    if where_sql:
        sql += f" WHERE {where_sql}"
    rows = _fetchall_with_retry(cfg, sql, tuple(where.values()))
    return bool(rows)


def query_trend_range(cfg: dict, database: str | None, table: str, time_col: str,
                       columns: list[tuple], start: str, end: str, max_points: int = 1500):
    """The main chart-data read: every configured parameter column between
    `start` and `end` (both are plain strings — SQL Server converts them on
    bind, same as every other dynamic query in this module). `columns` is a
    list of (paramId, dbColumn) pairs — only the ones the frontend actually
    wants plotted right now, not necessarily every parameter configured for
    this trend (keeps both the query and the payload smaller when most
    series are hidden).

    Never returns more than max_points rows no matter how wide the window
    is: a cheap COUNT(*) over the SAME filtered window decides whether a
    plain ordered SELECT already fits under that cap, or whether NTILE
    buckets the window into max_points equal groups and returns each
    bucket's own time-averaged row instead — still one single indexed-range
    scan either way, never a full-table read. T-SQL's `%` modulo operator is
    deliberately avoided for this (it would collide with pymssql's own `%s`
    parameter-placeholder substitution in the same SQL text) in favour of
    NTILE, which needs no extra bind parameter at all.

    Same column-mapping resilience as Part Master: a configured parameter
    whose dbColumn SQL Server reports as "Invalid column name" is dropped
    and the query retried without it (collected into `warnings`) — one wrong
    mapping doesn't take the whole chart down. The time column itself is
    never droppable; if THAT one is wrong there's no x-axis left, so it
    propagates as a fatal error instead (translated by main.py the same way
    a bad Part Master key column is).

    Returns (rows, surviving_columns, warnings, total_rows) — rows is
    [(t, v1, v2, ...), ...] in time order; total_rows is the exact count in
    the window before any downsampling, so the caller can tell the frontend
    whether it's looking at raw or averaged points."""
    cols = list(columns)
    warnings: list[dict] = []
    from_sql = _qualify_table(database, table)
    while True:
        plain_col_sql = ", ".join([f"[{time_col}]"] + [f"[{c}]" for _, c in cols])
        try:
            count_rows = _fetchall_with_retry(
                cfg, f"SELECT COUNT(*) FROM {from_sql} WHERE [{time_col}] BETWEEN %s AND %s", (start, end),
            )
            total = count_rows[0][0] if count_rows else 0
            if total == 0:
                return [], cols, warnings, 0
            if total <= max_points:
                sql = (
                    f"SELECT {plain_col_sql} FROM {from_sql} "
                    f"WHERE [{time_col}] BETWEEN %s AND %s ORDER BY [{time_col}]"
                )
                rows = _fetchall_with_retry(cfg, sql, (start, end))
            else:
                buckets = max(1, min(int(max_points), int(total)))
                agg_col_sql = ", ".join(f"AVG(CAST([{c}] AS FLOAT)) AS [{c}]" for _, c in cols)
                select_extra = f", {agg_col_sql}" if agg_col_sql else ""
                sql = (
                    f"WITH ranged AS ("
                    f"SELECT {plain_col_sql}, NTILE({buckets}) OVER (ORDER BY [{time_col}]) AS __tile "
                    f"FROM {from_sql} WHERE [{time_col}] BETWEEN %s AND %s"
                    f") SELECT MIN([{time_col}]) AS [{time_col}]{select_extra} "
                    f"FROM ranged GROUP BY __tile ORDER BY MIN([{time_col}])"
                )
                rows = _fetchall_with_retry(cfg, sql, (start, end))
            return rows, cols, warnings, total
        except Exception as e:
            bad = _invalid_columns(e)
            keep, drop = [], []
            for fid, c in cols:
                (drop if c in bad else keep).append((fid, c))
            if not drop:
                raise
            for fid, c in drop:
                warnings.append({"field": fid, "column": c})
            cols = keep


def query_trend_tail(cfg: dict, database: str | None, table: str, time_col: str,
                      columns: list[tuple], limit: int = 500):
    """The Trend page's default/"jump to live" read: literally the last
    `limit` rows by time — `SELECT TOP (limit) ... ORDER BY [time_col] DESC`,
    reversed back to chronological order before returning — not a
    bounds-then-range round trip (the previous shape: a separate
    MAX/TOP(1)-by-DESC query to find "latest", then a second query for the
    [latest-duration, latest] window). On request, after that two-step
    shape kept showing a stale default window even once the bounds query
    itself was confirmed correct: splitting "find latest" and "fetch the
    window around it" into two queries left room for the two to disagree
    (a window computed from a timestamp that was already a moment stale, a
    config-reload or clock edge between the two calls, ...). A single
    ORDER-BY-DESC tail read can't drift from itself — whatever it returns
    IS "the most recent rows", full stop, with the actual elapsed time they
    span read back from their own timestamps rather than assumed from a
    separately-computed window. Same column-drop resilience as
    query_trend_range/query_trend_latest; the time column is never
    droppable."""
    cols = list(columns)
    warnings: list[dict] = []
    from_sql = _qualify_table(database, table)
    while True:
        col_sql = ", ".join([f"[{time_col}]"] + [f"[{c}]" for _, c in cols])
        try:
            sql = f"SELECT TOP ({int(limit)}) {col_sql} FROM {from_sql} ORDER BY [{time_col}] DESC"
            rows = _fetchall_with_retry(cfg, sql)
            return list(reversed(rows)), cols, warnings
        except Exception as e:
            bad = _invalid_columns(e)
            keep, drop = [], []
            for fid, c in cols:
                (drop if c in bad else keep).append((fid, c))
            if not drop:
                raise
            for fid, c in drop:
                warnings.append({"field": fid, "column": c})
            cols = keep


def query_trend_latest(cfg: dict, database: str | None, table: str, time_col: str,
                        columns: list[tuple], since: str, limit: int = 1000):
    """Incremental tail read for the Trend page's Live toggle — only rows
    strictly newer than `since` (the latest time value the frontend already
    holds), capped at `limit`, so a live tab polls a tiny slice every few
    seconds instead of ever re-reading the full table. Same column-drop
    resilience and never-drop-the-time-column rule as query_trend_range."""
    cols = list(columns)
    warnings: list[dict] = []
    from_sql = _qualify_table(database, table)
    while True:
        col_sql = ", ".join([f"[{time_col}]"] + [f"[{c}]" for _, c in cols])
        try:
            sql = (
                f"SELECT TOP ({int(limit)}) {col_sql} FROM {from_sql} "
                f"WHERE [{time_col}] > %s ORDER BY [{time_col}]"
            )
            rows = _fetchall_with_retry(cfg, sql, (since,))
            return rows, cols, warnings
        except Exception as e:
            bad = _invalid_columns(e)
            keep, drop = [], []
            for fid, c in cols:
                (drop if c in bad else keep).append((fid, c))
            if not drop:
                raise
            for fid, c in drop:
                warnings.append({"field": fid, "column": c})
            cols = keep
