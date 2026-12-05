# Protovec SCADA — Wagon Transport App

This file is auto-loaded by Claude Code whenever it works in this repo. It exists so
a Claude Code session on a *different machine* has full context without having lived
through the original debugging conversation. Read this before making changes.

## What this is

A SCADA visualization + control app for a plating-line wagon transport system
(wagons carrying barrels/baskets/racks between process tanks). Two active parts:

- **`backend-fastapi/`** — Python FastAPI backend: PLC polling, live tag WebSocket
  stream, saved config storage, exe builder.
- **`frontend/`** — React 19 + React Three Fiber (R3F) frontend: 3D/2D plant
  visualization, all configuration screens.

**Only these two folders matter.** The repo root also has:
- **`legacy-grpc/`** — `backend/` (old Node gRPC client) and `dotnet-grpc/` (old
  .NET gRPC tag server), both superseded by `backend-fastapi`, untouched for
  months, plus `GRPC-FILES-EXPLAINED.md`/`GRPC-SERVER-GUIDE.md` describing them.
  Moved into this one folder (on request) purely to tidy the repo root — ignore
  it the same as before.
- **`project-data/`** — everything else that used to sit loose at the repo root:
  reference docs (`GET_PUT_DATALOGGING.md`, `plc.md`, `help.txt`), estimates/
  trackers (`SCADA_Master_App_Estimate.xlsx`, `Screen_Deployment_Status.xlsx`,
  `pert master.xlsx`), `Roadmap/`, `notes/` (includes the theme reference image
  the Start Screen redesign was built from), and assorted screenshots. Same
  deal — supportive material, not app code.
- **`indiscadapy/`** — an unrelated project (different client/system), left
  exactly where it was. Ignore it.

## Architecture

```
PLC (Mitsubishi FX5U, MC protocol) <--poll--> plc_publisher.py --> TagStore --> WebSocket --> React frontend
                                                                       ^
savedUserConfig.json / savedPlcConfig.json <--- config_store.py ------+
(read by both the live poller AND the frontend's own REST config endpoints)
```

- **Live tags**: `plc_publisher.py` polls the PLC every 0.5s, publishes into
  `tag_store.TagStore`, which fans out over a WebSocket (`ws://host:50054/`) that the
  frontend's `useTagSocket.js` hook consumes. Every live value flows through this
  one path — tank load status, wagon location, lift/mode bits, station parameters,
  load numbers, everything.
- **Saved config**: `config_store.py` reads/writes JSON files. In dev, these live at
  `frontend/src/config/*.json` (same files the Vite dev server's own middleware in
  `vite.config.js` reads/writes — so dev-mode and the backend never disagree). In a
  **generated exe**, they live in a `config/` folder next to the exe; `exe_builder.py`
  seeds them once at build time from whatever's currently saved in dev.
- **Everything that needs to survive into a generated exe MUST go through
  `userCfg`** (persisted via `saveUserConfig()` + `saveUserConfigToFile()` in
  `WagonScada3D.jsx`, backed by `savedUserConfig.json`). Plain `localStorage` does
  **not** survive into an exe — this bit us once already (see Gotchas below).

## Backend modules (`backend-fastapi/`)

- `main.py` — FastAPI app, WebSocket tag stream, all REST endpoints (config
  get/save, PLC connection test, exe generation). Also
  `GET /api/master-config/export` + `POST /api/master-config/import` — see
  "Master Config export/import" under Feature notes.
- `plc_publisher.py` — the live polling loop. Holds **one persistent PLC
  connection**, reused across polls (critical — see Gotchas). Reads tank-load tags,
  wagon-location tags, wagon lift/mode tags, station parameter tags, and station
  Load Number tags, all in one batch per poll tick. Has a `DEBUG_LOG` flag that
  prints every tag read to the console (shows in a built exe's console window too,
  since exes are built without `--noconsole`) — extremely useful for diagnosing live
  issues, was used heavily throughout this project's PLC debugging. Also runs
  `_resolve_wagon_part_numbers` after every poll's batch read — see "Part Number
  column" under Feature notes.
- `db_client.py` — SQL Server access for the Part Number column's PartName lookup,
  via `pymssql` (chosen over `pyodbc` specifically so a built exe doesn't depend on
  the Microsoft ODBC Driver for SQL Server being separately installed on whatever
  machine it runs on). Holds one persistent connection, reused across polls, same
  pattern as `plc_publisher.py`'s PLC connection. `test_connection()` backs the
  Database Connection Test page; `query_part_name()` backs the live lookup.
- `plc_clients/mitsubishi_client.py` — wraps `pymcprotocol.Type3E` with a **framed
  receive fix** (`_recv_exact`) and a **batched multi-tag read** (`read_tags_batch`).
  Both fixes were hard-won — see "The Mitsubishi PLC Saga" below before touching
  this file.
- `plc_clients/siemens_client.py`, `omron_client.py` — Siemens S7 (via `snap7`) and
  Omron FINS (via `finscommand`) clients, much simpler, no known issues.
