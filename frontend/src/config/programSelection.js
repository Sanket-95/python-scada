// Program Selection screen fields. Each is a single address+type+live-value
// field (not per-station/per-wagon) — same technique as
// TemperatureSettingsPage.jsx, persisted in userCfg.settingsFieldAddresses/
// settingsFieldTypes under pageId 'program-selection', keyed by the fixed
// synthetic entity id 'global' since there's only ever one of each
// (see ProgramSelectionPage.jsx).

export const PROGRAM_FIELDS = [
  { id: 'selected', label: 'Program Selection' },
  { id: 'running',  label: 'Program Running' },
];

export const PROGRAM_ENTITY_ID = 'global';
