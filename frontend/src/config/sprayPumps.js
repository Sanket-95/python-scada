// Spray Pump panel: both the pump list (rows) and the field-column set are
// now fully configurable (on request, same +Add/x-remove treatment every
// other dynamic Settings screen already has) — userCfg.sprayPumps /
// userCfg.sprayPumpColumns. The defaults below reproduce the screen's
// original fixed structure (2 pumps, MAN/AUTO + MANUAL OFF/ON rotaries,
// HEALTHY/SCRUBBER HEALTHY/OUTPUT STATUS indicators) so nothing changes on
// first load — these only diverge once the user actually adds/removes
// something (see SprayPumpPage.jsx).

export const DEFAULT_PUMPS = [
  { id: 'pump1', label: 'Spray Pump 1', station: '37' },
  { id: 'pump2', label: 'Spray Pump 2', station: '60' },
];

// kind: 'rotary' (local on/off toggle, no PLC address at all — an operator
// control, same as every rotary switch elsewhere in this app) or
// 'indicator' (PLC address+type-backed StatusLed, same technique
// TemperatureSettingsPage.jsx's fields use, persisted in
// userCfg.settingsFieldAddresses/settingsFieldTypes under pageId
// 'spray-pump', fieldId = column id).
export const DEFAULT_SPRAY_PUMP_COLUMNS = [
  { id: 'mode', label: 'MAN / AUTO', kind: 'rotary', leftLabel: 'MAN', rightLabel: 'AUTO' },
  { id: 'manual', label: 'MANUAL OFF / ON', kind: 'rotary', leftLabel: 'OFF', rightLabel: 'ON' },
  { id: 'healthy', label: 'HEALTHY', kind: 'indicator' },
  { id: 'scrubberHealthy', label: 'SCRUBBER HEALTHY', kind: 'indicator' },
  { id: 'outputStatus', label: 'OUTPUT STATUS', kind: 'indicator' },
];

// Shared with every other screen that has status LEDs; re-exported so this
// module's public surface is unchanged.
export { ledState } from './ledState';

// Rotary-column switch positions, keyed by pump id then column id — purely
// local operator state (Gotcha #1 doesn't apply: there's no PLC tag behind
// a rotary column at all, nothing for plc_publisher.py/an exe to seed).
// 'left' is always the safe default for a pump/column pair never flipped.
const KEY = 'scada_spray_pump_switches_v1';

export function loadSprayPumpSwitches(pumps, columns) {
  let stored = {};
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) stored = parsed;
  } catch {}
  const rotaryCols = columns.filter(c => c.kind === 'rotary');
  return Object.fromEntries(pumps.map(p => {
    const s = stored[p.id] || {};
    const byCol = {};
    rotaryCols.forEach(c => { byCol[c.id] = s[c.id] === 'right' ? 'right' : 'left'; });
    return [p.id, byCol];
  }));
}

export function saveSprayPumpSwitches(switches) {
  localStorage.setItem(KEY, JSON.stringify(switches));
}
