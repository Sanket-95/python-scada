// Alarm time settings: one row per alarm-time kind, one column per
// configured wagon (WagonScada3D.jsx's pageContext.wagons — not a hardcoded
// wagon count). Each cell is a PLC address (+ one data type per row), with a
// live value read the same way TemperatureSettingsPage.jsx's fields are —
// see AlarmTimeSettingsPage.jsx. Persisted in userCfg.settingsFieldAddresses/
// settingsFieldTypes under pageId 'alarm-time', so it survives Master
// Config export/import and a generated exe (Gotcha #1) — this file no
// longer touches localStorage at all.

export const ALARM_TIME_ROWS = [
  { id: 'lift',         label: 'Lift' },
  { id: 'lower',        label: 'Lower' },
  { id: 'slowForward',  label: 'Slow Forward' },
  { id: 'slowBackward', label: 'Slow Backward' },
  { id: 'topDrip',      label: 'Top Drip Time' },
];
