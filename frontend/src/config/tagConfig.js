// Tank tag configuration utilities.
// Each tank gets one tag that drives its hasLoad display.
// Source of truth: userCfg.tankTags  (saved in savedUserConfig.json)
// Runtime values: a tag with a PLC `address` set is read live and continuously
// by backend-fastapi/plc_publisher.py, which overrides the mock simulation
// (see WagonScada3D.jsx); a tag with no address just keeps using the mock.
// A tank is "loaded" whenever the read value is non-zero, whatever the
// tag's own data type — not just a bare boolean 1.

// Same ids/labels as the PLC client layer actually accepts (see
// backend-fastapi/plc_clients/*.py's read_tag data_type parameter) — labeled
// with the IEC 61131-3 names most PLC software itself uses, so the dropdown
// reads the way TIA Portal / GX Works does.
export const TAG_DATA_TYPES = [
  { id: 'bool',    label: 'BOOL' },
  { id: 'int16',   label: 'INT (16-bit signed)' },
  { id: 'uint16',  label: 'UINT / WORD (16-bit unsigned)' },
  { id: 'int32',   label: 'DINT (32-bit signed)' },
  { id: 'uint32',  label: 'UDINT (32-bit unsigned)' },
  { id: 'float32', label: 'REAL (32-bit float)' },
]

// Tank-ID formula must match buildSimConfig's baseId exactly: 1 + every
// earlier line's ACTUAL configured tank count, not a fixed assumption about
// line 1's original default size.
function lineBaseId(userCfg, idx) {
  let base = 1;
  for (let i = 0; i < idx; i++) base += userCfg.lines[i].tanks;
  return base;
}

export function getTankIdsByLine(userCfg) {
  return userCfg.lines.map((line, idx) => {
    const base = lineBaseId(userCfg, idx);
    return Array.from({ length: line.tanks }, (_, i) => base + i);
  });
}

export function getAllTankIds(userCfg) {
  return getTankIdsByLine(userCfg).flat();
}

function defaultTag(id) {
  return {
    name:    `TANK_${String(id).padStart(3, '0')}_LOAD`,
    label:   `Tank ${id}`,
    type:    'bool',
    address: '', // PLC address — left blank until the site is surveyed;
                 // a tag with no address just keeps following the mock
                 // simulation (see plc_publisher.py / WagonScada3D.jsx)
    color:   '', // chemical/liquid color shown in the 3D view — blank
                 // keeps the existing cycling palette (TANK_PALETTE in
                 // WagonScada3D.jsx); set here to override just this tank
    lowerTempRange:  '', // acceptable temperature range for this tank —
    higherTempRange: '', // plain config values, same optional-blank
                         // convention as every other field here
    belowRangeColor: '', // 3D-view alert/blink color when live Actual
    aboveRangeColor: '', // Temperature falls outside the range above —
                         // blank means no blink (see getTankAlertColor,
                         // WagonScada3D.jsx)
  };
}

// Returns existing tag config merged with defaults for any missing tanks.
export function getTankTags(userCfg) {
  const existing = userCfg.tankTags || {};
  const result   = {};
  getAllTankIds(userCfg).forEach(id => {
    result[String(id)] = existing[String(id)] || defaultTag(id);
  });
  return result;
}

