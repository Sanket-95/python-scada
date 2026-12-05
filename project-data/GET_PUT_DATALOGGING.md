# GET / PUT Based Data Logging – Full Specification (for embedding in another application)

> Source of truth: `omron2\wagon_logger.py` → `PY_WagonLogger_omron.exe` (RahulTech Barrel Line, Omron NJ301).
> It is a Python port of the SCADA (Movicon) VB script **"RT Barrel W1 Datalog Script"** (`omron2\RT Barrel W1 Datalog Script.txt`).
>
> **IMPORTANT for the implementer:** this logic follows ONLY the VB script. Do **not** mix it with the two
> older data loggers in this repo (Mitsubishi `plc_logger.py` / Omron `PY_Dataloger_omron` — those are
> load-event based with dip-time arrays; this one is **wagon GET/PUT event** based). Do not change those apps.

---

## 1. Idea in one paragraph

The plant has transport wagons (W0..W6) that lift a load (barrel) **out of** a station (**GET = 1**) and put it
**into** a station (**PUT = 2**). For every wagon the PLC publishes a small set of variables describing the
**last move**: Get/Put flag, station number, load number, load type and the event date/time. The logger reads
these variables continuously; when a wagon's values **change and become stable**, that is one new event, and
it is written to the database:

| Event | Meaning | DB action |
|---|---|---|
| GET (1) at LOAD_STATION (1) | new load leaves the loading station | INSERT LoadData (+ LoadData1, LoadPartDetails) with "Next Load" tags |
| PUT (2) at a process station | **dip in** | INSERT LoadDipTime row (Status 0) |
| GET (1) at a process station | **dip out** | UPDATE LoadDipTime row → DipOutTime, Status 1 + station parameters (temperature, current, voltage, pH) |
| PUT (2) at UNLOAD_STATION (66) | load finished | UPDATE LoadData → LoadOutTime, Status 1 |
| Load No = 0 | no load on wagon | nothing written |

---

## 2. PLC side

### 2.1 Connection
- Omron NJ301, IP `192.168.250.1`.
- Protocol `cip` (EtherNet/IP, port 44818, reads NJ **variable names**, incl. array elements like `Actual_Temp[3]`)
  — variables must be **Network Publish = Publish Only** in Sysmac Studio.
- Alternative `fins` (UDP/TCP port 9600, D-memory addresses, needs a free `FINS_SRC_NODE`, e.g. 125).
- Read timeout 2 s, reconnect every 5 s on failure (log "PLC connection failed … retry #n").
- Several values with consecutive array indexes are merged into one block read.
- A single variable the PLC rejects → value = None, logged once, other values still read. Only "connection closed /
  no reply" errors drop the connection.
- REAL values are rounded to 7 significant digits (6.3 not 6.30000019).

### 2.2 Wagon variables (per wagon N = 0..6, all INT16)

| Field (internal) | NJ variable | Required |
|---|---|---|
| getput | `WN_Get_1_Put_2` | yes (1 = GET, 2 = PUT, other = ignored) |
| station | `WN_Stn_No` | yes |
| load_type | `WN_Load_Type` | no |
| ev_year | `WN_Year_Event_Occurance` | yes |
| ev_month | `WN_Month_Event_Occurance` | yes |
| ev_day | `WN_Date_Event_Occurance` | yes |
| ev_hour | `WN_Hours_Event_Occurance` | yes |
| ev_min | `WN_Minutes_Event_Occurance` | yes |
| ev_sec | `WN_Seconds_Event_Occurance` | yes |
| ln_year | `WN_Year_Load_Generation` | no |
| ln_mmdd | `WN_MMDD_Load_Generation` | yes |
| load_no | `WN_Load_No` | yes |

Field recognition is by TagName (or Description) with the `WN_` prefix removed, case/space/underscore
insensitive, "occurrence" = "occurance". Accepted aliases:
`get_1_put_2|get1_put2|getput`, `stn_no|station_no`, `date_|day_event_occurance`, `hours_|hour_`, `minutes_|minute_`,
`seconds_|second_`, `load_no|load_number`.
A wagon missing any required field is **not used** (logged "MISSING … wagon NOT used").

