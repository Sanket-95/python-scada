// Drip tray settings: one row per real configured station (DripTrayBypassPage.jsx's
// own `stations` prop, not a hardcoded count), each with a Bypass rotary
// switch and a Top Drip Time address+live-value field.
//
// Bypass is a switch — applied and persisted the moment it is turned,
// still local-only (an operator control, no live tag behind it):
//   { "3": "on" }      only stations switched ON are stored (off = default)
//
// Top Drip Time is no longer a locally-typed raw value — it's a configurable
// address+type field, same technique as TemperatureSettingsPage.jsx,
// persisted in userCfg.settingsFieldAddresses/settingsFieldTypes under
// pageId 'drip-tray-bypass' (see DripTrayBypassPage.jsx).

const BYPASS_KEY = 'scada_drip_tray_bypass_v1';

export function loadDripBypass() {
  try {
    const parsed = JSON.parse(localStorage.getItem(BYPASS_KEY));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch {}
  return {};
}

export function saveDripBypass(bypass) {
  localStorage.setItem(BYPASS_KEY, JSON.stringify(bypass));
}