- `config_store.py` — the JSON config read/write + exe-seed-copy logic described
  above. `write_json` passes `ensure_ascii=False` to `json.dumps` — without it,
  any non-ASCII character already saved (e.g. a station parameter's `°C` unit)
  gets escaped to `°C` on the next write through this function. Same value
  once parsed, but it churns the committed `saved*.json` files with a noisy diff
  for no real change, and would otherwise diverge from how the frontend's own
  `JSON.stringify` (used by `vite.config.js`'s dev-mode `jsonFileApi` middleware,
  which handles these same files' GET/POST in dev) writes them — that path never
  escapes. Found via the Master Config export/import feature below, which is the
  first thing to round-trip a file through this function outside of a normal
  save (an exe's own saves, and the new Import below, always go through this
  Python path, never the dev-only JS one).
- `tag_store.py` — in-memory tag store + WebSocket fan-out (simple pub/sub, replays
  the last batch to a newly-connected client).
- `exe_builder.py` — builds the **full app exe** (frontend + backend bundled by
  PyInstaller via the App Builder UI page). Seeds `savedPageSelection/PlcConfig/
  UserConfig/HeaderConfig/DbConfig.json` into the exe — nothing else. Any new persisted
  feature that isn't inside `userCfg` (or one of these other seeded files) won't
  make it into a generated exe. Also passes `--collect-all pymssql` to PyInstaller
  (only when pymssql is actually importable in the venv running the build — checked
  via `importlib.util.find_spec`, so a build without it still succeeds and Part
  Number just stays dark, same as today). **Without this, a deployed exe's Part
  Number column silently never looks anything up**: pymssql is a C extension
  wrapping FreeTDS and ships its own DLLs inside the wheel, which PyInstaller's
  static import analysis doesn't find on its own — `plc_publisher.py`'s guarded
  `import db_client` then fails at exe runtime (even though it imports fine in the
  dev venv) and falls back to `db_client = None`, with the import failure now
  printed to the exe's console (previously silent — see Gotchas #6). If a report
  of "Part Number always 0/empty in the built exe" ever comes up again after this
  fix, check that console line first.
- `test_exe_builder.py` + `plc_test_logger.py` — builds a **tiny console-only exe**
  (no frontend, no FastAPI) that just connects to the saved PLC config and prints a
  handful of ad-hoc tags to the console forever. Triggered from the "Quick Test EXE"
  section of the PLC Connection Test page. Much faster to build than the full app
  exe — this was built specifically to speed up PLC debugging iteration.

## Frontend modules (`frontend/src/`)

- `components/WagonScada3D.jsx` — the mega-component. Contains almost everything:
  the sidebar nav, the 3D scene (`Scene3D`, `Tank3D`, `TankGroup3D`, `Wagon3D`), the
  2D pane wrapper, every live-tag effect (tank load, wagon location, wagon lift
  flag, wagon mode, station parameters, load numbers), and the top-level
  `WagonScadaApp` that owns `userCfg` and all the save handlers. If in doubt, this
  is probably the file to look in.
- `hooks/useWagonSimulation.js` — the wagon/station physics simulation (runs via
  `requestAnimationFrame`). Drives wagon `x` position, load animation state,
  station `hasLoad`/`fillLevel`/temperature. Exposes `setWagonTarget`,
  `snapWagonToTank`, `setWagonLoadFlag`, `setWagonMode`, `setStationHasLoad`.
  **Important**: uses a fixed-timestep catch-up loop (not a single `dt` per frame)
  specifically so the sim doesn't "pause" while the browser tab is hidden/minimized
  — see Gotchas.
- `config/tagConfig.js` — tag-config helpers: `getTankTags`, `getWagonTags`,
  `getStationParams`, `getStationLoadNumbers`, `getStationExtraCols`/
  `getStationExtraValues`, `getStationColumnOrder`/`orderStationColumns`/
  `FIXED_STATION_COLS`, `getWagonPartNumberTags`/`PART_NUMBER_TAG_FIELDS`,
  `TAG_DATA_TYPES`.
- `config/dbConfig.js` — SQL Server connection form persistence (Database Connection
  Test page), same dual localStorage + backend pattern as `config/plcConfig.js`.
- `components/StationNamesConfigPage.jsx` — "STATION INFO — NAME CONFIGURATION"
  page. Shows each station's name (read-only, sourced from Mimic Page Config's
  label — this page used to have its own separate editable name, removed), the
  flexible parameter list (expand/collapse per station), the Load Number column +
  array-fill, and the Excel import trigger.
- `components/StationParamsImportModal.jsx` — Excel import for station parameters.
  **Wide format**: one row per station, a fixed 3-column group (`<Kind> Address`,
  `<Kind> Type`, `<Kind> Unit`) per recognized parameter kind, fully auto-detected
  from headers (no manual column mapping).
- `components/WagonTagsPage.jsx` — "WAGON LOCATION TAG CONFIGURATION" page: per-
  wagon location tag, up-lift/down-lift tags, auto/manual/service mode tags.
- `components/PlcConnectionTestPage.jsx` — brand/IP/port form + live connection
  test + the "Quick Test EXE" generator (array-fill tag entry, build/download).
- `components/DbConnectionTestPage.jsx` — SQL Server form (server/port/database/
  username/password) + live connection test, modeled directly on
  `PlcConnectionTestPage.jsx`'s layout/pattern. Sidebar nav id `db-test`, placed
  right under PLC Connection Test in the DIAGNOSTICS section. This is what the
  Part Number column (see Feature notes) queries live against. A read-only
  **CURRENT CONFIGURATION** card sits above the editable form (added on request
  — the password field being masked made it otherwise impossible to tell at a
  glance whether one was already saved), showing what's actually loaded from
  the server right now — Port shows "Auto (named instance)" when blank (see the
  named-instance port note below) and Password shows "••••••••• (saved)" or
  "Not configured", never the value itself.
  **Port defaults to blank, not 1433** — a named instance (e.g. `.\SQLEXPRESS`,
  the real shape of a connection this was built against) resolves its own,
  often dynamic, port via the SQL Server Browser service when no port is
  given; forcing 1433 by default would break that resolution. `db_client.py`'s
  `_connect()` only passes a `port` kwarg to `pymssql.connect()` when the user
  actually set one.
- `components/TankTagsPage.jsx` — "MIMIC PAGE CONFIGURATION" — tag name/label/PLC
  address/type per tank, plus Excel import (`ExcelTagImportModal.jsx`).

## The Mitsubishi PLC saga (read before touching `mitsubishi_client.py`)

This took a very long debugging session against a real FX5U at `192.168.3.13`. The
short version, in order of what was tried:

1. **First symptom**: every tag read as exactly 0, no error. Root cause turned out
   to be a **partial-TCP-read bug**: `pymcprotocol`'s stock `_recv()` does a single
   `sock.recv()` call, which can return less than a full frame when the response is
   split across TCP segments. Fixed with `_recv_exact()` (loop until the full
   declared length is read).
2. **Wrong turn**: before finding the real cause, SLMP (a different, newer
   Mitsubishi protocol) was implemented from scratch, on the theory that
   `pymcprotocol`'s MC protocol 3E frame wasn't supported by FX5U/iQ-F series. This
   was **wrong** — confirmed by finding a working reference app (`ASTIMO/
   py_datalogger`, a sibling project under `D:\Protovec\SignalR\ASTIMO`) that
   successfully talks to the exact same hardware using plain `pymcprotocol` with
   just the `_recv_exact` fix. The SLMP implementation was deleted; don't reinvent
   it.
3. **Wrong port**: `5003` vs `5023` vs `5002` confusion — this FX5U has **multiple
   independent Ethernet "Open Settings"** in GX Works2/3, each bound to its own
   port (e.g. Movicon on 5022, a different data logger on 5023). The port that
   turned out correct for *this* station's PLC (`192.168.3.13`) was **5003**,
   confirmed against another already-working Python app at the site. Don't assume a
   port that worked on a different PLC (even a sibling one at the same plant)
   applies here — always get the exact port from a known-working reference for the
   *specific* PLC in question.
2. **Second symptom** (after the port/protocol was right): every single request —
   including the simplest possible one (a CPU-type read) — got back 0 bytes
   immediately, i.e. the PLC closed the connection on every request. Root cause:
   this FX5U's embedded Ethernet port **cannot handle many sequential individual
   requests fired back-to-back on one connection**, but answers one combined batch
   read fine. Fixed by adding `read_tags_batch()` to `MitsubishiClient`, which
   groups nearby tags into as few requests as possible (merges gaps ≤32 words, caps
   at 960 words/request — the same constants ASTIMO's reference app uses) instead
   of issuing one request per tag. **Any code path that reads multiple Mitsubishi
   tags must use `read_tags_batch()`, never loop `read_tag()` per tag** — both
   `plc_publisher.py` and `plc_test_logger.py` already do this; keep it that way.
3. Also removed an automatic `read_cputype()` call that used to fire right after
   `connect()` for diagnostics — turned out to be unreliable on this hardware and
   added risk for no real benefit. `connect()` now does only what the proven
   reference implementation does.
4. **Connection churn**: `plc_publisher.py` used to reconnect fresh every single
   poll tick (every 1.5s, later 0.5s). Given the above connection-sensitivity, this
   was changed to hold **one persistent connection across polls**, only reconnecting
   on a config change or a read failure (see `_get_client`/`_drop_held_client` in
   `plc_publisher.py`). Don't revert to connect-per-tick.
5. **Wrong data type**: temperature/PH station-parameter tags were initially
   configured as `float32`, producing tiny denormalized garbage values
   (`~1e-39`) — the classic signature of reading a plain scaled integer register as
   if it were an IEEE-754 float. The PLC actually stores these as `int16`
   scaled integers. Fixed in the saved config; **Actual PH displays as raw/100,
   everything else (including Temperature, per a later correction — the PLC already
   sends the final calculated value for Temperature) displays raw** — see
   `PARAM_SCALE` in `WagonScada3D.jsx`.

If a *new* PLC/station ever shows the "reads as 0" or "connection closes
immediately" symptom again, suspect the same two things first: a receive/batching
bug, or a wrong port — not a wrong protocol.

6. **One bad address block used to take down the ENTIRE poll tick, not just
   its own tags** — `read_tags_batch` merges nearby addresses into as few
   combined block reads as possible (see above), but a single block's
   `batchread_wordunits`/`batchread_bitunits` call throwing (e.g. a brand-new
   address the PLC program doesn't actually have wired up yet, or genuinely
   out of range) used to propagate all the way out of `read_tags_batch`,
   into `plc_publisher.py`'s outer `try/except`, which then skipped
   `store.set_many()` for the WHOLE tick AND dropped the held connection
   (forcing a reconnect next tick — risky on this exact FX5U, see point 4
   above on connection churn). **Reported symptom**: after adding the
   Temperature screen's Low/High Set Point addresses (new, never read
   before), Actual Temp (an existing, previously-working tag) kept showing
   its last known-good value — `tag_store` retains the previous tick's
   values, so an already-working tag silently looks fine even while the
   *entire* poll is actually failing tick after tick — while Low/High,
   having never once succeeded, showed nothing at all. This looked like
   "only the new tags are broken," but the real risk was every tag being
   re-read on a connection that kept getting torn down and rebuilt. Fixed by
   wrapping each block's own read in a `try/except` inside `flush()`
   (`mitsubishi_client.py`): a failing block now just logs
   `[PLC] block read failed for <head> (+<count> words) [<addresses>]: ...`
   and leaves its own addresses out of the returned dict — `plc_publisher.py`
   already treats a missing address as `None` (shows "—" on the frontend,
   same as no PLC connection at all), so every OTHER block still reads and
   publishes normally, and the connection is no longer dropped over one bad
   block. **If a tag ever again "shows its last value but never updates,
   while something else shows nothing at all," this isolation is why they
   can coexist — check the console for this exact `[PLC] block read failed`
   line first**, since it now names precisely which block/addresses are the
   actual problem (almost certainly a PLC-program-side address issue at that
   point, not an app bug) instead of the previous all-or-nothing failure
   hiding which address was actually bad.

## Feature notes

- **Wagon location**: driven entirely by a live tag (tank number). The *first*
  value ever seen for a wagon places it there instantly (no drive-there animation —
  `snapWagonToTank`); every value after that animates a move (`setWagonTarget`). A
  wagon with a live location tag never runs the autonomous demo trip-picker again.
  0/missing value resolves to that wagon's own track's lowest tank number. Move
  speed is a **fixed** multiplier (`TAG_MOVE_SPEED_MUL` in `useWagonSimulation.js`,
  currently 15.3125× base speed — tuned up repeatedly on request), deliberately
  *not* using each wagon's randomized demo-speed variance, so loaded and empty
  wagons always move at the same speed.
- **Wagon load flag**: SET on Up-Lift tag = 1, RESET on Down-Lift tag = 1 (not 0 —
  this was flipped once and corrected). A latch, not a live snapshot — holds its
  last state when neither bit fires. Drives `wagon.loadPercent` directly (100/0),
  which the existing 3D rendering (`Wagon3D`) already keys the carried-load visual
  off of.
- **Wagon mode**: Auto/Manual/Service tags, mutually exclusive on the PLC. Shown as
  a blinking LED on a gray panel on the wagon's top side (green/orange/blue) plus a
  `-A`/`-M`/`-S` label suffix. A legend bar (semi-transparent, bottom of the 2D/3D
  viewport) explains the colors.
- **Station parameters**: a *flexible* (zero-to-many per station) list, each entry
  `{label, address, type, unit}`. `label` is a closed dropdown (`PARAM_KINDS` in
  `tagConfig.js` — Actual Temperature, Actual Current, Calculated Current, Set
  Current, Actual PH; exported from there rather than kept private to
  `StationNamesConfigPage.jsx` so the Column Config/StationWise Info pages below
  can use the same list) — deliberately not free text, so other code can reliably
  group by kind. Published under a synthesized tag name `STATION_<id>_P<index>`
  (see `station_param_tag_name` in `plc_publisher.py` — frontend and backend must
  agree on this exact naming). Shown on that tank's hover tooltip with the live
  value. **Also surfaced as columns on the Column Config / StationWise Info pages**
  (on request — "same parameter apply on this screen also"): any kind already
  configured on at least one station gets its own column on both
  `StationColumnConfigPage.jsx` (`tagConfig.js`'s `getStationParamKinds` decides
  which — only kinds actually in use, never all of `PARAM_KINDS` unconditionally)
  and `StationInfoPage.jsx`, id'd by `paramKindColId(kind)` and folded into the
  same `orderStationColumns()` sequencing as the fixed/custom columns (its
  signature grew a third `paramColIds` argument for this). These columns are
  **not addable/removable from the Column Config page** — a kind only exists once
  it's added via "+ Add Parameter" on STATION INFO — NAME CONFIGURATION — but
  every station's address for that kind **is editable from both pages**, via the
  shared `tagConfig.js` helpers `findStationParamEntry`/`setStationParamAddress`,
  which edit the exact same `userCfg.stationParams` structure either page saves
  (if a station has more than one entry of the same kind — allowed — these
  helpers and the Column Config column only ever address the first; editing
  additional duplicates still needs the Name Configuration page). Live values on
  `StationInfoPage.jsx` come from a new `paramColValues` prop built in
  `WagonScada3D.jsx` (`stationParamColValues`), reusing the exact same tag name
  and `PARAM_SCALE` engineering-unit scaling as the hover tooltip's own
  `stationParamValues`, so a value shown in this column always matches the
  tooltip.
- **Load Number**: a *separate*, single, always-`int16` tag per station (not part
  of the flexible list above) — tag name `STATION_<id>_LOADNUM`. Has its own
  array-fill UI (type a start address, auto-fills every station sequentially).
- **Hover tooltip**: multi-line (station name + each parameter + load number),
  enlarged font/padding on request. The 3D tank walls were made more transparent
  (opacity 0.32 → 0.18) and the in-tank/carried load items scaled up (1.4×/1.5×)
  and given a continuous slow rotation (`RotatingGroup`, ~0.8 rad/s, in
  `WagonScada3D.jsx`) so a load reads clearly from a distance. `RotatingGroup`
  takes an `axis` prop (`'y'` default — spins the upright basket/rack like a
  turntable) — **the barrel specifically uses `axis='z'`** (on request, fixing
  a reported bug: spinning a barrel around Y made it orbit end-over-end since
  `Barrel3D`'s cylinder mesh is itself rotated so its length runs along local
  Z, the depth axis facing the camera; Z is therefore the barrel's own
  horizontal centerline — rotating around it spins the barrel on its own axis,
  front-loading-washing-machine style, instead of swinging it around like a
  propeller). All three shared `RotatingGroup` call sites (`Tank3D`,
  `TankGroup3D`, `Wagon3D`'s standard 2-arm spreader) pick the axis with
  `loadType === 'barrel' ? 'z' : 'y'`; the basket's own dedicated claw-gripper
  `RotatingGroup` in `Wagon3D` is unaffected (always basket, stays on the
  default Y axis). **Rack spins only one small hanger clip, not the whole
  frame** (on request — user didn't know/care which exact part, left the
  choice to this session; a real multi-row hanger frame wouldn't rotate as a
  whole): those same 3 shared call sites also pass `speed={loadType ===
  'rack' ? 0 : 0.8}`, so a rack's outer `RotatingGroup` wrapper is inert —
  the rail/posts/crossbars never move. `Rack3D` itself gives the **entire
  centre row** of hanger clips (`SPIN_CLIP_ROW`, row index 3 of 7 — grew
  from just one clip to the whole row on request, after a single clip still
  didn't read clearly) their own independent `RotatingGroup`s, at a faster
  `SPIN_CLIP_SPEED` (2.5 rad/s, vs. the barrel/basket's default 0.8 — also
  bumped up on the same request) in place of the plain `<group>` every
  other-row clip uses — a dynamic `ClipWrapper` variable (`RotatingGroup` or
  the string `'group'`) picks which one to render per clip in the same
  `.map()`. **The spin-row clips are also scaled up 2.2× and given a
  glowing cyan-emissive material** (`mClipSpin`, `#00C8FF` — matches the
  wagon label's "live" accent color) instead of the plain `clipCol` every
  other clip uses — on request, after a normal-sized clip spinning alone
  read as "not really doing anything" from a normal viewing distance; size
  + a glow make the motion unmistakable without reviving the whole-frame
  spin this was deliberately removed from. **Each spin-row piece also gets
  a crisp white `<Edges>` outline** (`@react-three/drei`'s `Edges`,
  imported alongside `OrbitControls`/`useTexture`/`Html` — on request, the
  glow alone still didn't stand out clearly) — a plain `<Edges color=
  "#FFFFFF" />` JSX element reused as a child across all 4 of the clip's
  meshes, same established pattern as reusing one `mClip`/`mTop`-style
  material element across several meshes. **Rack shows a
  side view, not front-on** (on request — `Rack3D`'s own geometry (rail,
  posts, rows, clips) is built flat in its local X-Y plane, which faces the
  camera head-on by default; its root `<group>` now carries `rotation={[0,
  Math.PI / 2, 0]}` so the whole frame — including the one spinning clip,
  which keeps spinning on its own local Y axis regardless — turns 90° to
  show its side instead). **Testing aid, dev-only**: a small "▶ SIMULATION" button
  in the 3D view's top-right corner (next to the fullscreen toggle,
  `WagonScada3D.jsx`'s `toggleSimTest`) forces the first station + first
  wagon of EVERY line/track (`simCfg.tracks` — not just the very first one
  overall, which would only ever touch Line 1; this was a bug in the first
  version, reported as "line 2 simulation not working") on/off via the exact
  same `setStationHasLoad`/`setWagonLoadFlag` setters the live PLC tag
  effects use, purely so a rotation fix can be eyeballed on every line
  without a live PLC connected. Gated on
  `!isFrozen` (same `devOnly` convention as the App Builder sidebar item —
  see `filterNav`), so it never renders in a generated exe. If a future
  rotation/visual tweak needs a quick way to force a visible load for
  testing, reuse this button rather than adding a parallel mechanism.
- **Sidebar nav**: two actual indent levels now (`item.depth`: 1 = child of the
  section heading, 2 = child of the nearest depth-1 item above it — the old
  `sub: true` boolean was dead code, replaced). Under "MIMIC SCREEN
  CONFIGURATION": **General Config** (depth 1) and **Mimic Config** (depth 1, nav
  id `config` — the old "System Config"/"Configuration", `ConfigPanel.jsx`,
  "PROTOVEC SCADA — SYSTEM CONFIGURATION") are siblings; **Mimic Station
  Config** (nav id `tags-config` — the old "Mimic Page Config",
  `TankTagsPage.jsx`, "MIMIC PAGE CONFIGURATION"), Tank Partitions, Cross Trolley,
  Wagon Location Tags, and Station Info are all depth 2, nested under Mimic
  Config. **StationWise Info Config** (nav id `station-cols` — `StationColumnConfigPage.jsx`,
  "STATION INFO — COLUMN CONFIGURATION") was deliberately pulled out of that group
  into its own separate top-level section ("STATION COLUMNS"), not nested under
  Mimic Config — kept it a standalone route on request. Sidebar *labels* have been
  renamed/reordered multiple times on request; the nav `id`s and each page's own
  on-screen title have not changed — use the `id` or the page's own title to
  identify a page in code, never the current sidebar label text.
- **App Builder page selection — "Settings (menu)" is forced on whenever any
  Settings sub-screen is selected** (`pageSelection.js`'s `isSettingsMenuForced`,
  used by `isPageEnabled`'s special case for `nav:settings`, and by
  `AppBuilderPage.jsx` to disable/label that one checkbox "(required)"):
  every Settings sub-screen (Temperature, Alarm Time, ...) is reachable
  *only* through the sidebar's "Settings (menu)" entry (`nav:settings`) —
  there's no other route in. Before this fix, `nav:settings` and each
  `settings:<id>` sub-page were independent checkboxes on the App Builder
  page, so selecting only a sub-screen (e.g. just "Temperature") and
  forgetting to also tick "Settings (menu)" separately built an exe where
  that sub-screen was fully configured and bundled but **completely
  unreachable** — no sidebar item led to it at all. **Reported**: exactly
  this — `savedPageSelection.json` had `"nav:settings": false,
  "settings:temperature": true`. `isPageEnabled(selection, 'nav:settings')`
  now returns `true` whenever any `settings:*` id in the selection isn't
  explicitly `false`, overriding a stored `false` for the parent — so the
  only way to hide the Settings menu entirely is to also turn off every
  sub-screen under it, never a one-step trap. This is computed at read time
  from the existing selection object, not stored — no migration needed for
  an already-saved `savedPageSelection.json` like the one that surfaced
  this. **Any future page that's reachable only through another page's own
  nav entry must follow this same forced-parent shape** — a leaf page should
  never be individually selectable into an unreachable state.
- **Column Config page** (`StationColumnConfigPage.jsx`, `StationInfoPage.jsx`):
  went through many rounds of simplification on request and is now a **read-only
  mirror of Mimic Page Config**: it shows a STATION NO column (the tank id itself
  — ids are contiguous from 1 across all lines, so this also reads as a plain
  serial number) plus the STATION NAME column, rows built directly from
  `tankTags` (one row per configured tank, in tank-id order, label =
  `tankTags[id].label` — the same common/canonical source `StationNamesConfigPage.
  jsx` uses), plus a third **LOAD NO TAG** column. This page is itself a
  *configuration* page, so — on correction, after an earlier version showed
  the live value here and was confusingly always empty in dev with no PLC
  connected — it shows the **configured PLC address/tag** itself
  (`stationLoadNumbers[id]`, the same address set on
  `StationNamesConfigPage.jsx`'s "LOAD NUMBER" column; "Not configured" when
  blank), not a live reading. The live *value* of that tag belongs on the
  "actual" page — `StationInfoPage.jsx` — which reads it from
  `loadNumberValues` (built in `WagonScada3D.jsx` from `grpcTags`, the live
  tag WebSocket) instead. Keep this split: config pages show what's
  configured, `StationInfoPage.jsx` shows what's live. `DEFAULT_STATION_COLS`
  is now
  just `[]` (originally seeded Wagon/Operation/Station No/Station Name/Load No/
  Duration/Client Name/Part Name/Temp PV/Temp SV/Current PV/Current SV/pH PV — all
  removed over several requests). The **STATION NO / STATION NAME / LOAD NO
  TAG** columns themselves still have **no add, delete, reorder, hide/show,
  reset, or edit** (all removed on request, including one round that was
  reverted — see git history on `StationColumnConfigPage.jsx` before
  re-adding any of them) — "✔ Save Column Config" just persists the current
  tankTags-derived snapshot into `stationColCfg`, unchanged. **On top of
  that fixed set, "+ Add Column" (re-added later) lets the user define any
  number of extra columns** — own name + a `TAG_DATA_TYPES` data type — each
  rendered as its own column with a per-station **editable** PLC-address
  input (empty by default) plus a small "start address" box in the column
  header: typing a start address and leaving it (`onBlur`) auto-fills every
  station's address for that column incrementally (same letters-prefix +
  zero-padded-number scheme as `StationNamesConfigPage.jsx`'s Load Number
  array fill), after which any individual row can still be hand-edited. A
  column can be removed with the × next to its name. **The data type is also
  editable after creation** (on request — it used to be a one-shot choice
  made only in the "+ Add Column" form, shown read-only afterward; the
  header now has a live `TAG_DATA_TYPES` `<select>` instead of a plain label)
  — takes effect on the next poll since `plc_publisher.py`'s
  `_station_extra_col_tags` reads `col.get("dataType")` fresh from
  `stationExtraCols` every tick, no backend change needed for this. Source of truth:
  `userCfg.stationExtraCols` (`[{id, name, dataType}, ...]`) +
  `userCfg.stationExtraValues` (`{stationId: {colId: address}}`), both saved
  together via `onSaveExtra` from the same Save button. The backend
  publishes each configured one under `STATION_<id>_X_<colId>`
  (`station_extra_col_tag_name` in `plc_publisher.py` — frontend and backend
  must agree on this exact naming, same convention as `station_param_tag_name`/
  `station_load_number_tag_name`), read with that column's own data type.
  `StationInfoPage.jsx` reflects these same columns with their live value
  from `extraLiveValues` (`{stationId: {colId: value}}`, built in
  `WagonScada3D.jsx` from `grpcTags` — "—" until a PLC is connected and that
  station has an address configured for that column). **`StationInfoPage.jsx`'s
  column set is now exactly the Column Config page's column set, nothing
  more** — on explicit request ("only shows column data whose configured in
  [Column Config]"), its old fixed 13-column list (Wagon, Operation, Station
  No, Station Name, Load No, Duration, Client Name, Part Name, Temp PV, Temp
  SV, Current PV, Current SV, pH PV) was cut down to just **Station No,
  Station Name, Load No** — the three the Column Config page always shows —
  plus any custom columns. Wagon/Operation (which wagon is at a station, its
  current operation) and the Temp/Current/pH `stationParamValues`-driven
  columns were deleted outright, not hidden — none of them are part of the
  Column Config page's column set, so per that instruction they don't belong
  here; `stationParamValues` is no longer a prop of this page at all (still
  used elsewhere, e.g. the hover tooltip — see `WagonScada3D.jsx`). **If a
  future request wants per-station operational/parameter data back on this
  page, the right fix is to make it configurable on the Column Config page
  first** (e.g. another custom column, or a new fixed one there), not to
  re-add it directly to `StationInfoPage.jsx` — that would reopen the exact
  mismatch this request closed. **Every column — the three fixed ones
  included — can also be moved left/right**, per explicit request that
  Column Config's column order "also reflect in station wise info screen".
  Each header on `StationColumnConfigPage.jsx` gets ◀/▶ buttons
  (`moveColumn`, swaps with the adjacent id in a local `order` array of
  column ids — nothing is pinned); the canonical ids both pages share are
  `'stNo'`/`'stName'`/`'loadNo'` for the fixed three (note: **not**
  `'loadNoTag'`, so the id matches `StationInfoPage.jsx`'s own id for that
  same conceptual column) plus each custom column's own id. Persisted as
  `userCfg.stationColOrder` (flat array of ids), saved in the same
  `onSaveExtra(cols, addrs, order)` call. Both pages resolve a saved order
  against whatever columns currently exist via the shared
  `orderStationColumns(order, extraCols)` helper in `tagConfig.js` (also
  exports `FIXED_STATION_COLS`) — it drops ids for columns since removed and
  appends any column not yet in the saved order (e.g. one added after the
  order was last saved) at the end, so the two pages can never disagree on
  sequence. `StationInfoPage.jsx` builds its `activeCols` by mapping that
  same ordered id list through a small `COL_LABELS` lookup (fixed ids) /
  `extraCols` (custom ids) — don't let this drift back into a separately
  maintained fixed `INFO_COLS` list, or the two pages' column order will
  silently diverge again. `colConfig` is still read here, but only to source the **Station
  No / Station Name cell values** (`colConfig[absIdx]?.stationNo` / `.label`,
  matched by row position against the Column Config page's saved snapshot —
  the "reflect this screen's data onto StationWise Info" wiring), falling
  back to computing them directly from `tankTags`/`stationNames` if
  `stationColCfg` hasn't been saved yet. **Load No** reflects the live
  `STATION_<id>_LOADNUM` tag via `loadNumberValues` (same value the Column
  Config page's own Load No Tag column's live reading would be) — "—" until
  a PLC is connected. All earlier mock/simulated logic (random-noise
  `currents`, hardcoded PH values, a fake `ALARMS` ticker, an always-"Auto"
  Plant Status badge, a fake `+14` on the alarm count) stays deleted, not
  replaced. **CommStatus** is still wired to the real `connected` prop
  (`useTagSocket`'s connection state, threaded down from `WagonScada3D.jsx`)
  — genuine live information, kept.
- **Part Number column** (the Column Config page's 4th fixed column, alongside
  Station No/Name/Load No Tag — `FIXED_STATION_COLS` in `tagConfig.js`): unlike
  every other column, its value isn't read from a plain per-station PLC address —
  it's derived from a **wagon event + a SQL Server lookup**. Each wagon logs its
  last Get/Put event on 6 PLC tags (`Get(1)/Put(2)`, `Station No`, `Year`/`Month`/
  `Date` of the event, `Load No` — all `int16` except `Load No`, `uint16`). When a
  wagon's `Get(1)/Put(2)` tag reads **2 (Put)**, `plc_publisher.py`'s
  `_resolve_wagon_part_numbers` (runs after every poll's batch read, since the 6
  source tags are folded into that same batch — see
  `_wagon_part_number_source_tags`) composes a load-number string
  `{2000+year}/{month:02d}/{date:02d}-{loadNo}` — e.g. year `26` → `2026` (**the
  PLC stores the year as 2 digits on purpose, this is not a bug** — confirmed
  against a live test-exe reading that matched the actual current date) — and
  looks it up via `db_client.query_part_name()`:
  `SELECT [PartName] FROM [dbo].[LoadPartDetails] WHERE LoadNumber = %s`
  (parameterized, against whatever `database` is set on the Database Connection
  Test page). The result is published under `STATION_<id>_PARTNUMBER` (`id` =
  that event's own `Station No` tag value, read dynamically — the backend doesn't
  need to know in advance which station a wagon will name) — the exact same
  per-station publish convention as Load Number, so
  `StationInfoPage.jsx`'s `partNumberValues` prop just scans `grpcTags` for
  `STATION_*_PARTNUMBER` keys. **Cleared on Get (1), shown only while Put (2)
  holds** (changed on request — this used to latch forever until the next
  different Put; the user wanted a station's box to go empty again once the
  wagon has picked the load back up, not keep showing stale data): when a
  wagon's `GETPUT` tag reads **1**, `_resolve_wagon_part_numbers` immediately
  publishes `""` for that event's `Station No` and drops that wagon's
  `_last_part_lookup` dedupe entry, so the *next* Put — even one whose
  composed load-number string happens to repeat an earlier one — is always
  treated as new and re-queried/re-published rather than silently skipped as
  "unchanged". (That stale dedupe entry, never cleared on Get before this
  change, was also the root cause of the app occasionally "missing" a Part
  Number that Movicon showed correctly — Movicon reads the raw tags live with
  no such caching.) The DB is otherwise only queried on a genuinely new
  composed string per wagon while GETPUT stays at 2 (`_last_part_lookup`
  cache), not every 0.5s poll tick. Because the 6
  source tags are **per-wagon**, not per-station, they can't be configured as a
  per-station address like every other column — they get their own panel on the
  Column Config page ("⚙ Configure Part Number Tags", one row per wagon, 6
  address inputs), saved via `onSavePartNumberTags` into
  `userCfg.wagonPartNumberTags` (`{wagonId: {getPut, stnNo, year, month, date,
  loadNo}}`) alongside everything else from that page's one Save button. The
  Column Config page's own Part Number *cell* just shows a static "Live — wagon
  Put event" label per row (there's nothing per-station to configure there).
  `backend-fastapi/db_client.py` uses `pymssql`, not `pyodbc` — picked
  specifically because a generated exe can't guarantee the Microsoft ODBC Driver
  for SQL Server is installed on whatever machine it runs on, while `pymssql`
  has no external dependency (same reasoning as every other "must survive into
  an exe" decision in this file). Connection info lives in `savedDbConfig.json`
  (own file, same `_register_config_route`/seed pattern as `savedPlcConfig.json`
  — **not** inside `userCfg`, since it's credentials, not app config), edited on
  the new **Database Connection Test** page (`DbConnectionTestPage.jsx`,
  `config/dbConfig.js`, `POST /api/db-test-connection`) — placed in the sidebar
  right under PLC Connection Test. If a new PLC/station ever needs Part-Number-
  style "derived from several tags + an external lookup" logic, follow this same
  shape: fold the source tags into the normal PLC batch read, resolve/publish in
  a dedicated function that runs after `store.set_many(batch)`, and give it its
  own per-entity (not per-station) config panel rather than forcing it into the
  generic "+Add Column" one-address-one-datatype shape.
- **Part Master page** (`PartMasterPage.jsx`, reached only via Next Load
  Entry's own "Part Master" button, no sidebar entry of its own — see
  `pageCatalog.js`'s comment on why it has no separate App Builder
  checkbox, it rides along with "Next Load Entry" being selected): full CRUD
  against `[dbo].[PartMaster]`, a different table from `LoadPartDetails`
  above but the exact same `savedDbConfig.json` connection — nothing new to
  configure. `db_client.py`'s `PART_MASTER_COLUMNS` is deliberately just the
  8 columns this page's fields show (`PartNumber`, `PartName`,
  `CustomerName`, `PartDescription`, `SurfaceAreaPerPart`, `WeightPerPart`,
  `AnodicCleaningCD`, `AlkalineZincCD`) — the real table has more
  (`TotalWeight`, `Quantity`, `TotalSurfaceArea`, `AnodicCleaningCurrent`,
  `AlkalineZincCurrent`, `LoadType`, `isSelectedForNextLoad`); an earlier
  pass queried and showed all of them, trimmed back on request to just
  what's needed — add a column here only alongside a real request for it,
  never speculatively.
  - **Select Part Number** (dropdown, exact match) and a separate **Search**
    box (`PartNumber LIKE '%text%'`, `db_client.py`'s `search_part_master`)
    are two different lookups on purpose: the dropdown is a fixed, already-
    known list; Search is for typing a partial number. One match loads
    directly; several matches narrow the dropdown to just those (pick one
    from it — no separate results-list UI was built for this); zero shows
    an error. **Refresh** re-pulls both the dropdown list AND, if a part is
    currently loaded, re-fetches its row too, so a record deleted elsewhere
    since the dropdown was last loaded is caught (the form clears with an
    error) instead of silently continuing to show stale data.
  - **Every field except Part Number itself is editable in place.**
    PartNumber is intentionally never editable in the main form — it's the
    lookup key for Update/Delete, and renaming it in place would silently
    orphan whatever else in the DB is keyed by the old value; a rename is
    really "delete old + insert new," not offered here since nothing asked
    for it (see `db_client.py`'s `_PART_MASTER_EDITABLE_COLUMNS`, which
    excludes it from every `UPDATE ... SET`). **Update** sends the edited
    fields via `PUT /api/part-master/<partNumber>` after a `window.confirm`
    (same confirm pattern `AppBuilderPage.jsx`'s Master Config Import
    already uses — no modal library for this) — `db_client.py` returns the
    affected row count so a part deleted elsewhere between load and Update
    surfaces as a 404, not a silent no-op.
  - **Add New opens a popup with its own blank form and its own Save
    button** (`AddNewModal` inside `PartMasterPage.jsx`, same fixed-overlay
    shape `StationParamsImportModal.jsx` already uses) — that Save does the
    `POST /api/part-master` insert. The *main* form has no Save button of
    its own for this reason: Add New's popup owns that role entirely, Update
    owns editing an already-loaded row, and the two are never the same
    button.
  - **Delete** removes the currently loaded row (`DELETE
    /api/part-master/<partNumber>`) after its own `window.confirm` warning.
  - **Toast notifications** (bottom-right, auto-dismiss) confirm Update/Add/
    Delete success or failure — a small self-built `Toast`/`useToast` inside
    `PartMasterPage.jsx`, since this app has no toast library and one wasn't
    worth adding just for this.
  - Route registration order in `main.py` matters here: the literal
    `/api/part-master/part-numbers` and `/api/part-master/search` routes
    are registered BEFORE the dynamic `/api/part-master/{part_number}`
    ones — FastAPI/Starlette matches in registration order, so a dynamic
    path registered first would swallow "part-numbers"/"search" as if they
    were literal `PartNumber` values. Any future literal path added under
    `/api/part-master/` must go above the dynamic ones for the same reason.
  - **Bulk Excel import** (`PartMasterImportModal.jsx`, opened from Part
    Master's own "Import Excel" button): column mapping is MANUAL (a
    `<select>` of the uploaded sheet's own headers per field), not
    auto-detected from fixed header names like
    `StationParamsImportModal.jsx` — on request, since Part Master's field
    set can grow (see below) and a fixed header-name list would need
    updating every time that happens, where a manual mapping UI driven by
    whatever fields currently exist just works as soon as a new one is
    added. Each mapped row is inserted independently via `POST
    /api/part-master/bulk` (`db_client.py`'s `insert_part_master_bulk`) —
    one bad row doesn't abort the rest of the file; the result step shows
    exactly which rows failed and why, in the same friendly, never-raw-SQL
    messages as everywhere else on this page.
  - **The field set and its database column mapping are fully
    user-configurable** — sidebar: CONFIGS > **Part Master Config**
    (`PartMasterConfigPage.jsx`, its own page, independently selectable in
    App Builder, nav id `nav:part-master-config` — unlike Part Master's own
    display page above, this one has a normal checkbox since it's a
    regular config screen, not reachable only through another page's
    button). On request: a client's real `[dbo].[PartMaster]` table may not
    use these exact column names, and the field set itself may need to
    grow/shrink per project, so neither is fixed in code any more.
    - Each configured field is `{id, label, dbColumn, type, unit, isKey}`.
      Exactly one field is the **key** (`isKey: true`, fixed as Part
      Number's own row on the Config page — not removable, its `id` always
      stays `"PartNumber"` internally, only its `label`/`dbColumn` are
      editable) — Select Part Number looks a row up by the key field's
      mapped column; every other field is then read from its own mapped
      column. Saved into `userCfg.partMasterFields`
      (`GET`/`POST /api/part-master-config`, `main.py`) — a new FIELD
      inside the already-exe-seeded `savedUserConfig.json`, so per the
      STANDING RULE above this needed **no** `exe_builder.py`/
      `MASTER_CONFIG_FILES` change (only a brand-new persisted FILE would).
      The POST handler validates `dbColumn` against
      `^[A-Za-z0-9_ ]+$` before saving — it's interpolated straight into a
      SQL identifier (`[col]`) by `db_client.py`, which can't parameterize
      a column name the way it parameterizes a value, so this closes off
      anything that could break out of the bracket-quoting. `main.py`'s
      `_part_master_fields()` reads this fresh from disk on every Part
      Master request (no caching), so a saved mapping change takes effect
      immediately, no backend restart needed. `db_client.py`'s
      `DEFAULT_PART_MASTER_FIELDS` (and its exact frontend mirror,
      `config/partMaster.js`'s own `DEFAULT_PART_MASTER_FIELDS`, used
      before the page's fetch resolves and by the Config page's own
      "Reset to Default" button) is only the fallback shown before anyone's
      ever saved a mapping — the "sample default" this feature originally
      shipped with; the two copies must stay in sync, same convention as
      every other frontend/backend naming pair in this app (e.g.
      `station_param_tag_name`).
    - **One wrong mapping must not take down the rest of the record** (on
      request: "if column name is wrong other should works code not
      stopped and that wrong column name show warning"). Every
      get/search/insert/update function in `db_client.py` runs its query,
      and if SQL Server reports `Invalid column name '<X>'`, drops just
      that configured column and retries without it — repeating until the
      query succeeds or every configured column has been tried — collecting
      `{"field": <id>, "column": <dbColumn>}` for each one dropped and
      returning that list as `warnings` alongside the result
      (`_select_with_fallback` for reads; the same drop-and-retry loop
      inlined in `insert_part_master`/`update_part_master` for writes).
      `PartMasterPage.jsx` shows these as a dismissable orange banner
      naming the exact field/column, with a "Fix mapping →" link straight
      to the Config page — every OTHER field still loads/saves normally.
      The ONE column this can never apply to is the **key column itself** —
      there's nothing left to fall back to if the column Select Part
      Number/Search itself depends on doesn't exist, so that failure
      propagates as a fatal, "mapping:<column>" error instead (same
      `required:<column>` sentinel-and-translate pattern the NOT-NULL
      friendly-error handling already used, just for "this column doesn't
      exist" instead of "this column can't be blank" — both get translated
      back to the field's own friendly label by `friendlyMessage`
      (`config/partMaster.js`) wherever the current field list has a match).
    - `/api/part-master-config` needed no new `vite.config.js` dev-proxy
      entry — it already starts with `/api/part-master`, which Vite's
      string-prefix proxy matching (`req.url.startsWith(key)`) already
      covers via the existing `'/api/part-master'` entry.
- **Trend** (`TrendPage.jsx` + `TrendConfigPage.jsx`, sidebar: CONFIGS >
  Trend / Trend Config): charts a plant's own historian tables (e.g.
  `[dbo].[TrendCurrentData]`, `[dbo].[TrendTempData]` — written continuously
  by something OUTSIDE this app, not by `plc_publisher.py`) over time.
  Reported to hold 100k+ rows per table, so this is a genuinely different
  data-access shape from everything else in this file so far (which all
  reads live PLC tags or a handful-of-rows `PartMaster` table) — every read
  here is deliberately bounded and capped, see below. This page started as
  a frontend-only mock (trending the live PLC station-parameter values
  already shown on the hover tooltip/StationWise Info) before this real
  historian-backed version replaced it outright — nothing of that mock
  survives (it had no backend of its own to keep).
  - **Table/column mapping is fully user-configurable, same reasoning as
    Part Master** (a different plant's historian DB uses different
    table/column names, and which trend "kinds" exist — Current,
    Temperature, PH, ... — isn't fixed either). Trend Config
    (`TrendConfigPage.jsx`) lists one row per trend kind: a **Deployed**
    checkbox (the ONLY thing that makes a kind show up as a tab on the
    Trend page — same "nothing selectable into existence outside its own
    config screen" rule used everywhere else in this app), **Database**
    (optional — blank uses whatever `savedDbConfig.json`'s own connection is
    already pointed at; set it only when a trend's table lives in a
    DIFFERENT database on the same SQL Server instance, producing a
    three-part `[database].[dbo].[table]` reference — the sample query this
    shipped against qualified `TrendCurrentData` this way), **Table**, and
    **Time Column** (the datetime column every parameter is charted against
    — defaults to `LocalCol`, the column both sample queries used), plus a
    nested, add/remove-able **parameters** list (`{id, label, dbColumn}`)
    per kind. Saved into `userCfg.trendConfig`
    (`GET`/`POST /api/trend-config`, `main.py`) — a new FIELD inside the
    already-exe-seeded `savedUserConfig.json`, so (per the STANDING RULE
    above) this needed **no** `exe_builder.py`/`MASTER_CONFIG_FILES` change
    to survive into a generated exe. `db_client.py`'s `DEFAULT_TREND_CONFIG`
    (and its frontend mirror, `config/trend.js`'s own copy, same
    before-first-save-and-Reset-to-Default role as
    `DEFAULT_PART_MASTER_FIELDS`) ships with the two real sample queries
    this feature was built from (Current, Temperature — both pre-enabled)
    plus an empty, disabled "PH" scaffold row (mentioned alongside the other
    two on request, no sample query given for it). Every table/column name
    saved here is validated against the same `^[A-Za-z0-9_ ]+$` identifier
    whitelist Part Master's mapping uses, for the same reason (interpolated
    straight into a SQL identifier, can't be parameterized like a value).
  - **Every query is always bounded by an explicit time-range `WHERE`
    clause and capped at `maxPoints` rows regardless of how much history
    the range spans** — this is the one thing to never regress, since
    these tables are reported to hold 100k+ rows and a client-selectable
    range can span days. `db_client.py`'s `query_trend_range` runs a cheap
    `COUNT(*)` over the same filtered window first: if the window already
    fits under `maxPoints` it does a plain ordered `SELECT`; otherwise it
    buckets the window into `maxPoints` groups with `NTILE(...) OVER (ORDER
    BY [time_col])` and returns each bucket's own `MIN(time)`/`AVG(value)`
    row instead — still one single indexed-range scan either way, never a
    full-table read. T-SQL's `%` modulo operator was deliberately NOT used
    for this bucketing (it collides with pymssql's own `%s` parameter-
    placeholder substitution inside the same SQL text) — `NTILE` needs no
    extra bind parameter, which is why it was picked over a modulo-based
    row-sampling approach. The Trend page's own "Interval" dropdown
    (`INTERVALS` in `TrendPage.jsx` — "every 1 sec"/"2 sec"/"5 sec"/.../"15
    min", the literal "data show gap" asked for) is a frontend-only
    translation on top of `maxPoints`, not a second backend knob:
    `maxPointsFor(durationMs, intervalMs) = ceil(durationMs / intervalMs)`,
    clamped to the same `[50, 5000]` range `main.py`'s `/range` endpoint
    already clamps `maxPoints` to. A bucket's width (duration ÷ maxPoints)
    IS the sampling interval, so this needed no backend change — just
    computing `maxPoints` from a human interval instead of exposing the
    raw point-count directly. When there's more raw data in the window than
    one point per interval can show, the backend still averages per bucket
    (the pre-existing NTILE path above) rather than literally only reading
    every Nth row — i.e. "every 5 sec" means "one point summarizing each
    5-second slice", not "skip rows until 5 seconds have passed". The Range
    dropdown and this one are independent — changing either recomputes
    `maxPoints` and refetches the current window.
  - **Same column-drop resilience as Part Master, with the TIME column
    playing the role Part Master's key column plays**: a configured
    parameter whose `dbColumn` doesn't exist is dropped and the query
    retried without it (collected into `warnings`, shown on the Trend page
    as an orange banner naming the exact column — fix on Trend Config) —
    one wrong parameter mapping doesn't take the whole chart down. The time
    column itself is never droppable (no x-axis left without it) or a bad
    **table** name — both propagate as a fatal error instead, translated by
    `main.py`'s `_trend_error_detail` the same never-leak-raw-SQL way
    `_part_master_error_detail` already does for Part Master (plus
    `Invalid object name` for a bad table, which Part Master never hits
    since its own table is fixed in code).
  - **Live data is incremental polling, not a second WebSocket channel** —
    on request ("use websocket or better option"): the historian tables are
    written by something OUTSIDE this backend, so there's nothing for this
    app to "push" on its own — it would have to poll the DB regardless of
    transport, same as the PLC's own publish loop polls hardware. Polling
    directly (`GET /api/trend/{id}/latest?since=<last known time>`, every
    `LIVE_POLL_MS` = 3s, `TrendPage.jsx`) is simpler and just as real-time in
    practice, without standing up a second always-on connection per open
    tab. Each poll only asks for rows strictly newer than the last point
    already held (`db_client.py`'s `query_trend_latest`) — never a re-read
    of the whole table — and a transient poll failure is swallowed rather
    than surfacing an error banner on every tick; the chart just keeps
    showing its last good data until the next poll succeeds.
    **The default/"jump to live" read is `GET /api/trend/{id}/tail?limit=N`
    (`db_client.py`'s `query_trend_tail` — `SELECT TOP (N) ... ORDER BY
    [time_col] DESC`, reversed back to chronological order), not a
    bounds-then-range round trip.** There used to be a separate
    `/api/trend/{id}/bounds` endpoint (`SELECT MAX(time_col)`, later
    `TOP(1) ... ORDER BY DESC`) that found "latest" with one query, then a
    second `/range` call fetched the `[latest-duration, latest]` window
    around it — removed after repeatedly, reportedly still showing a stale
    default window even once the bounds query itself was verified correct
    on its own: splitting "what's latest" and "fetch the window around it"
    into two separate requests left room for the two to disagree (a window
    computed from a timestamp that was already a moment stale by the time
    the second request landed, among other things). A single
    ORDER-BY-DESC tail read can't drift from itself — whatever it returns
    IS "the most recent N rows", and its own last point's timestamp becomes
    `windowEnd`/`latestRef` directly, never a separately-computed one. `N`
    is still `maxPointsFor(durationMs, intervalMs)` (Range × Interval), but
    **this means the Range dropdown is no longer a literal time-window
    guarantee for the default/live view** — it's "how many of the most
    recent rows to ask for", which only spans the full selected duration
    if the table's real logging rate is at least as fast as the selected
    Interval (reasonable: Interval is itself meant to roughly describe the
    data's own cadence). `/range` (still `query_trend_range`'s
    COUNT-then-NTILE-bucket shape) is unchanged and still the ONLY path
    used once paused/panned to an explicit past window (`shiftBy`,
    `zoomToSpan`) — that case genuinely needs an exact `[start, end]`, which
    a tail read can't express. **The default window is deliberately 5 min,
    not a full hour** (`durationMs`'s initial state in `TrendPage.jsx`,
    `DURATIONS[0]`) — on request, so the default view is cheap and
    obviously "just the last few minutes", with Zoom or the back arrow
    responsible for pulling in more history one bounded fetch at a time as
    the user actually asks for it, never a wide window fetched eagerly on
    first load just because the Range dropdown offers up to 7 days.
    **If a freshly-rebuilt exe still shows what looks like a stale default
    window after all this**, two things to check before suspecting this
    code again: (1) Gotcha #10 — a generated exe only copies its seeded
    config into the writable `config/` folder once, the very first time
    it's read there, so re-testing a new build in the SAME output folder
    never reaches a copy that already has `config/savedUserConfig.json` on
    disk from an earlier run; delete that folder's `config/` subfolder, or
    run the new exe in a fresh one. (2) **This feature reads the historian
    SQL table, which is written by something OUTSIDE this app** (see this
    whole section's opening paragraph) — if whatever writes that table logs
    with its own delay/batching, the table's own true latest row can
    legitimately be older than a live PLC-tag view (e.g. Movicon reading
    tags directly) shows "right now", with nothing wrong in this app's
    query at all. The fastest way to tell the two apart without going
    through this app or Movicon: run `SELECT TOP (1) [time_col] FROM
    [dbo].[<table>] ORDER BY [time_col] DESC` directly against the
    configured database and compare that timestamp to the real wall clock
    — if IT is already old, the lag is upstream of this app entirely.
  - **CRITICAL — never build a start/end bound sent back to a `/range` (or
    any windowed) query with `.toISOString()`.** The historian's time
    column (`LocalCol`, `TrendTempData`/`TrendCurrentData`'s own sample
    data confirms this) stores a NAIVE wall-clock value with no timezone at
    all — the SAME table's own `TimeCol` next to it is UTC, and the two
    differ by exactly the local UTC offset (IST, +5:30, confirmed from a
    real row: `TimeCol 06:32:30` vs `LocalCol 12:02:30`). A point's `t`
    arriving FROM the backend is correctly read with plain `new Date(t)` —
    a date-time string with no 'Z'/offset is parsed as the browser's own
    LOCAL time per spec, which is exactly right here since the historian's
    "local" column and the browser's OS timezone are expected to agree
    (both IST on a plant PC). But `Date.prototype.toISOString()` always
    re-encodes to UTC with a trailing 'Z' — and SQL Server's implicit
    string→`datetime2` conversion (datetime2 has no timezone concept to
    convert INTO) just drops that 'Z' and takes the digits literally, no
    offset re-applied. **Reported symptom**: the back arrow (and, before
    that, any zoom/pan to a past window) jumped by exactly the local UTC
    offset — a real "now, around noon" moment got serialized to its
    UTC-equivalent string (`...T06:32...Z`), the 'Z' got silently dropped
    SQL-Server-side, and the query ended up comparing against LocalCol
    values of literally "06:32" — a real, different, earlier point same
    day, not the one actually asked for. (This is also exactly why the
    default/live `/tail` read was never affected: it does no date
    arithmetic or string-building at all, just `ORDER BY ... DESC`.) Fixed
    with `toLocalSqlIso(ms)` in `TrendPage.jsx` — formats an epoch using
    the browser's own LOCAL getters (`getFullYear`/`getHours`/...), no 'Z',
    exactly reversing how a point's `t` was parsed in, so what goes back to
    SQL Server is numerically identical to what came out of it. **Every
    future date sent FROM this page back TO a `/range`-style endpoint must
    go through `toLocalSqlIso`, never `.toISOString()`** — this bug class
    will silently reappear (shifted by whatever the deployment's local UTC
    offset happens to be) the moment a plain `Date` method creeps back in.
  - **Previous/Next/Jump-to-live controls shift a fixed-duration window, not
    a raw pixel drag** — same reasoning as every other "keep it simple,
    build what's askable inline" UI choice in this app: `«`/`‹` step back a
    full/half window and pause Live, `›` steps forward half a window (only
    when paused), `»` jumps straight back to the historian's latest row and
    re-enables Live. The center button is the Live/Pause toggle itself
    (▶/❚❚), reusing the exact same 5-button layout the earlier frontend-only
    mock already had, just made fully functional instead of inert
    placeholders.
  - **Zoom (stretch/shrink the visible timeline, on request after the axis
    only ever showed 3 fixed start/mid/end labels regardless of window
    size)**: `durationMs` is no longer only ever one of the Range dropdown's
    fixed presets — the `+`/`−` zoom buttons and the mouse wheel (scrolled
    directly over the chart) both multiply/divide it by a factor
    (`zoomByFactor`/the wheel handler's own `factor`, `TrendPage.jsx`),
    clamped to `[MIN_DURATION_MS, MAX_DURATION_MS]` = `[10 sec, 30 days]`.
    Both zoom around a **pivot time that stays visually stationary** —
    window center for the buttons, the exact time under the cursor for the
    wheel (`zoomToSpan`) — not just a resize anchored at the right edge like
    `shiftBy` does. The wheel listener is added as a plain native
    `addEventListener('wheel', ..., { passive: false })` rather than a React
    `onWheel` prop, because React attaches wheel/touch listeners passively
    by default — `e.preventDefault()` inside a passive listener is silently
    ignored (the browser logs a warning and scrolls the page instead of
    zooming the chart). Its closure is kept fresh via `onWheelRef` (updated
    every render, read by a mount-only `addEventListener`) instead of
    resubscribing the native listener on every state change. **The x-axis
    itself is mapped by real time, not point index** — `xOfTime(t)` against
    `windowStartMs`/`durationMs`, with `xOf(i)` now just
    `xOfTime(pointMs(points[i]))` — replacing the old assumption that every
    point was an equal time-step apart (true-ish for an NTILE-bucketed
    window, false the moment the window is zoomed to where raw, unevenly-
    timed rows show through). This is also why the axis now draws several
    **"nice" time ticks** (`niceTickStep`) instead of the old fixed 3
    labels: zooming in reveals progressively finer exact-time marks, which
    was the actual ask ("want to see exact time interval on axis").
    **`niceTickStep` is driven by the selected Interval (`intervalMs`), not
    just the window span** — reported: with a 5 sec interval, the axis
    showed 1-second-apart labels (11:05/11:06/11:07/...) instead of
    5-second-apart ones landing on the actual sampled grid
    (11:00/11:05/11:10/...), because the step was picked purely from "how
    many nice-round-number ticks fit the span", with no floor tied to the
    data's own resolution. Fixed by trying round MULTIPLES of `intervalMs`
    first (the standard "1, 2, 5 × 10ⁿ" nice-number progression, scaled by
    the interval) before falling through to the plain clock-based
    `TIME_TICK_STEPS` (1 min/1 hr/1 day/...) — which only kicks in once
    zoomed out far enough that even a 1000× interval multiple would be too
    dense, at which point exact interval-alignment matters less than
    familiar clock boundaries. The hover crosshair
    (`onMove`) switched from an index-proportion guess to a binary search
    for the nearest point by real timestamp, for the same reason. The Range
    dropdown's `value={durationMs}` can show blank after a zoom moves it off
    an exact preset — a known, accepted trade-off, not a bug; picking a
    preset again or hitting Zoom still works correctly either way.
    **Reported bug, now fixed**: zooming OUT while near the live edge showed
    "future dates" on the axis — `zoomByFactor` expands symmetrically around
    the window's CENTER, so widening the duration pushed the right edge
    past the historian's own latest row into a span no data will ever
    occupy; the axis still dutifully drew exact tick labels for that empty
    future span, which is what looked like wrong/future dates. Fixed with
    `latestRef` (a ref, not state — updated by `loadTail` (so the tab-switch
    load, `jumpToLive`, and a live Range/Interval change all set it) and
    every live-poll tick, i.e. every place that actually confirms the
    historian's real latest row) and `capEnd(ms)` = `Math.min(ms,
    latestRef.current)`, applied to every zoom/pan-computed end time
    (`zoomToSpan`, `shiftBy`'s forward step) — the window now **slides
    backward to stay within real data** instead of truncating or
    overshooting, so "zoom out" always reveals strictly more HISTORY, never
    empty future. **Also fixed in the same pass**: a mouse wheel fires many
    events per scroll gesture; the original code fired one `/range` fetch
    per tick. `pendingZoomRef` now accumulates the in-progress zoom target
    across rapid ticks (each tick zooms further from where the PREVIOUS
    tick was heading, not from the last value actually committed to state,
    so a fast scroll still compounds correctly) while `zoomDebounceRef`
    delays the real commit (state + the one `loadWindow` fetch) until 150ms
    after scrolling settles — one network call per scroll GESTURE, not per
    tick. Both refs are cleared on tab switch (`activeTrend?.id` effect) so
    a zoom still debouncing for the trend being switched away from can't
    fire 150ms later against the new tab's stale closure.
  - **Parameter show/hide (the legend's checkboxes) never triggers a
    refetch** — every parameter configured for the active trend is always
    fetched together per window (the backend already caps total points at
    `maxPoints` regardless of how many columns are requested, so fetching
    all of them costs the same as fetching one), and hide/show is purely a
    client-side filter over data already in memory. This keeps toggling a
    series instant, at the cost of always transferring every configured
    column even when most are hidden — acceptable since a trend kind's own
    parameter count is small (a few dozen at most) compared to the row
    count this feature is actually optimised against.
  - **Download = the browser's own print-to-PDF, not a generated file** —
    same no-new-dependency convention as everywhere else lacking a
    dedicated library (this app has no PDF-generation library, and
    `window.print()` already existed on the earlier mock's Print button);
    the button's title text says so explicitly rather than implying a
    literal file download. **Fullscreen** is new on this page — the
    Fullscreen API (`element.requestFullscreen()`) on the page's own root
    container, listening for `fullscreenchange` to flip the button's label;
    nothing else in this app uses it yet, so if a future page wants the
    same treatment, copy this pattern rather than reaching for a library.
  - Hover crosshair + tooltip (nearest sample to the cursor, one line per
    visible series) is plain inline SVG like the rest of the chart — no new
    dependency — computed from the SVG element's own
    `getBoundingClientRect()` against its `viewBox` coordinate space so it
    stays correct regardless of how the page scales the chart responsively.
- **Data Logger** (`datalogger.py` + `DataLoggerConfigPage.jsx`, sidebar:
  CONFIGS > Data Logger Config): detects each wagon's GET/PUT event (pick
  up / drop off a load) and writes LoadData/LoadDipTime/LoadPartDetails
  records to SQL Server, following `GET_PUT_DATALOGGING.md`'s full
  specification (a reference implementation for a different, Omron-based
  plant — adapted here, not copied verbatim; see that file for the
  complete original spec).
  - **Config** (`DataLoggerConfigPage.jsx`, `config/dataLogger.js`): the 3
    target tables (LoadData/LoadPartDetails/LoadDipTime — no "LoadData1",
    this plant only has one LoadData table, removed on request from an
    earlier draft that followed the reference spec's own optional extra
    row) with user-editable Database/Table Name (same optional-Database-
    means-cross-DB convention as Trend Config), a small ⓘ modal per row to
    park a reference `CREATE TABLE` statement (pure documentation — this
    app never runs DDL), and page-level **Load Station #** / **Unload
    Station #** numbers that tell "a new load starts" and "a load
    finishes" apart from a plain process-station dip. Saved into
    `userCfg.dataLoggerConfig` = `{tables, loadStation, unloadStation}` — a
    FIELD inside the already-exe-seeded `savedUserConfig.json`, so (per the
    STANDING RULE above) no `exe_builder.py`/`MASTER_CONFIG_FILES` change
    was needed. **On request, this reads whichever table names are
    configured here, full stop** — it does NOT assume "live" vs. "a safe
    parallel test copy"; that choice is entirely up to what's typed into
    Table Name, same as every other DB-backed feature in this app.
  - **Wagon GET/PUT tag addresses come from TWO sources, deliberately kept
    separate** (on request): first, the spec's own database-driven tag
    table (§3, `dbo.PY_Wagon_TagStore` — "WagonTagStore" on Data Logger
    Config, `datalogger._load_wagon_tag_definitions`/`_read_wagon_tag_store`),
    read only when a table name is actually set there — reloaded at most
    every `TAGS_RELOAD_MIN` (5) minutes, not every poll tick, with a local
    JSON cache (`wagon_tags_cache.json`, next to the exe) as a fallback if
    a live read fails, same role as the spec's own cache file. Field
    recognition mirrors spec §2.2's alias rules exactly
    (`_match_field`/`_norm_tagname` — strip the row's own `W<wagonId>_`
    prefix, normalize case/space/underscore, match against the same 6
    field names everywhere else in this app already uses) — verified
    against the spec's own example rows (`TagGroup='Wagon 1'`,
    `TagName='W1_Stn_No'`, ...) and a mocked multi-row/IsActive=0 read, both
    passing, during development. **Second source, the fallback whenever
    WagonTagStore's table name is blank (the default)**: the existing
    Station Info Column Config "Configure Part Number Tags" panel
    (`wagonPartNumberTags` — Get/Put flag, station, year/month/date, load
    number; see `plc_publisher.py`'s `_PART_NUMBER_FIELDS`/
    `_wagon_part_number_source_tags`, directly reused via `import
    plc_publisher` rather than re-implemented) — "the common one". Both
    resolve to the identical `{wagon_id: {field: value}}` shape before
    `_poll_once`'s event-detection logic ever sees them, so which source is
    active is invisible past that point. **Deliberately not merged into one
    config yet** — the plan is to prove the table-driven path works, then
    consolidate onto whichever one the plant actually keeps using.
    **No PLC tags exist anywhere in this app for an event's Hour/Minute/
    Second** (only Year/Month/Date, from either source above) — event
    timestamps use the logger process's own PC clock (date *and* time),
    matching the spec's own documented fallback ("invalid → PC time, noted
    in the log"). If real Hour/Minute/Second tags ever turn up, wire them
    into `_process_event`'s `event_time` instead.
  - **Must survive the main app's console/website being fully closed — so
    it's a genuinely separate OS process, not an asyncio task inside the
    main app.** The main app is one PyInstaller process (frontend+backend+
    PLC-poll, all asyncio tasks per the architecture diagram above) —
    closing it kills every task inside it, so a logger living in-process
    could never outlive it. `main.py`'s `if __name__ == "__main__"` block
    now checks `sys.argv` for `--datalogger-worker` FIRST, before importing
    uvicorn/FastAPI at all: that mode runs only `datalogger.run_forever()`
    and nothing else — no web server, no PLC-tag WebSocket, just the
    logger. This worker gets its OWN PLC connection (a separate process
    can't share the main app's in-memory `TagStore` or its held
    connection) via `datalogger._get_client`, reusing `plc_publisher`'s own
    brand-dispatch (`_plc_client`) and batched-read (`read_tags_batch`)
    helpers rather than reinventing them — kept deliberately light (just
    the 6 small per-wagon tags every 0.5s tick) specifically because the
    real target PLC (Mitsubishi FX5U) has documented connection
    sensitivity (see "The Mitsubishi PLC saga" above); a second,
    independent connection from this worker is a real thing to watch for
    during on-site testing, mitigated but not eliminated by reusing the
    exact proven read pattern. **Station process values (Actual
    Temperature/Current/PH, ...) are read ON DEMAND, only at the moment of
    a dip event** (`_station_param_values`, spec §2.3's "read only AT the
    event") — never continuously — by reusing the Station Info page's own
    already-configured `stationParams` entries (no new config UI for this
    mapping), so this worker never doubles the main app's own continuous
    per-station PLC load.
  - **Gated by its own App Builder checkbox — "Data Logger Config"
    (`nav:datalogger-config`) reused as the gate, not just that config
    page's sidebar visibility.** On request: unlike every other background
    bit in this app (PLC polling, the tag WebSocket, ...), this one has a
    real side effect — writing to the plant's own database — so it's
    something a build deliberately opts into, not always-on.
    `main.py`'s `_datalogger_enabled()` mirrors `pageSelection.js`'s own
    `isPageEnabled` semantics exactly (missing from the saved selection =
    enabled, only an explicit `false` disables it — same default as
    everywhere else, so a build saved before this flag existed still
    starts it). Checked at startup only — `restart_worker()` when enabled,
    **`datalogger.stop_worker()` when not** (kills a worker an EARLIER
    build may have started and left running, so turning this off and
    rebuilding actually stops logging, not just hides the config screen).
    The `--datalogger-worker` entrypoint itself also re-checks this flag
    and exits immediately if disabled, closing the one loophole
    restart/stop can't: something invoking that flag directly regardless
    of what's selected. **Verified** (same isolated-scratch-config method
    as the process-model test above, so nothing real was touched): all
    three selection states — explicit `false`, explicit `true`, and the
    key missing entirely — resolve to disabled/enabled/enabled exactly as
    intended.
  - **Singleton restart on every start** (`datalogger.restart_worker()`,
    called from `main.py` right before `uvicorn.run`, every normal start —
    manual double-click today, any future auto-start the same way): reads
    a PID file (`datalogger_worker.pid`, next to the exe when frozen),
    kills that PID if it's still alive (`taskkill /PID <pid> /T /F`,
    Windows-only — this app's only deployment target), then spawns a fresh
    worker fully detached (`CREATE_NO_WINDOW | DETACHED_PROCESS |
    CREATE_NEW_PROCESS_GROUP`) so closing the main app's console afterward
    does not touch it, and writes the new PID. **Every step here is
    best-effort with a short timeout and swallows its own exceptions** —
    this must never delay or break the main app's own startup. **Verified
    live** (isolated scratch `SCADA_CONFIG_DIR`, no PLC/DB configured, so
    nothing real was touched): starting it twice in a row correctly killed
    the first worker and left exactly one running, both confirmed via
    `Get-Process`. **Gotcha hit and fixed while building this**: the
    spawned command must point at `main.py` (whose own `__main__` block
    dispatches `--datalogger-worker`), never at `datalogger.py`'s own
    `__file__` — that module has no such dispatch guard, so running it
    directly as a script just imports it and exits immediately without
    ever calling `run_forever()`, which looked exactly like "the worker
    silently died instantly" until caught.
  - **No data loss, no lag**: every detected event (after a 2-consecutive-
    tick stable-read debounce, same intent as the spec's signature-
    stability rule) is written to today's CSV immediately
    (`datalog/datalog_YYYY-MM-DD.csv`, stdlib `csv` — this covers "and
    excel": a CSV opens directly in Excel, no new dependency) and then
    queued; a separate daemon thread (`_db_writer_loop`) drains that queue
    and writes to SQL, so a slow/unreachable database can never block PLC
    reading. A transient DB error (connection dropped, deadlock, timeout —
    `_TRANSIENT_MARKERS`) retries the SAME event in place every
    `DB_RETRY_SEC` up to `DB_EVENT_RETRIES` (~10 min) before giving up and
    logging it as failed — never silently dropped, never blocks the next
    event from being detected (only the writer thread stalls, not PLC
    reading). Daily rotating text log (`logs/log_YYYY-MM-DD.txt`,
    `LOG_RETENTION_DAYS`-purged) mirrors every console line.
  - **Generic, column-drop-resilient DB writes** (`db_client.write_log_row`/
    `log_row_exists`, new): writes spec-literal column names (`LoadNumber`,
    `LoadInTime`, `Temperature1`, `PHValue`, ...) without needing to know
    this plant's exact real schema up front — reuses the SAME
    column-drop-and-retry shape already proven in `query_trend_range`/Part
    Master's own insert/update (`_invalid_columns`), generalized into one
    shared helper, rather than introducing a new "read `sys.columns` up
    front" approach that would have been inconsistent with the rest of
    this file. A bad column in `values` is dropped + warned; a bad column
    in an UPDATE's own `key` (WHERE clause) is fatal, same reasoning as
    Part Master's own key column. `None` values are never written. Event
    classification (spec §7) — new load at Load Station, dip out/in at any
    other station, load finished at Unload Station, Load No 0 skipped —
    lives in `datalogger._process_event`.
  - **Real schemas for all 4 tables (WagonTagStore, LoadData,
    LoadPartDetails, LoadDipTime) confirmed against the real reference
    database, no longer guesswork** — each Data Logger Config row's ⓘ
    modal now holds that table's exact `CREATE TABLE` script verbatim
    (not hand-written), and `_process_event`'s own writes were checked
    column-for-column against them, catching two real things:
    1. **`Shift` is `NVARCHAR(255)` in both LoadData and LoadPartDetails,
       not numeric** — `_process_event` now passes `str(_shift_for(...))`,
       not the raw int it used to.
    2. **`LoadPartDetails` is now actually written to** (it never was
       before this check) — spec §7.1 step 4's "same row as LoadData,
       minus LoadInTime/LoadOutTime, plus `DateTimeCol`=t" is confirmed to
       match this table's real columns exactly, so a basic row
       (`LoadNumber`/`DateTimeCol`/`Shift`/`Operator`/`Status`) is now
       inserted here alongside every new-load LoadData insert — optional,
       same "blank table name = skip" rule as everywhere else. This also
       means the EXISTING Part Number lookup (`query_part_name`, which
       reads FROM this same table) now has real rows to find once this
       runs, instead of relying on something else populating it.
    `SetCurrentAnodic`/`SetCurrentZinc` (confirmed real columns on
    LoadData, spec's own default-to-0 on a new load) are now written as
    `0` too, instead of being left unset. **LoadDipTime's own writes
    needed no changes at all** — `_KIND_TO_COLUMN`'s target names
    (`Temperature1`/`ActualCurrent`/`AvgCurrent`/`SetCurrent`/`PHValue`)
    and the dip-in/dip-out column names (`LoadNo`/`StationNo`/
    `DipInTime`/`DipOutTime`/`Status`/`isStationDipTimeExceed`) already
    matched the real schema exactly, confirmed by this same check.
  - **Still explicitly deferred, not built**: Next Load fields beyond the
    basic row above (PartNumber/CustomerName/AreaperPart/... — all real
    columns on LoadData/LoadPartDetails, confirmed, just not populated) —
    no PLC tag config exists anywhere in this app for these yet; add them
    the same way Part Number's own 6 tags were added, once real addresses
    are known. The dip-in duplicate check is simplified to `(LoadNo,
    StationNo)` rather than the spec's own 06:00–06:00 production-day
    window — revisit if a load ever genuinely needs to dip at the same
    station twice. **Real end-to-end event logic (an actual wagon GET/PUT
    against the real PLC) still hasn't been verified on-site** — only the
    schema/column-name level has been checked, not the live behavior; only
    the user can confirm that by watching the logs/CSV against actual
    wagon moves, I don't have PLC/DB access to do that myself.
  - **Station-level dip values and event timing are now fully dynamic,
    driven by the real Wagon Tag Store export the user provided** (a real
    `PY_Wagon_TagStore` seed script, not the earlier reference-plant
    sample) — nothing about which stations exist, how many share one tag,
    or which fields are available is hardcoded anywhere in `datalogger.py`:
    - `_read_tag_store` now also reads the table's **"Station"** rows
      (previously ignored) — `DbColumn` is used verbatim as the target
      write column (no kind→column translation needed, unlike the
      `stationParams` fallback), and `StationNos` is parsed dynamically by
      `_parse_station_nos` — a single number, a comma list, or an `A-B`
      range (or any mix, e.g. `'11-14,18'`), confirmed against the real
      rows (one tag shared across stations 11–14 correctly expands to all
      four). `_station_tag_store_values` is the preferred path in
      `_process_event`'s dip-out branch; the old `stationParams`-based
      `_station_param_values` is now only the fallback for a station the
      tag store doesn't cover.
    - **Hour/Minute/Second tags exist in the real table** (previously
      believed absent app-wide) — added to `OPTIONAL_FIELDS` (required
      fields stay the original 6, so the common-config fallback — which
      never has these 3 — still works unchanged). When present, the
      event's timestamp is built from the PLC's own exact
      year/month/day/hour/minute/second instead of the worker's PC clock;
      an invalid PLC value (caught via `ValueError`) still falls back to
      PC time, matching the spec's own documented behavior. The per-wagon
      stable-read **signature** now includes hour/minute/second too (spec
      §5's own fuller signature) so two genuinely different same-day
      events aren't mistaken for one already-processed event.
    - **`LoadType`** (also a real per-wagon tag, `W1_Load_Type` etc.) is
      now read and written into `LoadData.LoadType` (confirmed real
      column) on a new load, instead of being left blank.
  - **Reported and fixed**: the user's own real tag-store script states
    "unloading station = 43" — but `dataLoggerConfig.unloadStation` was
    saved as `66` (the OLD reference-spec default, never corrected when
    the real value was configured). A PUT at station 43 would have been
    silently misclassified as a plain dip-in instead of "load finished",
    and `LoadData.Status` would never have closed out. Fixed by updating
    the saved value directly to `43`.
  - **Confirmed by the user**: that same real script's own comment flagged
    wagon tags as "PLC 1" and station/temperature/current tags as "PLC 2",
    asking the implementer to confirm both are reachable from one
    connection — **confirmed: it's one physical PLC, both tag sets are
    readable from it.** `datalogger.py`'s existing single-connection design
    (one `_get_client`, reused for the wagon-tag reads and every on-demand
    station read) already matched this, so no code change was needed —
    this was purely a design assumption to verify, not a gap to fix.
  - **`LoadPartDetails`'s real schema is NOT the RahulTechBarrelLine
    reference one — it's structured entirely differently, confirmed from
    the user's own real `CREATE TABLE` script for `SVI_STDB`.** No
    `Shift`/`Operator`/`Status` columns exist on it at all; instead it's
    built around the exact same 8 fields Part Master already shows
    (`PartNumber`/`PartName`/`CustomerName`/`PartDescription`/
    `SurfaceAreaPerPart`/`WeightPerPart`/`AnodicCleaningCD`+`Current`/
    `AlkalineZincCD`+`Current`), plus `TotalWeight`/`Quantity`/
    `TotalSurfaceArea`/`LoadType`(`int`, not `nvarchar` like LoadData's own
    `LoadType`)/`LoadNumber`/`DateTimeCol`. `_process_event`'s write here
    was trimmed to exactly `LoadNumber`/`DateTimeCol`/`LoadType` (the
    `Shift`/`Operator`/`Status` columns it used to send would've just been
    silently dropped + warned every time via `write_log_row`'s resilience —
    harmless, but noisy, for columns that will never exist on this table).
    The richer Part-Master-style fields are the "Next Load" data the spec
    itself calls optional — still explicitly deferred, no PLC tag/selection
    mechanism wired up for them yet. Both `config/dataLogger.js`'s and
    `db_client.py`'s reference `createTableSql` for this table were
    replaced with the real script (constraint renamed
    `PK_py_LoadPartDetails`, not the original `PK_LoadPartDetails` — that
    name collided with the real LIVE table's own PK the first time the user
    ran it, since SQL Server constraint names must be unique per-database,
    not just per-table; a `DROP TABLE IF EXISTS` guard was added too).
  - **`LoadDipTime`'s real schema also differs from the RahulTechBarrelLine
    reference, in a way that would have been a genuine blocking bug: its
    own load-identifying column is `LoadNumber`, not `LoadNo`.** Since
    `LoadNo` was used as the dip-out UPDATE's own WHERE key
    (`write_log_row` treats a bad KEY column as FATAL, by design — no
    fallback possible for "which row do I even mean"), **every dip-out
    write would have failed outright** once deployed; the dip-in duplicate
    check (`log_row_exists`, which also doesn't tolerate a bad WHERE
    column) would have failed the same way. Fixed in `_process_event`
    (both the dip-out `key=` and the dip-in insert/duplicate-check) —
    `LoadNo` → `LoadNumber` throughout. **Also found**: the real table's
    temperature/pH/amp/voltage columns are named completely differently
    too — `TemperatureActual` (not `Temperature1`), `ActualpH` (not
    `PHValue`), `AmpHr` (not `Amp`), `ActualVoltage` (not `Voltage1`) —
    `SetCurrent`/`ActualCurrent`/`AvgCurrent` were already correct.
    `_KIND_TO_COLUMN` (the `stationParams` fallback path) was updated to
    match. **Critical follow-up the user still needs to do, which this app
    can't do for them**: the WagonTagStore table's own `DbColumn` values
    (real DATA in that table, not code) still say `Temperature1`/
    `PHValue`/`Amp`/`Voltage1` for the affected Station rows — and that
    tag-store path is tried BEFORE the `_KIND_TO_COLUMN` fallback, so until
    those rows' `DbColumn` values are corrected to match the real schema
    above, temperature/pH/amp values will keep silently getting dropped
    (warned, not fatal) on every dip-out write, even with this code fix in
    place. Gave the user a corrective `UPDATE dbo.PY_Wagon_TagStore SET
    DbColumn = ...` script for this. **Also fixed the same ALTER-TABLE-
    targets-the-wrong-table mistake as LoadPartDetails's own script**: the
    user's original script created `[dbo].[py_LoadDipTime]` correctly but
    then ran `ALTER TABLE [dbo].[LoadDipTime] ADD DEFAULT ...` (missing the
    `py_` prefix) — which hit the LIVE table (already having that default)
    instead of the new copy, causing "Column already has a DEFAULT bound
    to it." Fixed in the reference `createTableSql` by qualifying the
    ALTER with the same `py_` table name the CREATE TABLE actually used.
- **Settings sub-screens' per-station address fields** (`TemperatureSettingsPage.jsx`
  the first one built this way; `settingsPages.js` lists several more still to
  come — Alarm Time, Spray Pump, Drip Tray Bypass, Dunking, Program Selection —
  build each the same way): a Settings sub-screen's own fields come in two
  different kinds, and must be told apart —
  1. **A shared entity already used elsewhere** (so far: Actual Temperature,
     one of `tagConfig.js`'s `PARAM_KINDS`) — the Settings screen must edit
     the exact same `userCfg.stationParams` entry Name Config / Column Config
     already do (`findStationParamEntry`/`setStationParamAddress`, same
     `STATION_<id>_P<index>` tag), **not** create a second, independent
     address for the same physical PLC register. Getting this wrong (as the
     original `TemperatureSettingsPage.jsx` did — its "Actual Temp" column
     read a tag name, `Tank_<id>_Temp`, that nothing in the backend has ever
     published) silently shows "—" forever, since no address is configured
     anywhere for that made-up name. **The screen's rows must also be
     filtered down to only the stations that already have that entity
     configured** — on request, after a first draft listed every configured
     station (most of a 66-tank plant carries no temperature sensor at all —
     baskets/racks-only tanks, load/unload stations, ...), burying the
     handful that actually matter among dozens of irrelevant rows. A station
     gets added to Temperature's list the moment "Actual Temperature" is
     added to it via Name Configuration's "+ Add Parameter" — never by being
     listed here directly; this screen has no "+Add Station" of its own, it
     only reflects what's already configured there. The same filter-to-
     relevant-stations rule applies to any future kind-driven Settings
     screen (e.g. a PH-based one would filter on "Actual PH" the same way).
     Its data type is edited the same place its address is — a per-row
     dropdown next to the address box, since (unlike Low/High Set Point
     below) a shared entity's type already lives per-station on its own
     `stationParams` entry, not shared across stations
     (`setStationParamType` in `tagConfig.js`, the same entry
     `setStationParamAddress` edits, just its `type` field instead).
  2. **A field specific to that one screen** (Temperature's Low/High Set
     Point) — its own per-station address, configured the same "+Add
     Column"-style way as every other address column in the app (plain
     editable address input per station, plus a start-address box in the
     column header that auto-fills every row incrementally on blur — same
     letters-prefix + zero-padded-number scheme as Load Number/custom
     columns), but kept in its **own** structure rather than folded into the
     generic Column Config "+Add Column" one — a Settings screen's fields are
     fixed by its own code, not user-named, and mixing them into Column
     Config's `stationExtraCols` would clutter that page (meant to be a
     config-screen-spanning generic mirror) with screen-specific fields that
     don't belong there. **The start-address array-fill must build the whole
     updated addresses object in ONE local pass before saving once — not
     call the per-row save handler once per row in the loop.** The latter
     (`TemperatureSettingsPage.jsx`'s first version) looked right but
     silently filled only the LAST row: every call in that `rows.forEach`
     reads the same `settingsFieldAddresses` prop (a snapshot from that
     render — React doesn't re-render between synchronous calls in a loop)
     and immediately pushes its own one-station update straight to the
     parent, so each save in the loop overwrote the previous one's change
     instead of building on it. Same stale-snapshot shape as Gotcha #7
     below, just inside one component's own loop instead of across several
     chained `handleSave*` props — the fix is the same shape too: accumulate
     every row's change into one local variable first (chaining
     `setSettingsFieldAddress` calls on it), then call
     `onSaveSettingsFieldAddresses` exactly once with the final result. Any
     future per-station array-fill built the same auto-save-per-edit way
     (no local draft + explicit Save button, unlike Column Config's) must
     follow this same one-save-at-the-end shape. Source of truth: `userCfg.settingsFieldAddresses`
     → `{pageId: {fieldId: {stationId: address}}}`
     (`getSettingsFieldAddress`/`setSettingsFieldAddress` in `tagConfig.js`),
     published as `STATION_<id>_SET_<pageId>_<fieldId>`
     (`settings_field_tag_name`/`_settings_field_tags` in `plc_publisher.py`
     — frontend and backend must agree on this exact naming, same convention
     as every other per-station tag). Each field's data type is **one choice
     per field, user-editable via a dropdown in that field's column header**
     (`TAG_DATA_TYPES`, same list as every other data-type choice in the
     app) — shared by every station's address for that field, same
     per-column-not-per-row shape as a Column Config "+Add Column" column's
     own `dataType`. Source of truth: `userCfg.settingsFieldTypes` →
     `{pageId: {fieldId: dataType}}` (`getSettingsFieldType`/
     `setSettingsFieldType` in `tagConfig.js`), defaulting to `"int16"` when
     never set — both `_settings_field_tags` (backend) and
     `getSettingsFieldType` (frontend) must keep defaulting the same way.
     (An earlier draft fixed this in code, `SETTINGS_FIELD_TYPES` in
     `plc_publisher.py`, not user-selectable at all — removed on request in
     favor of the editable dropdown.) This is purely address
     **configuration** (what PLC register to read), same as every other
     config page in this app — none of them write to the PLC (see
     `write_tag` on the PLC client classes: implemented, but no REST endpoint
     anywhere in `backend-fastapi/main.py` calls it — this app is read-only
     against the PLC today). **Each field is one editable address box per
     station, pre-filled with whatever's already configured, plus its own
     data-type dropdown AND a read-only live-value line underneath, for all
     three fields alike** (an intermediate draft removed the live-value line
     for consistency across the three cells, then removed it for Actual Temp
     specifically too — on request, after that left the screen showing only
     the raw tag address/number, with no way to see the actual reading
     without leaving the page; restored for good on request, same
     `grpcTags`/`grpcConnected` prop every other live value in the app
     already reads — this is NOT a second poll, just a display of the one
     continuous stream `plc_publisher.py` already publishes). Low/High Set
     Point's live tag name is `STATION_<id>_SET_temperature_<fieldId>`
     (`settings_field_tag_name` in `plc_publisher.py`); Actual Temp's is
     `STATION_<id>_P<index>` (`station_param_tag_name`) — same conventions
     used everywhere else these tags are read. Adding real PLC-write
     capability (an
     operator typing a value here and having the app push it to the PLC)
     would be a new, separate feature — ask before building that, it's a
     materially different risk profile (writing to a live industrial
     controller) from every other feature in this file so far. **Inside a
     generated exe (`isFrozen`, passed into this page's `pageContext` the
     same way `filterNav` already uses it), the whole screen switches to a
     plain read-only display of just the three live values** — no address
     boxes, no type dropdowns, no array-fill start-address box in the
     header. Reported: a deployed exe showed the configured tag address and
     its data type right alongside the value, which only makes sense during
     the one-time setup done in this dev app before building — a client
     operator in the field has no use for either and no business editing
     them from a running plant exe. Any future Settings sub-screen built
     the same two-kind-of-field way must gate its edit widgets on `isFrozen`
     the same way, keeping the live-value display itself unconditional.
- **Master Config export/import** (`AppBuilderPage.jsx`): added because this app
  is now expected to be used across multiple client projects over time, and the
  only thing kept from an older one might be its built exe — with no way to get
  back in and edit it further. Bundles the exact same 5 files
  `_register_config_route`/`exe_builder.py` already treat as "everything that
  can ever end up in an exe" (`savedUserConfig/HeaderConfig/PageSelection/
  PlcConfig/DbConfig.json` — covers every line/tank/wagon/tag, PLC connection, DB
  connection, branding, and page selection) into one downloadable JSON via
  `GET /api/master-config/export`, and restores all 5 from that same shape via
  `POST /api/master-config/import` (`main.py`, `MASTER_CONFIG_FILES`). The
  "PROJECT CONFIG BACKUP" panel at the top of the App Builder page has the two
  buttons — Export triggers a browser download named
  `<client name>-master-config-<date>.json`; Import (after a
  `window.confirm`, since it overwrites the current project's config) POSTs the
  picked file's contents straight through, then reloads the page so every
  config-consuming part of the app re-reads the freshly-imported files (same
  `loadXFromFile() ?? loadX()`-prefers-file pattern every config module already
  uses — no extra localStorage-sync code needed here). `/api/master-config` is
  in `vite.config.js`'s plain proxy list (not the `jsonFileApi` list), since —
  like exe generation — this needs the actual Python multi-file bundling logic,
  not something to reimplement in Node.
  **STANDING RULE — keep this in sync on every future config change**: any
  time a change adds a new persisted config *file* (not just a new field
  inside an existing one), add it to `MASTER_CONFIG_FILES` in `main.py` too,
  the same moment it's added to `_register_config_route` and to
  `exe_builder.py`'s seed list — all three must always list the exact same
  set of files, or Export silently omits something a generated exe would
  otherwise carry, defeating the whole point of this feature. A new *field*
  inside an already-listed file (e.g. another key in `userCfg`) needs no
  change here — it's already covered since the whole file is exported
  wholesale, not field-by-field.
  **Re-audited after the Trend and Data Logger features (including Data
  Logger's own App Builder enable/disable flag) — all three lists still
  match, nothing to add.** Everything those features persist is either a
  field inside `savedUserConfig.json` (`trendConfig`, `dataLoggerConfig`)
  or reuses `savedPageSelection.json` (`nav:datalogger-config`), both
  already-listed files. Data Logger's OWN runtime files —
  `datalogger_worker.pid`, `wagon_tags_cache.json`, `logs/`, `datalog/` —
  are deliberately NOT here: a PID means nothing on another machine, the
  tag cache is a derived copy of DB rows, and the log/CSV folders are
  operational output, none of it is user-entered config to back up or
  restore.

## Gotchas (don't repeat these)

1. **`localStorage`-only config never survives into a generated exe.** Tank
   Partitions, Cross Trolleys, Station Columns, and Station Names were all
   `localStorage`-only for a long time, with zero backend file — `exe_builder.py`
   only ever seeds `savedPageSelection/PlcConfig/UserConfig/HeaderConfig.json`, so
   none of those four were ever included in a built exe no matter what was
   configured in the dev browser. All four were migrated into `userCfg` (with a
   one-time `localStorage` fallback for pre-existing data). **Any new feature that
   needs to show up in a built exe must live inside `userCfg`**, full stop.
2. **A stale browser tab's Save can silently revert a direct config edit.** If you
   (or a Claude session) edit `savedUserConfig.json` directly on disk while a
   browser tab has that page open with older in-memory state, the next time that
   tab's Save button is clicked it overwrites your edit with the stale data. If
   editing config directly, tell the user to close/avoid saving from any open tab
   for that page until after the next reload.
3. **PyInstaller's generated exes have no console by default removed** — i.e. they
   are built *without* `--noconsole`, so `print()` output is visible in a console
   window. But `print()` without `flush=True` block-buffers when stdout isn't a
   live TTY — always pass `flush=True` on debug prints meant to be seen live.
4. **`requestAnimationFrame` is throttled/paused for hidden or minimized browser
   windows.** The wagon simulation loop replays the real elapsed gap as a tight
   loop of fixed-size steps when it resumes, specifically so it "catches up" to
   where it should be instead of freezing — don't go back to a single
   capped-`dt`-per-frame model, it reintroduces the "wagon doesn't move in the
   background" bug.
5. **`memo()`-wrapped 3D components need their custom equality comparator updated**
   whenever a new live-data prop is added, or the component silently won't
   re-render when that data changes (see `Tank3D`'s comparator, which explicitly
   checks `stationParamValues[id]` for this reason).
6. **A guarded `try: import X / except ImportError: X = None` pattern (used for
   `db_client`/pymssql, so missing it never takes down the rest of PLC polling)
   must still log the exception, not swallow it silently.** A silent fallback here
   was exactly why a deployed exe's Part Number column came back empty with
   nothing in the console to explain why — pymssql imported fine in the dev venv
   but failed in the frozen exe because its DLLs weren't bundled (see
   `exe_builder.py`'s `--collect-all pymssql` fix). `plc_publisher.py` now prints
   the actual `ImportError` at startup, and `_resolve_wagon_part_numbers` now logs
   (behind `DEBUG_LOG`) every other point where it would otherwise silently do
   nothing — no `wagonPartNumberTags` configured, no DB server configured, a
   required source tag not yet answered, a non-numeric tag value, a Get (not Put)
   event, and a DB query that ran but matched no `LoadPartDetails` row. If a
   derived/looked-up value ever "just doesn't show up" again, check this function's
   console output first before assuming the PLC or DB side is wrong.
7. **A config page's Save button that calls several `handleSave*` props back-to-
   back in one click (Station Info Column Config: `onSave` + `onSaveExtra` +
   `onSavePartNumberTags` + `onSaveStationParams`; Station Info Name
   Configuration: `onSave` + `onSaveParams` + `onSaveParamLabels` +
   `onSaveLoadNumbers`) will silently drop every field except the LAST call's if
   each `handleSave*` builds its `newCfg` as `{ ...userCfg, ownField: ... }` off
   the plain `userCfg` state variable** — that variable is a stale closure
   snapshot from this render, unchanged by an earlier `setUserCfg` call in the
   same synchronous click (no re-render happens between them), so every call in
   the chain computes its `newCfg` from the SAME pre-click data and each
   `setUserCfg`/disk-write overwrites the previous one's field instead of merging
   with it. **Reported symptom**: editing a custom column's data type on Station
   Info Column Config and clicking Save showed the *previous* data type again on
   reload — the data-type edit was the 2nd of 4 chained calls, clobbered by the
   3rd/4th. Fixed with `userCfgRef` (a `useRef` kept in sync with `userCfg` on
   every render) in `WagonScadaApp` (`WagonScada3D.jsx`): every `handleSave*`
   now reads `userCfgRef.current` instead of `userCfg`, and sets
   `userCfgRef.current = newCfg` immediately after computing it — so the next
   handler in the same click chain builds on top of the previous one's change
   instead of a stale snapshot. **Any new `handleSave*` added to this component
   must follow the same `userCfgRef.current` pattern**, especially if its page's
   Save button might ever call it alongside another handler.
8. **`config_store.py`'s `write_json` must pass `ensure_ascii=False` to
   `json.dumps`.** Without it, any non-ASCII character in already-saved config
   (e.g. a station parameter's `°C` unit) gets escaped to `°C` the next
   time this Python path writes that file — same value once parsed, but a
   large, noisy diff on the committed `saved*.json` files for no real change,
   and inconsistent with how the frontend's own `JSON.stringify` (used by
   `vite.config.js`'s dev-mode `jsonFileApi` middleware, which normally handles
   these same files' GET/POST in dev) writes them — that path never escapes.
   Surfaced while building Master Config export/import (see Feature notes),
   the first thing to round-trip a file through this function outside of a
   normal exe save.
9. **`tag_store.py`'s WebSocket replay-on-connect must send `get_all()` (every tag
   ever published, merged), never a single most-recent `set_many()` call's batch.**
   Several independent things call `store.set_many()` with their own small slice —
   the main per-tick PLC batch, `_resolve_wagon_part_numbers`'s own
   `set_many([(STATION_<id>_PARTNUMBER, ...)])` calls, custom extra-column
   publishes — each overwriting whatever "last batch" meant before. A `last_batch()`
   that just returned the most recent call's list (now removed) meant a client
   that (re)connects only sees whichever one of those several calls happened to
   run last, which is effectively random — in practice, Part Number nearly always
   lost, since it's a small separate call sandwiched between much larger, more
   frequent main-batch publishes. **Reported symptom**: Part Number only ever
   showed up on Station Wise Info while a live Put event streamed in *during* that
   page view; refreshing the page (or just opening it after the event already
   happened) showed nothing until the next live event, even though the backend
   poller — and the Part Number resolver with it — run continuously from exe
   startup, independent of any page being open. The poller/resolver were never the
   problem; `main.py`'s `/`/`/ws` handler replaying `store.last_batch()` instead of
   `store.get_all()` was. Fixed by sending `get_all()` on connect — `get_all()`
   already correctly merges every tag by name (`self._tags[name.lower()] = tag`),
   it just wasn't what got replayed. **Any future change to what a reconnecting
   client sees first must keep using `get_all()`, not reintroduce a "most recent
   batch only" shortcut** — the number of independent `set_many()` callers only
   grows over time, so "last batch" gets less representative of true current state
   with every new one added.
10. **A generated exe only ever copies its bundled seed config into the
    writable `config/` folder once — the very first time that file is read
    and doesn't exist yet there** (`config_store.py`'s `_seed_path`/
    `read_json_text`: `if not path.exists(): ... copy seed ...`). This is
    deliberate — it's what lets an operator's own live edits inside a
    deployed exe survive that exe being replaced with a newer build later —
    but it means **rebuilding the exe after a config change (e.g. new
    addresses added in the dev app) does NOT reach a copy that's already
    been run once in that same folder**: its `config/savedUserConfig.json`
    (and the other seeded files) already exist from the earlier run, so the
    new build's freshly-baked seed is never copied over them, and it keeps
    reading the stale data it already has on disk. If a newly-rebuilt exe
    still doesn't show a config change that's confirmed correct in the dev
    app (e.g. "Low/High Set Point not showing a value" when the backend
    wiring and the saved addresses are both right), check this before
    suspecting a code bug: delete that build/test folder's `config/`
    subfolder (or just the one changed `saved*.json` file) before running
    the new exe, or run it in a fresh folder, so its seed actually gets
    copied in.

## Dev workflow

- Frontend dev: `cd frontend && npm run dev` (Vite). Backend dev:
  `cd backend-fastapi && venv\Scripts\python main.py` (or `uvicorn main:app`).
  `vite.config.js`'s dev-only middleware proxies a few `/api/*` paths to the
  FastAPI backend on port 50054 — if a *new* backend endpoint is added, it must also
  be added to that proxy list or the dev frontend silently can't reach it (looks
  exactly like "can't reach the backend" with no server-side error).
- Full app exe: App Builder page in the sidebar (`devOnly`, hidden in a built exe).
- Quick PLC test exe: PLC Connection Test page's "Quick Test EXE" section — much
  faster to build, console-only, for checking a handful of tag addresses without
  waiting for the full app build.
- `backend-fastapi/.gitignore` excludes `venv/`, `builds/`, `test_builds/`,
  `__pycache__/`, `.pytest_cache/`. `frontend/.gitignore` excludes `node_modules/`,
  `dist/`, `.env`, `.claude/`.

## Repo

`https://github.com/Sanket-95/python-scada.git`, branch `main`. The saved plant
config (`frontend/src/config/saved*.json` — real PLC IP, real register addresses,
custom branding) is committed on purpose, by explicit choice, not an oversight.