### 2.3 Extra tags read only AT the event (like `GetVariableValue` in VB)
- **Next Load** group – read on GET at the loading station (part number, client, CD values …) → LoadData columns.
- **Station** group – read on GET (dip out) at that station → LoadDipTime columns (or `LoadData.<col>`).

---

## 3. Tag table (database driven) – `dbo.PY_Wagon_TagStore`

```sql
CREATE TABLE dbo.PY_Wagon_TagStore (
    Id          INT IDENTITY(1,1) PRIMARY KEY,
    TagGroup    NVARCHAR(50)  NOT NULL,   -- 'Wagon 0'..'Wagon 6' | 'Next Load' | 'Station'
    TagName     NVARCHAR(100) NOT NULL,   -- for wagons it tells the field: W1_Stn_No, W1_Load_No ...
    Description NVARCHAR(200) NULL,
    PLCAddress  NVARCHAR(100) NOT NULL,   -- NJ variable name (cip) or D address e.g. D6500 (fins)
    DataType    NVARCHAR(20)  NOT NULL,   -- INT16 INT32 UINT16 UINT32 FLOAT BOOL STRING
    DbColumn    NVARCHAR(100) NULL,       -- Next Load / Station: target column
                                          --   Station: LoadDipTime column, or 'LoadData.<column>'
    StationNos  NVARCHAR(100) NULL,       -- Station: station number(s): 4 | 18,19,20 | 11-18
    IsActive    BIT NOT NULL DEFAULT 1    -- 0 = ignored
);
```

Rules:
- Only `IsActive = 1` rows are used.
- Same PLCAddress listed twice → read once (error if two different DataTypes).
- Unknown TagGroup → row skipped with warning.
- `Next Load` row without DbColumn → skipped. `Station` row without DbColumn or StationNos → skipped.
- Table is re-read every `TAGS_RELOAD_MIN` (5) minutes; if changed → reloaded live, no restart.
- Every successful load is saved to `wagon_tags_cache.json`; if the DB is down at start, the cache is used.
- Start-up waits (retry every DB_RETRY_SEC) until at least one complete wagon is available.

Full seed scripts: `omron2\create_wagon_tagstore.sql` (wagons + next load + station) and
`omron2\station_tags.sql` (only the Station rows; safe to re-run: DELETE + INSERT in a transaction).

### 3.1 Wagon rows (84 rows = 7 wagons × 12)
`(N'Wagon 1', N'W1_Stn_No', N'W1 Stn No', N'W1_Stn_No', N'INT16', NULL, NULL, 1)` … for every field of §2.2.

### 3.2 Next Load rows (IsActive = 0 until real PLC names are confirmed)
DbColumn ← PLCAddress (type):
LoadType←NextloadLoadType(INT16), PartNumber←NextloadPartNumber(STRING), ClientName←NextloadClientName(STRING),
AreaperPart←NextloadAreaPerPart(FLOAT), WeightPerPart←NextloadWeightPerPart(FLOAT), TotalWeight←NextloadTotalWeight(FLOAT),
Anodic1CD←NextloadAnodic1CD, Anodic2CD←NextloadAnodic2CD, AmpAkZinc←NextloadAlklineZincCD, ZincCD←NextloadZincNiCD (FLOAT),
PartDesc←NextloadPartThickness(STRING), BarrelNo←NextLoadBarrelNo(INT16), Recipe_No←NextLoad_RecipeName(STRING),
NoOfBin←NextLoadNoOfBin(INT16), RouteCardNo←NextLoad_RouteCardNo(STRING), NoOfBinP2←NextLoadNoOfBin2(INT16),
PartNumber2, ClientName2, AreaperPart2, WeightPerPart2, Anodic1CD2, Anodic2CD2, AmpAkZinc2, ZincCD2, PartDesc2,
RouteCardNo2, PartName←NextLoadPartName, PartName2←NextLoadPartName2.

