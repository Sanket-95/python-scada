// Spray pump panel: which pumps exist, and where the two rotary-switch
// positions are kept.
//
// Each pump's Healthy/Scrubber Healthy/Output Status tag is no longer
// hardcoded here — it's a configurable address+type field, same technique
// as TemperatureSettingsPage.jsx, persisted in userCfg.settingsFieldAddresses/
// settingsFieldTypes under pageId 'spray-pump' (see SprayPumpPage.jsx).

export const SPRAY_PUMPS = [
  { id: 'pump1', label: 'Spray Pump 1', station: 37 },
  { id: 'pump2', label: 'Spray Pump 2', station: 60 },
];

// Shared with every other screen that has status LEDs; re-exported so this
// module's public surface is unchanged.
export { ledState } from './ledState';

// Switch positions. Defaults are the safe ones: manual mode, manual output off.
//   mode:   'man' | 'auto'     manual: 'off' | 'on'
export const DEFAULT_SWITCHES = { mode: 'man', manual: 'off' };

const KEY = 'scada_spray_pump_switches_v1';

export function loadSprayPumpSwitches() {
  let stored = {};
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) stored = parsed;
  } catch {}
  return Object.fromEntries(SPRAY_PUMPS.map(p => {
    const s = stored[p.id] || {};
    return [p.id, {
      mode:   s.mode === 'auto' ? 'auto' : DEFAULT_SWITCHES.mode,
      manual: s.manual === 'on' ? 'on' : DEFAULT_SWITCHES.manual,
    }];
  }));
}

export function saveSprayPumpSwitches(switches) {
  localStorage.setItem(KEY, JSON.stringify(switches));
}
