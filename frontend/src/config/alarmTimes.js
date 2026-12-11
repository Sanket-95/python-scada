// Alarm Time Settings' default row set — on request, restored as the
// one-time seed for userCfg.alarmTimeRows so the screen isn't empty on
// first load; the row set is still fully dynamic from there (+Add
// Parameter / × remove on any row, these defaults included) — see
// WagonScada3D.jsx's alarmTimeRows/handleSaveAlarmTimeRows and
// AlarmTimeSettingsPage.jsx.
export const ALARM_TIME_DEFAULT_ROWS = [
  { id: 'lift',         label: 'Lift' },
  { id: 'lower',        label: 'Lower' },
  { id: 'slowForward',  label: 'Slow Forward' },
  { id: 'slowBackward', label: 'Slow Backward' },
  { id: 'topDrip',      label: 'Top Drip Time' },
];