### 3.3 Station rows (98 rows, 80 active) – read at DIP OUT
All INT16. `k` = VB `Array_Actual_Temperature2[k]` index → NJ `Actual_Temp[k+1]`.

| DbColumn | PLCAddress | StationNos |
|---|---|---|
| Temperature1 | Actual_Temp[1] | 2 |
| Temperature1 | Actual_Temp[2] | 3 |
| Temperature1 | Actual_Temp[3] | 4 |
| Temperature1 | Actual_Temp[4] | 11 |
| Temperature1 | Actual_Temp[5] | 18,19,20 |
| Temperature1 | Actual_Temp[6] | 21,22,23 |
| Temperature1 | Actual_Temp[7] | 24,25,26 |
| Temperature1 | Actual_Temp[8] | 27,28,29 |
| Temperature1 | Actual_Temp[9] | 33,34,35 |
| Temperature1 | Actual_Temp[10] | 36,37,38 |
| Temperature1 | Actual_Temp[13] | 49 |
| Temperature1 | Actual_Temp[14] | 52 |
| Temperature1 | Actual_Temp[15] | 59 |
| Temperature1 | Actual_Temp[16] | 62 |
| Temperature1 | Actual_Temp[17] | 63 |
| Temperature1 | Actual_Temp[18] | 64 |
| AvgCurrent / SetCurrent / Voltage1 | `Rectifier_n_Avg_Amps` / `Rectifier_Auto_Set_Current_n` / `Rectifier_n_Actual_Voltage` | rectifier n = 1..20 at stations 4, 11, 18..29, 33..38 (in that order) |
| PHValue | NITRIC_Ph_1 | 45 |
| PHValue | NITRIC_Ph_2 | 47 |
| PHValue | Passivation_1_pH | 49 |
| PHValue | Passivation_2_pH | 52 |
| LoadData.AmpAnodic1 / AmpAnodic2 / AmpAlZinc (n 3–14) / AmpZinc (n 15–18) | `Amp_Hr_Rect_n_ACC_INT` n = 1..18 | IsActive = 0 (VB never sets Actual_AmpHrN) |

Real PLC names come from `omron2\tag details.xlsx` (sheet "Anolog Tags": PLC Tag ↔ SCADA Variable ↔ %D address;
sheet "tank linup": station list).

---

## 4. Database tables written

Configurable in `.env` so the logger can run **in parallel** with the live SCADA script on copies:

| .env | Default (parallel mode) | Live replacement |
|---|---|---|
| TABLE_LOADDATA | PY_LoadData3 | LoadData |
| TABLE_LOADDATA1 | (empty = not written) | LoadData1 |
| TABLE_LOADPARTDETAILS | (empty = not written) | LoadPartDetails |
| TABLE_LOADDIPTIME | PY_LoadDipTime3 | LoadDipTime |

Copies are created with `SELECT TOP 0 * INTO dbo.PY_LoadData3 FROM dbo.LoadData` (and LoadDipTime), then every
NOT NULL column (except identity/computed) is altered to NULL because defaults are not copied
(see step 2 of `create_wagon_tagstore.sql`).

LoadDipTime columns: `ID, LoadNo, LoadType, PartNumber, StationNo, DipInTime, DipOutTime, Status, Temperature1,
Temperature2, Voltage1, Current1, Voltage2, Current2, Amp, PHValue, SetCurrent, ActualCurrent, AvgCurrent,
isStationDipTimeExceed, SrNo, updateStatus`.

Writing rules (generic insert/update helper):
- Table columns are read once from `sys.columns` (name, type, is_identity, is_computed) and cached per connection.
- A value for a column that does not exist / is identity / computed → not written, warning
  "column(s) not in table, not written".
- `None` values are not written.
- If a target column is a text type (char/varchar/nchar/nvarchar/text/ntext) a datetime is written as text
  `TIME_TEXT_FORMAT` = `yyyy/MM/dd HH:mm:ss` (as the VB script); also in WHERE conditions.
- Column name match is case-insensitive.
- Every SQL is logged with its rendered parameters, row count and duration in ms.

---

## 5. Event detection (main loop)