// ── Wagon location tags ────────────────────────────────────────────────────────
// Wagon IDs are sequential across all lines (matches buildSimConfig wagonIds).
// Tag value = a tank number; the wagon moves there live (see plc_publisher.py
// / WagonScada3D.jsx) whenever this tag has both a name and an address.
function defaultWagonTag(wId) {
  return {
    name:    `W${wId}_LOCATION`,
    address: '', // left blank until the site is surveyed — a guessed address
                 // here would otherwise get polled for real once a PLC is
                 // configured, same reasoning as the tank tags' blank default
    type:    'int16',
    // Load lift bits — SET the wagon's "carrying load" flag when up-lift
    // reads 1/true, RESET it when down-lift reads 1/true (see
    // WagonScada3D.jsx's lift-flag latch effect). Always bool, no type
    // selector — these are bit tags on the PLC, not user-selectable.
    upLiftTag:   { name: `W${wId}_UP_LIFT`,   address: '' },
    downLiftTag: { name: `W${wId}_DOWN_LIFT`, address: '' },
    // Mode bits — mutually exclusive on the PLC (only one should read 1 at
    // a time): whichever currently reads 1 is the wagon's active mode,
    // shown as a blinking LED (green/orange/blue) and a label suffix
    // (-A/-M/-S) on the wagon (see WagonScada3D.jsx's mode effect). Also
    // bool, not user-selectable.
    autoTag:    { name: `W${wId}_AUTO`,    address: '' },
    manualTag:  { name: `W${wId}_MANUAL`,  address: '' },
    serviceTag: { name: `W${wId}_SERVICE`, address: '' },
  };
}

export function getWagonTags(userCfg) {
  const existing = userCfg.wagonTags || {};
  const result   = {};
  let wId = 1;
  userCfg.lines.forEach(line => {
    for (let i = 0; i < line.wagons; i++) {
      const id = String(wId);
      result[id] = existing[id] || defaultWagonTag(wId);
      wId++;
    }
  });
  return result;
}

// ── Dip trays ──────────────────────────────────────────────────────────────────
// Fully opt-in (on request) — unlike every tag above, NOT one-per-wagon by
// default. Only a wagon with an entry here actually gets a dip tray
// rendered in the 3D view at all. Each entry's own `slideTag` is a real
// live PLC bit (name/address/type) — high/true slides the tray RIGHT (under
// the gantry), 0/false slides it LEFT; leaving address blank falls back to
// the existing simulated rule (carrying load + traveling → RIGHT), exactly
// as before this was ever configurable. Source of truth:
// userCfg.dipTrays = [{ id, wagonId, slideTag: { name, address, type } }].
export function getDipTrays(userCfg) {
  return Array.isArray(userCfg.dipTrays) ? userCfg.dipTrays : [];
}

// ── Station parameter tags ────────────────────────────────────────────────────
// Extra live values a station can optionally show on hover, beyond its name —
// e.g. Actual Temperature, Actual PH, Actual Current, Set Current. Entirely
// flexible: zero or more per station, each just {label, address, type, unit},
// no fixed set. Source of truth: userCfg.stationParams, keyed by station id
// (number as a string) -> array of entries. A station with no entries here
// is unaffected — its hover tooltip just shows the name as before.
export function getStationParams(userCfg) {
  return userCfg.stationParams || {};
}

// Fixed set of recognized parameter kinds — a dropdown rather than free
// text (also used by StationNamesConfigPage.jsx), so any code that
// groups/identifies these across stations can match on an exact known
// string instead of whatever variant spelling a free-text field would
// allow. Exported from here (rather than kept private to
// StationNamesConfigPage.jsx) because StationColumnConfigPage.jsx /
// StationInfoPage.jsx need the same list to turn each kind into its own
// column — see getStationParamKinds / findStationParamEntry below.
export const PARAM_KINDS = ['Actual Temperature', 'Actual Current', 'Calculated Current', 'Set Current', 'Actual PH'];

// Master entity definition (on request) — every plant has up to 3 possible
// per-tank entities: Temperature, Rectifier, PH. Mimic Page Configuration's
// 3 checkboxes (TankTagsPage.jsx, one per entity, before LOWER TEMP RANGE)
// are now the primary way to say "this tank has X" — checking one just
// adds/removes that entity's PARAM_KINDS entry/entries in userCfg.stationParams
// for that tank, the exact same data STATION INFO — NAME CONFIGURATION's
// "+ Add Parameter" dropdown edits (kept as a fallback for anything unusual,
// e.g. a 2nd Actual Temperature entry on one station). Every downstream
// consumer (Temperature Settings screen, Column Config's param-kind columns,
// Station Info, hover tooltips — all via getStationParamKinds/
// findStationParamEntry) already keys off whether a stationParams entry
// exists, so nothing downstream needed to change — only how an entry gets
// created/removed did. RECTIFIER bundles all 3 current kinds together (on
// request) — checking it adds all 3, unchecking removes all 3; a tank is
// only shown as "has Rectifier" when all 3 are present.
export const MASTER_ENTITIES = [
  { id: 'temperature', label: 'TEMPERATURE', kinds: ['Actual Temperature'] },
  { id: 'rectifier',   label: 'RECTIFIER',   kinds: ['Actual Current', 'Calculated Current', 'Set Current'] },
  { id: 'ph',          label: 'PH',          kinds: ['Actual PH'] },
];

