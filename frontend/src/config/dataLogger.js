// Shared Data Logger Config constants — DEFAULT_DATALOGGER_TABLES — used by
// DataLoggerConfigPage.jsx. Own module, same reason as config/trend.js: so
// nothing else needs to import the page component just to get the default
// list, and the frontend/backend copies (db_client.py's own
// DEFAULT_DATALOGGER_TABLES) can be kept in sync by inspection.
//
// This is the GET/PUT wagon-event data logger described in
// GET_PUT_DATALOGGING.md — the config surface for the 3 tables the logger
// (datalogger.py, backend-fastapi) writes to. Nothing here executes against
// the database: `tableName`/`database` are identifiers the logger
// interpolates into SQL (hence the same safe-identifier validation
// Trend/Part Master use), and `createTableSql` is pure reference text for a
// human to run manually in SSMS — this app never runs DDL.
//
// 3 data tables, not 4 — on request, this plant only has one LoadData
// table (an earlier draft also listed an optional "LoadData1" following
// the reference spec's own schema; removed, don't re-add it).
//
// DEFAULT_LOAD_STATION / DEFAULT_UNLOAD_STATION (page-level, not per-table)
// are also exported here — which station numbers mean "a new load starts"
// vs "a load finishes", per the spec's LOAD_STATION/UNLOAD_STATION .env
// settings; every other station number is a plain process-station dip.
export const DEFAULT_LOAD_STATION = 1;
export const DEFAULT_UNLOAD_STATION = 66;