1. Read all wagon tags (one block read) every `READ_INTERVAL_MS` (0 = continuous).
2. Per wagon: skip if any required value is None.
3. **Signature** = (getput, station, ev_year, ev_month, ev_day, ev_hour, ev_min, ev_sec, ln_mmdd, load_no,
   load_type, ln_year).
4. If signature == last seen → count += 1, else count = 1 and `since = now`.
5. Event fires when: `count >= STABLE_READS (2)` **and** stable for `>= STABLE_MS (300 ms)` **and**
   signature != last processed signature. (Protects against half-written PLC values.)
6. First signature after start: processed if `PROCESS_ON_START=true` (safe — every write checks duplicates),
   otherwise only remembered.
7. getput not 1/2 → ignored.
8. Build event (§6). Load No 0 → log "Load No is 0 - nothing written", CSV row, stop.
9. If GET: read the extra tags now — Next Load tags (station == LOAD_STATION) or that station's Station tags.
10. Put the event in a FIFO **queue**; a separate DB thread writes it (§8). PLC reading never waits for SQL.

---

## 6. Building the event

- **Load number** = `YYYY/MM/DD-N`
  - year: `ev_year` (`LOADNO_YEAR_FROM=event`, as VB) or `ln_year` (`=load`, if non-zero); 2-digit → +2000.
  - month/day from `ln_mmdd`: `"1022"` → 10/22, `"905"` → 09/05 (last 2 digits = day). If mmdd = 0 → today.
  - N = `load_no` (int, no padding). Example `2026/10/22-25`.
- **Event time** = datetime(ev_year(+2000), ev_month, ev_day, ev_hour, ev_min, ev_sec); invalid → PC time,
  noted in the log.
- **Shift** (from PC time): 1 = 06:05:01–14:05:00, 2 = 14:05:01–22:05:00, 3 = rest.
- **Production day window** = 06:00 → next day 06:00 containing now.

---

## 7. Event processing (VB script logic) – exact

Let `ln` = load number, `stn` = station, `t` = event time.

### 7.1 GET (1) and stn == LOAD_STATION → new load
1. `SELECT TOP 1 * FROM LoadData WHERE LoadNumber = ln` → found → **"already present"**, nothing written.
2. Row = `LoadNumber=ln, LoadInTime=t, LoadOutTime=t, LoadType=(NextLoad LoadType or wagon load_type),
   Shift, Operator=OPERATOR ('NA'), Status=0, SetCurrentAnodic=0, SetCurrentZinc=0` + all Next Load values.
3. INSERT into LoadData and LoadData1 (if configured).
4. LoadPartDetails (if configured): same row without LoadInTime/LoadOutTime, plus `DateTimeCol=t`.

### 7.2 GET (1) at another station → DIP OUT
1. Station values: `DbColumn` starting with `LoadData.` go to LoadData, others (optionally `LoadDipTime.` prefix)
   go to LoadDipTime.
2. `UPDATE LoadDipTime SET DipOutTime=t, Status=1, isStationDipTimeExceed=0, <station values>
    WHERE LoadNo=ln AND StationNo=stn AND Status=0`
3. If LoadData values: `UPDATE LoadData SET <values> WHERE LoadNumber=ln`.
4. 0 rows → result "NO open LoadDipTime row (Status=0) … nothing to close" (not an error).

### 7.3 PUT (2) and stn == UNLOAD_STATION → load out
`UPDATE LoadData SET LoadOutTime=t, Status=1 WHERE LoadNumber=ln AND Status=0`
(0 rows → "load not open").

### 7.4 PUT (2) at another station → DIP IN
1. Duplicate check: `SELECT TOP 1 * FROM LoadDipTime WHERE LoadNo=ln AND StationNo=stn
   AND DipInTime BETWEEN dayStart AND dayEnd` (06:00–06:00 window) → found → "already present", skip.
2. `SELECT TOP 1 * FROM LoadData WHERE LoadNumber=ln`:
   - found → PartNumber = its PartNumber (trimmed, empty → 'NA');
   - not found and stn > LOAD_STATION → INSERT basic row into LoadData (+LoadData1):
     `LoadNumber, LoadInTime=t, LoadOutTime=t, Shift, Operator, Status=0`.
