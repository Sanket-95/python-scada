// Drip Tray Bypass panel: rows are the real configured station list from
// Mimic Page Configuration (DripTrayBypassPage.jsx's own `stations` prop)
// PLUS any extra custom rows added here (userCfg.dripTrayExtraRows,
// default none — on request, "rest of stations can add or remove option
// here"). The Mimic-sourced rows themselves aren't removable from this
// screen — same "config pages configure, this page just shows it" split
// every other Mimic-sourced row list in this app follows. Columns are
// fully configurable (userCfg.dripTrayColumns, on request "add input read
// write or button indicator rotary switch") — the defaults below
// reproduce the screen's original fixed structure (BYPASS rotary + TOP
// DRIP TIME input) so nothing changes on first load.

// kind: 'input' (plain PLC read, address+type+live-value — what Top Drip
// Time already was), 'button' (one-shot write), 'indicator' (status
// light, optionally read/write), 'rotary' (2-position switch; address
// optional — configured, it reads/writes live like a 'radio' column;
// unconfigured, it's a plain local toggle, same as Bypass always was).
export const DEFAULT_DRIP_TRAY_COLUMNS = [
  { id: 'bypass', label: 'BYPASS', kind: 'rotary', leftLabel: 'OFF', rightLabel: 'ON' },
  { id: 'topDripTime', label: 'TOP DRIP TIME', kind: 'input' },
];

// Rotary-column switch positions for a row with no PLC address configured
// — purely local operator state, keyed by row id then column id, same
// optional-address-with-local-fallback shape as SprayPumpPage.jsx's own
// rotary columns use.
const KEY = 'scada_drip_tray_switches_v1';

export function loadDripTraySwitches(rowIds, columns) {
  let stored = {};
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) stored = parsed;
  } catch {}
  const rotaryCols = columns.filter(c => c.kind === 'rotary');
  return Object.fromEntries(rowIds.map(rowId => {
    const s = stored[rowId] || {};
    const byCol = {};
    rotaryCols.forEach(c => { byCol[c.id] = s[c.id] === 'right' ? 'right' : 'left'; });
    return [rowId, byCol];
  }));
}

export function saveDripTraySwitches(switches) {
  localStorage.setItem(KEY, JSON.stringify(switches));
}