export const DEFAULT_DATALOGGER_TABLES = [
  {
    id: 'wagonTagStore',
    label: 'WagonTagStore',
    description: 'Optional — database-driven PLC addresses for each wagon\'s GET/PUT event (the spec\'s own dbo.PY_Wagon_TagStore). Leave the table name blank to keep using Station Info → Column Config’s "Configure Part Number Tags" panel instead; used first, when set, with that panel as the fallback.',
    database: '',
    tableName: '',
    // Verbatim from the real reference database (RahulTechBarrelLine) — not
    // hand-written. Confirmed column-for-column against what datalogger.py's
    // _read_wagon_tag_store actually SELECTs (TagGroup/TagName/PLCAddress/
    // DataType/IsActive); Description/DbColumn/StationNos also exist here
    // for the Next Load/Station rows this logger doesn't consume yet.
    createTableSql: `USE [RahulTechBarrelLine]
GO

/****** Object:  Table [dbo].[PY_Wagon_TagStore] ******/
SET ANSI_NULLS ON
GO

SET QUOTED_IDENTIFIER ON
GO

CREATE TABLE [dbo].[PY_Wagon_TagStore](
    [Id] [int] IDENTITY(1,1) NOT NULL,
    [TagGroup] [nvarchar](50) NOT NULL,     -- 'Wagon 0'..'Wagon 6' | 'Next Load' | 'Station'
    [TagName] [nvarchar](100) NOT NULL,     -- for wagons it tells the field: W1_Stn_No, W1_Load_No ...
    [Description] [nvarchar](200) NULL,
    [PLCAddress] [nvarchar](100) NOT NULL,  -- this plant's own PLC tag name / address
    [DataType] [nvarchar](20) NOT NULL,     -- INT16 INT32 UINT16 UINT32 FLOAT BOOL STRING
    [DbColumn] [nvarchar](100) NULL,        -- Next Load / Station rows only — not yet read by this logger
    [StationNos] [nvarchar](100) NULL,      -- Station rows only — not yet read by this logger
    [IsActive] [bit] NOT NULL,              -- defaulted to 1 below; 0 = ignored
PRIMARY KEY CLUSTERED
(
    [Id] ASC
)WITH (PAD_INDEX = OFF, STATISTICS_NORECOMPUTE = OFF, IGNORE_DUP_KEY = OFF, ALLOW_ROW_LOCKS = ON, ALLOW_PAGE_LOCKS = ON, OPTIMIZE_FOR_SEQUENTIAL_KEY = OFF) ON [PRIMARY]
) ON [PRIMARY]
GO

ALTER TABLE [dbo].[PY_Wagon_TagStore] ADD  DEFAULT ((1)) FOR [IsActive]
GO

-- Only "Wagon N" TagGroup rows (the 6 GET/PUT fields per wagon) are read by
-- this app's logger today — Next Load / Station rows are part of the
-- fuller reference spec but not consumed yet (see CLAUDE.md's Data Logger
-- feature note for what's deferred). Change the leading USE statement to
-- this plant's own database name before running.`,
  },
  {
    id: 'loadData',
    label: 'LoadData',
    description: 'One row per load: load-in time, load-out time, status, and part/customer/weight fields.',
    database: '',
    tableName: 'LoadData',
    // Verbatim from the real reference database — confirmed column-for-
    // column against what datalogger.py's _process_event actually writes
    // on a new load (LoadNumber/LoadInTime/LoadOutTime/Shift/Operator/
    // Status/SetCurrentAnodic/SetCurrentZinc) and on a load finishing
    // (LoadOutTime/Status). Every other column here (PartNumber,
    // ClientName, AreaperPart, ...) is a "Next Load" field this logger
    // doesn't populate yet (see CLAUDE.md's Data Logger feature note).
    createTableSql: `USE [RahulTechBarrelLine]
GO

/****** Object:  Table [dbo].[LoadData] ******/
SET ANSI_NULLS ON
GO

SET QUOTED_IDENTIFIER ON
GO

CREATE TABLE [dbo].[LoadData](
    [ID] [int] NULL,
    [LoadNumber] [nvarchar](255) NULL,
    [LoadInTime] [datetime] NULL,
    [LoadOutTime] [datetime] NULL,
    [LoadType] [nvarchar](255) NULL,
    [Shift] [nvarchar](255) NULL,
    [Operator] [nvarchar](255) NULL,
    [Status] [bit] NULL,
    [PartNumber] [nvarchar](255) NULL,
    [ClientName] [nvarchar](255) NULL,
    [AreaperPart] [float] NULL,
    [WeightPerPart] [float] NULL,
    [TotalWeight] [float] NULL,
    [TotalArea] [float] NULL,
    [ZincCD] [float] NULL,
    [PartDesc] [nvarchar](255) NULL,
    [BarrelNo] [nvarchar](255) NULL,
    [Anodic1CD] [float] NULL,
    [Anodic2CD] [float] NULL,
    [AmpAkZinc] [float] NULL,
    [isStationDipTimeExceed] [bit] NULL,
    [Recipe_No] [nvarchar](255) NULL,
    [SetCurrentAnodic] [float] NULL,
    [SetCurrentZinc] [float] NULL,
    [Thickness] [float] NULL,
    [RouteCardNo] [nvarchar](255) NULL,
    [FlatBarNo] [nvarchar](255) NULL,
    [NoOfHanger] [nvarchar](255) NULL,
    [Quantity] [float] NULL,
    [AmpAnodic1] [nvarchar](255) NULL,
    [AmpAnodic2] [nvarchar](255) NULL,
    [AmpAlZinc] [nvarchar](255) NULL,
    [AmpZinc] [nvarchar](255) NULL,
    [NoOfBin] [nchar](10) NULL,
    [NoOfBinP2] [nchar](10) NULL,
    [PartNumber2] [nvarchar](255) NULL,
    [ClientName2] [nvarchar](255) NULL,
    [AreaperPart2] [float] NULL,
    [WeightPerPart2] [float] NULL,
    [Quantity2] [float] NULL,
    [AmpAkZinc2] [float] NULL,
    [ZincCD2] [float] NULL,
    [PartDesc2] [nvarchar](255) NULL,
    [Anodic1CD2] [float] NULL,
    [Anodic2CD2] [float] NULL,
    [RouteCardNo2] [nvarchar](255) NULL,
    [PartName] [nvarchar](255) NULL,
    [PartName2] [nvarchar](255) NULL,
    [Recipe_No2] [nvarchar](15) NULL,
    [SrNo] [int] IDENTITY(1,1) NOT NULL,
    [updateStatus] [varchar](50) NULL
) ON [PRIMARY]
GO

-- Change the leading USE statement to this plant's own database name before running.`,
  },
  {
    id: 'loadPartDetails',
    label: 'LoadPartDetails',
    description: 'Same table the Part Number lookup already reads — a basic row (LoadNumber + DateTimeCol + LoadType) is now also written here on every new load.',
    database: '',
    tableName: 'LoadPartDetails',
    // Verbatim from the user's own real SVI_STDB database — replaced the
    // earlier RahulTechBarrelLine reference-plant schema, which turned out
    // to be structured completely differently for THIS table (no
    // Shift/Operator/Status at all; built around Part-Master-style fields
    // instead — PartNumber/PartName/CustomerName/SurfaceAreaPerPart/
    // WeightPerPart/AnodicCleaningCD+Current/AlkalineZincCD+Current, the
    // exact same 8 fields Part Master already shows). datalogger.py writes
    // exactly LoadNumber/DateTimeCol/LoadType here — everything else is a
    // "Next Load" field, explicitly deferred (no PLC tag config exists for
    // these yet). Constraint renamed PK_py_LoadPartDetails (not the
    // original script's PK_LoadPartDetails) — that name collided with the
    // real live table's own PK when first run; SQL Server constraint names
    // must be unique per-database, not just per-table.
    createTableSql: `USE [SVI_STDB]
GO

IF OBJECT_ID('dbo.py_LoadPartDetails', 'U') IS NOT NULL DROP TABLE [dbo].[py_LoadPartDetails];
GO

/****** Object:  Table [dbo].[py_LoadPartDetails] ******/
SET ANSI_NULLS ON
GO

SET QUOTED_IDENTIFIER ON
GO

CREATE TABLE [dbo].[py_LoadPartDetails](
    [PartNumber] [nvarchar](100) NULL,
    [PartName] [nvarchar](100) NULL,
    [CustomerName] [nvarchar](100) NULL,
    [PartDescription] [nvarchar](max) NULL,
    [SurfaceAreaPerPart] [float] NULL,
    [WeightPerPart] [float] NULL,
    [TotalWeight] [int] NULL,
    [Quantity] [float] NULL,
    [TotalSurfaceArea] [float] NULL,
    [AnodicCleaningCD] [float] NULL,
    [AnodicCleaningCurrent] [float] NULL,
    [AlkalineZincCD] [float] NULL,
    [AlkalineZincCurrent] [float] NULL,
    [LoadType] [int] NULL,
    [LoadNumber] [nvarchar](100) NULL,
    [DateTimeCol] [datetime] NULL,
    [updateStatus] [varchar](50) NULL,
    [SrNo] [int] IDENTITY(1,1) NOT NULL,
 CONSTRAINT [PK_py_LoadPartDetails] PRIMARY KEY CLUSTERED
(
    [SrNo] ASC
)WITH (PAD_INDEX = OFF, STATISTICS_NORECOMPUTE = OFF, IGNORE_DUP_KEY = OFF, ALLOW_ROW_LOCKS = ON, ALLOW_PAGE_LOCKS = ON, OPTIMIZE_FOR_SEQUENTIAL_KEY = OFF) ON [PRIMARY]
) ON [PRIMARY] TEXTIMAGE_ON [PRIMARY]
GO

-- Change the leading USE statement / table name here to match whatever you actually create.`,
  },
  {
    id: 'loadDipTime',
    label: 'LoadDipTime',
    description: 'One row per station dip: dip-in/dip-out time, plus temperature/current/voltage/pH at that dip.',
    database: '',
    tableName: 'LoadDipTime',
    // Verbatim from the user's own real SVI_STDB database — replaced the
    // earlier RahulTechBarrelLine reference schema, which used DIFFERENT
    // column names for several of the same values (LoadNo -> LoadNumber;
    // Temperature1 -> TemperatureActual; PHValue -> ActualpH; Amp -> AmpHr;
    // Voltage1 -> ActualVoltage) — all now fixed in datalogger.py's
    // _process_event/_KIND_TO_COLUMN to match this real schema. ALSO FIX
    // the WagonTagStore table's own "Station" rows if any DbColumn still
    // says Temperature1/PHValue/Amp/Voltage1 — those are DATA in that
    // table, not something this app's code controls, and the tag-store
    // path is tried BEFORE the _KIND_TO_COLUMN fallback, so a stale
    // DbColumn there silently drops the value again regardless of this
    // fix. Table-name note: the first attempt at this script correctly
    // created [dbo].[py_LoadDipTime], but then ran "ALTER TABLE
    // [dbo].[LoadDipTime] ADD DEFAULT ..." (missing the "py_" prefix) —
    // that targeted the LIVE table, which already had a default on that
    // column ("Column already has a DEFAULT bound to it"). Fixed below by
    // qualifying the ALTER with the same py_ table name the CREATE TABLE
    // actually used.
    createTableSql: `USE [SVI_STDB]
GO

IF OBJECT_ID('dbo.py_LoadDipTime', 'U') IS NOT NULL DROP TABLE [dbo].[py_LoadDipTime];
GO

/****** Object:  Table [dbo].[py_LoadDipTime] ******/
SET ANSI_NULLS ON
GO

SET QUOTED_IDENTIFIER ON
GO

CREATE TABLE [dbo].[py_LoadDipTime](
    [ID] [float] NULL,
    [LoadNumber] [nvarchar](max) NULL,
    [StationNo] [float] NULL,
    [DipInTime] [datetime] NULL,
    [DipOutTime] [datetime] NULL,
    [DipInShift] [nvarchar](max) NULL,
    [DipOutShift] [nvarchar](max) NULL,
    [Status] [bit] NULL,
    [PartNumber] [nvarchar](max) NULL,
    [TemperatureLowSP] [float] NULL,
    [TemperatureHighSP] [float] NULL,
    [TemperatureActual] [float] NULL,
    [SetCurrent] [float] NULL,
    [ActualCurrent] [float] NULL,
    [AvgCurrent] [float] NULL,
    [AmpHr] [float] NULL,
    [SetVoltage] [float] NULL,
    [ActualVoltage] [float] NULL,
    [AvgVoltage] [float] NULL,
    [HighSetpH] [float] NULL,
    [LowSetpH] [float] NULL,
    [ActualpH] [float] NULL,
    [ConductivityActual] [float] NULL,
    [ConductivityHighSP] [float] NULL,
    [ConductivityLowSP] [float] NULL,
    [Oven1Temp] [float] NULL,
    [Oven2Temp] [float] NULL,
    [Oven3Temp] [float] NULL,
    [Oven4Temp] [float] NULL,
    [isStationTimeOutOfRange] [bit] NULL,
    [isStationTempOutOfRange] [bit] NULL,
    [isStationCurrentOutOfRange] [bit] NULL,
    [isStationpHOutOfRange] [bit] NULL,
    [SrNo] [int] IDENTITY(1,1) NOT NULL,
    [updateStatus] [varchar](50) NULL,
    [isStationDipTimeExceed] [bit] NULL
) ON [PRIMARY] TEXTIMAGE_ON [PRIMARY]
GO

ALTER TABLE [dbo].[py_LoadDipTime] ADD  DEFAULT ((0)) FOR [isStationDipTimeExceed]
GO

-- Change the leading USE statement / table name here to match whatever you actually create.`,
  },
];