3. `INSERT LoadDipTime (LoadNo=ln, PartNumber, StationNo=stn, DipInTime=t, DipOutTime=t, Status=0)`.

### 7.5 Load No 0 → nothing (as VB).

---

## 8. Database thread & error handling

- One background thread pops events from the FIFO queue head; idles 50 ms when empty; also reloads the tag table.
- DB connection checked/reopened before each event; `conn.timeout = DB_QUERY_TIMEOUT` (30 s) so a query never hangs.
- **Transient errors** (event kept at queue head, retried every `DB_RETRY_SEC`=10 s up to `DB_EVENT_RETRIES`=60
  times ≈ 10 min, PLC reading continues): connection dead, or message contains
  `(701)` out of memory, `(1205)` deadlock, `(8645)` memory wait, `HYT00`/`HYT01` timeout, `08S01`, `08001`,
  `Communication link`.
- Other errors / retries exhausted → event dropped, logged "EVENT #n FAILED", CSV row with `FAILED: <error>`.
- Event > 5 s → warning "Database slow … PLC reading is not affected".
- Thread never dies (any exception logged, sleep, continue).

---

## 9. Datalog CSV

- Folder `DATALOG_DIR` (datalog), file `datalog_YYYY-MM-DD.csv`, one row per event, never deleted.
- Header: `Event No, Wagon, Get 1 Put 2, Station, Load Type, Load No, Load Number, Event Time, Shift, Result, Values`
  (`Values` = `col=value | col=value` of the extra tags; `Result` = what was done in the DB).
- Day file + header ensured at start and at midnight.
- File locked (open in Excel) → row kept in a pending file and merged into the day file once it is free;
  both locked → fallback file.

---

## 10. Logs & monitoring

- `logs\log_YYYY-MM-DD.txt`, retention `LOG_RETENTION_DAYS` (10) – purged at day change.
- Start banner: PLC, read mode, DB, tables (+ column count check), stations, tag summary per wagon /
  next load / station.
- Each event: `EVENT #n Wk: GET (1) from|PUT (2) on station S | load L | time T | shift X` + raw PLC values,
  then every SQL with rows + ms, then `EVENT #n done: <result> (ms)`.
- `MONITOR` line every `MONITOR_LOG_SEC` (60): PLC connected, wagons OK, reads + avg ms, events, DB errors,
  queue length, total events, uptime.

---

## 11. Process model (must keep running unattended)

Six processes are normal in Task Manager (each PyInstaller onefile = 2).

1. **Manual start (double-click)**: kills older copies of **the same exe name only** (other apps on the same PLC
   are never touched), spawns `--worker`, then shows the log live in the console ("viewer"). Closing the window
   does not stop logging. If the viewer sees no worker (checked every 3 s) it spawns it again.
2. **`--worker` (supervisor)**, no window: starts `--logger` as a child (`CREATE_NO_WINDOW`,
   env `PYINSTALLER_RESET_ENVIRONMENT=1`), waits; whenever it exits → logs exit code and restarts after 10 s.
   Child stdout/stderr → `logs\crash_output.txt` (with "--- time logger start #n" marker).
3. **`--logger`**: the actual logger; `faulthandler` enabled (hard crash stack → crash_output.txt);
   `run_forever` restarts the main loop after 10 s on any unexpected exception.
4. **`--foreground`**: old mode, runs in the console only (debug).

---

## 12. `.env` (complete, next to the exe)