// True only when EVERY one of this entity's kinds already has an entry for
// this station — for RECTIFIER's 3-kind bundle, a station with only 1 or 2
// of the 3 present (e.g. added individually via the old "+ Add Parameter"
// dropdown) reads as NOT having the entity yet; checking it tops up
// whichever of the 3 are still missing.
export function stationHasEntity(stationParams, stationId, entity) {
  const entries = (stationParams || {})[stationId] || [];
  return entity.kinds.every(kind => entries.some(e => e.label === kind));
}

// Adds (checked=true) or removes (checked=false) every one of this entity's
// kinds for one station — additive/non-destructive toward kinds outside
// this entity, and toward an already-present kind (never duplicated).
export function setStationEntity(stationParams, stationId, entity, checked) {
  const entries = ((stationParams || {})[stationId] || []).slice();
  entity.kinds.forEach(kind => {
    const idx = entries.findIndex(e => e.label === kind);
    if (checked) {
      if (idx === -1) entries.push({ label: kind, address: '', type: 'float32', unit: kind === 'Actual Temperature' ? '°C' : '' });
    } else if (idx !== -1) {
      entries.splice(idx, 1);
    }
  });
  return { ...stationParams, [stationId]: entries };
}

// Slug used as this kind's column id on the Column Config / StationWise
// Info pages — stable across renames of the display label since it's
// derived from the fixed PARAM_KINDS string, not user-typed text.
export function paramKindColId(kind) {
  return `param_${kind.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
}

// Which PARAM_KINDS are actually configured on at least one station right
// now — Column Config / StationWise Info only show a column for a kind
// that's in use somewhere, never all of PARAM_KINDS unconditionally (most
// stations only use one or two of the five kinds).
export function getStationParamKinds(stationParams) {
  const used = new Set();
  Object.values(stationParams || {}).forEach(entries => {
    (entries || []).forEach(e => used.add(e.label));
  });
  return PARAM_KINDS.filter(k => used.has(k));
}

// A station's own entry for one parameter kind (its flexible stationParams
// list can have zero or more entries per kind — this picks the first
// match), plus the index that entry would be read live at: tag name
// STATION_<id>_P<index> (see station_param_tag_name in plc_publisher.py —
// the index is the entry's position in that station's OWN array, so it
// must be found by scanning, not assumed).
export function findStationParamEntry(stationParams, stationId, kind) {
  const entries = (stationParams || {})[stationId] || [];
  const index = entries.findIndex(e => e.label === kind);
  return index === -1 ? null : { entry: entries[index], index };
}

// Upserts (stationId, kind) -> address into a stationParams draft, without
// disturbing that station's other parameter entries — used by
// StationColumnConfigPage.jsx's per-kind columns, which edit the exact same
// userCfg.stationParams StationNamesConfigPage.jsx does, just column-wise
// instead of row-wise. A brand-new entry defaults to float32 with no unit,
// same default StationNamesConfigPage.jsx's own "+ Add Parameter" uses.
export function setStationParamAddress(stationParams, stationId, kind, address) {
  const entries = (stationParams[stationId] || []).slice();
  const index = entries.findIndex(e => e.label === kind);
  if (index === -1) {
    entries.push({ label: kind, address, type: 'float32', unit: '' });
  } else {
    entries[index] = { ...entries[index], address };
  }
  return { ...stationParams, [stationId]: entries };
}

// Companion to setStationParamAddress above — edits the same entry's `type`
// instead of its `address` (e.g. a Settings screen's per-station type
// dropdown for a shared entity like Actual Temperature).
export function setStationParamType(stationParams, stationId, kind, type) {
  const entries = (stationParams[stationId] || []).slice();
  const index = entries.findIndex(e => e.label === kind);
  if (index === -1) {
    entries.push({ label: kind, address: '', type, unit: '' });
  } else {
    entries[index] = { ...entries[index], type };
  }
  return { ...stationParams, [stationId]: entries };
}

// ── Station Load Number tag ───────────────────────────────────────────────────
// One dedicated PLC address per station, separate from the flexible
// stationParams list. Source of truth: userCfg.stationLoadNumbers, keyed by
// station id (string) -> address string. Its data type used to be a fixed
// "always int16" — now a single selectable type shared by every station's
// Load Number tag (same one-type-per-column shape as Station Info Column
// Config's own "+ Add Column"s, not per-station), stored separately in
// userCfg.stationLoadNumberType; see station_load_number_tag_name/
// _load_number_tags in plc_publisher.py, which reads this same field.
export function getStationLoadNumbers(userCfg) {
  return userCfg.stationLoadNumbers || {};
}
export function getStationLoadNumberType(userCfg) {
  return userCfg.stationLoadNumberType || 'int16';
}

// ── Station Column Config's user-added custom columns ────────────────────────
// StationColumnConfigPage.jsx lets the user add arbitrary extra columns beyond
// the fixed Station No/Name/Load No Tag ones, each with its own data type.
// Source of truth: userCfg.stationExtraCols -> [{id, name, dataType}, ...]
// (column definitions) and userCfg.stationExtraValues -> {stationId: {colId:
// address}} (each station's configured PLC address for that column). Live
// values are published the same way as Load Number — see
// station_extra_col_tag_name in plc_publisher.py.
export function getStationExtraCols(userCfg) {
  return userCfg.stationExtraCols || [];
}

export function getStationExtraValues(userCfg) {
  return userCfg.stationExtraValues || {};
}

// ── Station Column Config's column ORDER ──────────────────────────────────
// Both StationColumnConfigPage.jsx (where it's edited with move-left/
// move-right buttons) and StationInfoPage.jsx (which must display columns
// in this exact same sequence) need to agree on one canonical id per fixed
// column — 'stNo' / 'stName' / 'loadNo' — plus each custom column's own id
// (from stationExtraCols). Source of truth: userCfg.stationColOrder, a flat
// array of those ids in display order.
export const FIXED_STATION_COLS = ['stNo', 'stName', 'loadNo', 'partNumber'];

export function getStationColumnOrder(userCfg) {
  return userCfg.stationColOrder || null; // null → caller builds the default order
}

// ── Part Number column's required wagon tags ──────────────────────────────
// Each wagon logs its last Get/Put event on 6 PLC tags (Get=1/Put=2, Station
// No, Year/Month/Date of the event, and Load No) — when a wagon's Get/Put
// tag reads 2 (a Put), the backend composes a load-number string from
// Year/Month/Date/Load No and looks up its PartName in SQL Server
// ([dbo].[LoadPartDetails] — see db_client.py / savedDbConfig.json),
// publishing the result under that event's Station No. Source of truth:
// userCfg.wagonPartNumberTags, keyed by wagon id (string) -> {getPut, stnNo,
// year, month, date, loadNo}, each a PLC address string, configured on the
// Station Info Column Config page's "⚙ Configure Part Number Tags" panel.
export const PART_NUMBER_TAG_FIELDS = [
  { id: 'getPut', label: 'Get(1)/Put(2)' },
  { id: 'stnNo',  label: 'Station No' },
  { id: 'year',   label: 'Year' },
  { id: 'month',  label: 'Month' },
  { id: 'date',   label: 'Date' },
  { id: 'loadNo', label: 'Load No' },
];

export function getWagonPartNumberTags(userCfg) {
  return userCfg.wagonPartNumberTags || {};
}

// Resolves a saved order against the columns that actually exist right now:
// drops ids for columns that were since removed, and appends (at the end,
// in their natural order) any column — fixed, custom, or a param-kind one
// (paramColIds, e.g. ['param_actual_ph'] — see getStationParamKinds /
// paramKindColId) — not yet present in the saved order, e.g. a custom
// column added, or a new parameter kind first used, after the order was
// last saved. Both pages call this the same way so they can never disagree.
export function orderStationColumns(order, extraCols, paramColIds = []) {
  const customIds = extraCols.map(c => c.id);
  const allIds = [...FIXED_STATION_COLS, ...customIds, ...paramColIds];
  const known = new Set(allIds);
  const base = (order && order.length ? order : allIds)
    .filter(id => known.has(id));
  const missing = allIds.filter(id => !base.includes(id));
  return [...base, ...missing];
}

// ── Settings sub-screens' own manually-configured per-station address fields ──
// A Settings sub-screen (Temperature, and later Alarm Time / Spray Pump /
// Drip Tray Bypass / Dunking / Program Selection — see settingsPages.js) can
// declare its own fixed set of per-station address fields (e.g. Temperature's
// Low/High Set Point) — NOT user-named like Column Config's "+Add Column",
// since the field list itself is part of that screen's own design, fixed in
// its component code, not typed in by the user. This is a DIFFERENT thing
// from a station parameter kind (PARAM_KINDS, e.g. Actual Temperature): a
// kind is a single shared entity whose one address is reused everywhere it
// appears (Name Config, Column Config, tooltips, and now a Settings screen,
// all editing the same userCfg.stationParams via findStationParamEntry /
// setStationParamAddress above) — a settings field is specific to its own
// screen, its own address, never shared. Source of truth:
// userCfg.settingsFieldAddresses -> {pageId: {fieldId: {stationId: address}}}.
// Published as STATION_<id>_SET_<pageId>_<fieldId> — see
// settings_field_tag_name in plc_publisher.py, which both ends must agree on.
export function getSettingsFieldAddress(settingsFieldAddresses, pageId, fieldId, stationId) {
  return settingsFieldAddresses?.[pageId]?.[fieldId]?.[stationId] || '';
}

// Upserts (pageId, fieldId, stationId) -> address without disturbing any
// other page/field/station entry — same immutable-nested-merge shape as
// setStationParamAddress above.
export function setSettingsFieldAddress(settingsFieldAddresses, pageId, fieldId, stationId, address) {
  const byPage = settingsFieldAddresses || {};
  const byField = byPage[pageId] || {};
  const byStation = byField[fieldId] || {};
  return {
    ...byPage,
    [pageId]: { ...byField, [fieldId]: { ...byStation, [stationId]: address } },
  };
}

// Each settings field's own data type (e.g. Low/High Set Point) — ONE per
// (pageId, fieldId), shared by every station's address for that field, same
// as a Column Config "+Add Column" column's own `dataType` (per-column, not
// per-row — unlike the address itself, which is per-station). User-editable
// via a dropdown in that field's column header, same TAG_DATA_TYPES list as
// every other data-type choice in the app. Source of truth:
// userCfg.settingsFieldTypes -> {pageId: {fieldId: dataType}}; defaults to
// 'int16' when never set (see plc_publisher.py's _settings_field_tags,
// which both ends must default the same way).
export function getSettingsFieldType(settingsFieldTypes, pageId, fieldId) {
  return settingsFieldTypes?.[pageId]?.[fieldId] || 'int16';
}

export function setSettingsFieldType(settingsFieldTypes, pageId, fieldId, dataType) {
  const byPage = settingsFieldTypes || {};
  const byField = byPage[pageId] || {};
  return { ...byPage, [pageId]: { ...byField, [fieldId]: dataType } };
}

// Returns { lineLabel, wagons: [{id, wagonIdx}] } groups for display
export function getWagonsByLine(userCfg) {
  let wId = 1;
  return userCfg.lines.map(line => {
    const wagons = Array.from({ length: line.wagons }, (_, i) => {
      const id = String(wId++);
      return { id, wagonIdx: i + 1 };
    });
    return { line, wagons };
  });
}
