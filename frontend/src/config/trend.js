// Shared Trend logic — DEFAULT_TREND_CONFIG, friendlyMessage — used by
// TrendConfigPage.jsx (the kind<->table/column mapping editor) and
// TrendPage.jsx (the chart itself). Kept in its own module, same reason as
// config/partMaster.js: so neither page needs to import the other.
//
// A trend "kind" is {id, label, enabled, database, table, timeColumn,
// parameters: [{id, label, dbColumn}]}. None of table/column names are
// fixed — a different plant's historian DB uses different ones entirely.
// ONLY DEFAULT_TREND_CONFIG stays a module-level constant here, as the
// value shown before GET /api/trend-config resolves and as
// TrendConfigPage.jsx's own "Reset to Default" button — it must stay in
// sync with backend-fastapi/db_client.py's own DEFAULT_TREND_CONFIG, same
// convention as every other frontend/backend naming pair in this app.
export const DEFAULT_TREND_CONFIG = [
  {
    id: 'current', label: 'Current', enabled: true,
    database: '', table: 'TrendCurrentData', timeColumn: 'LocalCol',
    parameters: [
      { id: 'alkZnNiPlt8Set', label: 'ALK ZN NI PLT 8 Set Current', dbColumn: 'ALK_ZN_NI_PLT_8_SetCurrent' },
      { id: 'alkZnNiPlt7Set', label: 'ALK ZN NI PLT 7 Set Current', dbColumn: 'ALK_ZN_NI_PLT_7_SetCurrent' },
      { id: 'alkZnNiPlt6Set', label: 'ALK ZN NI PLT 6 Set Current', dbColumn: 'ALK_ZN_NI_PLT_6_SetCurrent' },
      { id: 'alkZnNiPlt5Set', label: 'ALK ZN NI PLT 5 Set Current', dbColumn: 'ALK_ZN_NI_PLT_5_SetCurrent' },
      { id: 'alkZnNiPlt4Set', label: 'ALK ZN NI PLT 4 Set Current', dbColumn: 'ALK_ZN_NI_PLT_4_SetCurrent' },
      { id: 'alkZnNiPlt3Set', label: 'ALK ZN NI PLT 3 Set Current', dbColumn: 'ALK_ZN_NI_PLT_3_SetCurrent' },
      { id: 'alkZnNiPlt2Set', label: 'ALK ZN NI PLT 2 Set Current', dbColumn: 'ALK_ZN_NI_PLT_2_SetCurrent' },
      { id: 'alkZnNiPlt1Set', label: 'ALK ZN NI PLT 1 Set Current', dbColumn: 'ALK_ZN_NI_PLT_1_SetCurrent' },
      { id: 'anodicCleaningSet', label: 'Anodic Cleaning Set Current', dbColumn: 'ANODIC_CLEANING_SetCurrent' },
      { id: 'alkZnNiPlt8Act', label: 'ALK ZN NI PLT 8 Act Current', dbColumn: 'ALK_ZN_NI_PLT_8_ActCurrent' },
      { id: 'alkZnNiPlt7Act', label: 'ALK ZN NI PLT 7 Act Current', dbColumn: 'ALK_ZN_NI_PLT_7_ActCurrent' },
      { id: 'alkZnNiPlt6Act', label: 'ALK ZN NI PLT 6 Act Current', dbColumn: 'ALK_ZN_NI_PLT_6_ActCurrent' },
      { id: 'alkZnNiPlt5Act', label: 'ALK ZN NI PLT 5 Act Current', dbColumn: 'ALK_ZN_NI_PLT_5_ActCurrent' },
      { id: 'alkZnNiPlt4Act', label: 'ALK ZN NI PLT 4 Act Current', dbColumn: 'ALK_ZN_NI_PLT_4_ActCurrent' },
      { id: 'alkZnNiPlt3Act', label: 'ALK ZN NI PLT 3 Act Current', dbColumn: 'ALK_ZN_NI_PLT_3_ActCurrent' },
      // Real table's own column is "ALK_ZN_NI_PLT_2__ActCurrent" (double
      // underscore) — kept exactly as given, it names a real column.
      { id: 'alkZnNiPlt2Act', label: 'ALK ZN NI PLT 2 Act Current', dbColumn: 'ALK_ZN_NI_PLT_2__ActCurrent' },
      { id: 'alkZnNiPlt1Act', label: 'ALK ZN NI PLT 1 Act Current', dbColumn: 'ALK_ZN_NI_PLT_1_ActCurrent' },
      { id: 'anodicCleaningAct', label: 'Anodic Cleaning Act Current', dbColumn: 'ANODIC_CLEANING_ActCurrent' },
    ],
  },
  {
    id: 'temperature', label: 'Temperature', enabled: true,
    database: '', table: 'TrendTempData', timeColumn: 'LocalCol',
    parameters: [
      { id: 'acidPickling', label: 'Acid Pickling Act Temp', dbColumn: 'ACID_PICKLING_ActTemp' },
      { id: 'alkZnNiPlating14', label: 'ALK ZN NI Plating 1-4 Act Temp', dbColumn: 'ALK_ZN_NI_PLATING_1_4_ActTemp' },
      { id: 'alkZnNiPlating58', label: 'ALK ZN NI Plating 5-8 Act Temp', dbColumn: 'ALK_ZN_NI_PLATING_5_8_ActTemp' },
      { id: 'anodicCleaningTemp', label: 'Anodic Cleaning Act Temp', dbColumn: 'ANODIC_CLEANING_ActTemp' },
      { id: 'basketWash', label: 'Basket Wash Act Temp', dbColumn: 'BASKET_WASH_ActTemp' },
      { id: 'degreasing', label: 'Degreasing Act Temp', dbColumn: 'DEGREASING_ActTemp' },
      { id: 'dryer', label: 'Dryer Act Temp', dbColumn: 'DRYER_ActTemp' },
      { id: 'hotWaterRinse', label: 'Hot Water Rinse Act Temp', dbColumn: 'HOT_WATER_RINSE_ActTemp' },
      { id: 'hotWaterRinse2', label: 'Hot Water Rinse 2 Act Temp', dbColumn: 'HOT_WATER_RINSE_2_ActTemp' },
      { id: 'passivation1Silver', label: 'Passivation 1 (Silver) Act Temp', dbColumn: 'PASSIVATION_1_SILVER_ActTemp' },
      { id: 'passivation2Black', label: 'Passivation 2 (Black) Act Temp', dbColumn: 'PASSIVATION_2_BLACK_ActTemp' },
      { id: 'topCoat1', label: 'Top Coat 1 Act Temp', dbColumn: 'TOP_COAT_1_ActTemp' },
      { id: 'topCoat2', label: 'Top Coat 2 Act Temp', dbColumn: 'TOP_COAT_2_ActTemp' },
    ],
  },
  {
    id: 'ph', label: 'PH', enabled: false,
    database: '', table: '', timeColumn: 'LocalCol',
    parameters: [],
  },
];

export const genTrendParamId = () => `p_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
export const genTrendId = () => `trend_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// A bad TABLE or TIME COLUMN mapping is fatal for that one trend (no row at
// all to show without it); a bad PARAMETER column is just dropped by the
// backend and reported back here instead — same "required:"/"mapping:"-
// prefixed sentinel shape as config/partMaster.js's own friendlyMessage, so
// the raw SQL error text never has to reach this page either.
export function friendlyMessage(message, trend) {
  if (!message) return message;
  if (message.startsWith('mapping:')) {
    const col = message.slice('mapping:'.length);
    const p = (trend?.parameters || []).find(x => x.dbColumn === col);
    return p
      ? `Database column "${col}" (mapped to "${p.label}") was not found — fix this on Trend Config.`
      : `Database column "${col}" was not found — check the mapping on Trend Config.`;
  }
  return message;
}