```ini
PLC_PROTOCOL=cip            # cip | fins
PLC_IP=192.168.250.1
PLC_PORT=                   # empty = 44818 (cip) / 9600 (fins)
FINS_PROTOCOL=udp
FINS_DEST_NET=0
FINS_DEST_NODE=0
FINS_DEST_UNIT=0
FINS_SRC_NET=0
FINS_SRC_NODE=125
FINS_SRC_UNIT=0
TIMEOUT=2
PLC_RETRY_SEC=5

READ_INTERVAL_MS=0          # 0 = continuous
STABLE_READS=2
STABLE_MS=300
PROCESS_ON_START=true

DB_SERVER=.\SQLEXPRESS
DB_NAME=RahulTechBarrelLine
DB_USER=<user>
DB_PASSWORD=<password>
DB_DRIVER=auto
DB_TIMEOUT=5
DB_RETRY_SEC=10
DB_QUERY_TIMEOUT=30
DB_EVENT_RETRIES=60

TAGS_TABLE=PY_Wagon_TagStore
TAGS_RELOAD_MIN=5
TAG_CACHE_FILE=wagon_tags_cache.json

TABLE_LOADDATA=PY_LoadData3
TABLE_LOADDATA1=
TABLE_LOADPARTDETAILS=
TABLE_LOADDIPTIME=PY_LoadDipTime3

LOAD_STATION=1
UNLOAD_STATION=66
LOADNO_YEAR_FROM=event      # event | load
OPERATOR=NA
TIME_TEXT_FORMAT=%Y/%m/%d %H:%M:%S

LOG_DIR=logs
LOG_RETENTION_DAYS=10
DATALOG_DIR=datalog
MONITOR_LOG_SEC=60
```

---

## 13. Files of the reference implementation (`omron2\`)

| File | Role |
|---|---|
| `wagon_logger.py` | everything in this document (config, TagSet, Reader, Db, process_event, DbWorker, main loop, supervisor, viewer) |
| `cip_client.py` | EtherNet/IP CIP Read Tag client (`open_cip`, `read_tag(name, index, count)`, `CipError`) |
| `fins_client.py` | FINS client (`open_plc`, `read_words`, `FinsError`) |
| `tags.py` | `make_tag`, `build_blocks` (merge consecutive array elements / addresses), `cip_value`, `_decode`, `set_protocol` |
| `db.py` | `Database` (pyodbc, driver auto-detect, `is_alive`, `query`), `describe_error`, `quote_name`, `render_sql` |
| `applog.py` | daily log file, `purge_old_files`, `log_file_for`, `now_text` |
| `datalog.py` | daily CSV with locked-file pending / fallback (`ensure_day_file`, `write_event`) |
| `instance.py` | `stop_old_instances`, `spawn_worker`, `find_worker`, `is_frozen`, `CREATE_NO_WINDOW` |
| `wagon.env` | template `.env` |
| `create_wagon_tagstore.sql` | PY_ table copies + tag table + all seed rows |
| `station_tags.sql` | Station rows only (re-runnable) |
| `build_wagon.bat` | `pyinstaller --onefile --console --name PY_WagonLogger_omron wagon_logger.py` → `dist\wagon\` + copies .env and SQL |
| `RT Barrel W1 Datalog Script.txt` | original VB script (reference) |
| `tag details.xlsx` | real PLC tag names / station line-up |

---

## 14. Steps to embed in another application

1. Get from the new plant: PLC type/IP/protocol, wagon variable names (or D addresses), loading and unloading
   station numbers, station → temperature / rectifier / pH tag mapping, DB name and table names.
2. Create the tag table + seed rows (adapt §3 rows: PLCAddress, DataType, StationNos). Keep Next Load rows
   IsActive = 0 until the names are verified.
3. Create `PY_` copies of LoadData / LoadDipTime to run **in parallel** with the existing system first.
4. Port / reuse the modules in §13; keep the event rules of §5–§7 exactly (stable detection, duplicate checks,
   Status 0/1 handling, 06:00 day window, Load No 0 skip).
5. Keep PLC reading and DB writing in separate threads with the FIFO queue and transient retry (§8).
6. Keep the self-healing process model (§11) if it runs as an exe on a plant PC.
7. Test with a simulated PLC (fake CIP server that scripts events: new load at stn 1, dip in/out, load 99 not in
   LoadData, same dip in twice, Load No 0, unload at 66, values written one by one with delay) and with test
   tables in `tempdb` before connecting to the real PLC/DB.
8. Compare `PY_` tables with the live tables for a few days, then switch `TABLE_*` to the live tables and stop
   the SCADA script.
