// Every selectable page in the app, in one place. Two things read this:
//   1. The App Builder screen — lists every page here with a checkbox.
//   2. The sidebar NAV and the Settings hub — hide whatever's unchecked.
// This is also exactly what "which pages does this customer's build ship
// with" is decided from: the same selection that filters the live sidebar is
// what gets bundled into a generated exe (see AppBuilderPage.jsx).
//
// Ids are namespaced by which system they belong to:
//   'nav:<id>'      an entry in the sidebar's NAV array (WagonScada3D.jsx)
//   'settings:<id>' a page in the Settings hub (settingsPages.js)
// A page's own id (after the prefix) matches the id used in that system, so
// filtering is a straight lookup — no separate mapping table to keep in sync.

export const PAGE_CATALOG = [
  {
    group: 'VIEWS',
    pages: [
      { id: 'nav:3d', label: '3D View' },
      { id: 'nav:2d', label: '2D View' },
      { id: 'nav:settings', label: 'Settings (menu)' },
    ],
  },
  {
    // Renamed from 'MONITOR' on request — same group, same pages, just a
    // different label (both here and the sidebar's own NAV separator in
    // WagonScada3D.jsx must stay in sync, same as any other sep label).
    group: 'CONFIGS',
    pages: [
      { id: 'nav:station-info', label: 'StationWise Info' },
      // Part Master (PartMasterPage.jsx) is a CHILD of this page — reachable
      // only via its own "Part Master" button, no sidebar entry or
      // checkbox of its own (on request: one checkbox should build both).
      // Unchecking 'nav:next-load-entry' already removes both from a
      // generated exe: the sidebar item disappears (filterNav), so there's
      // no way in to click that button at all. Don't add a separate
      // 'nav:part-master' entry here — that would let it be selected
      // independently, which breaks this intentional parent/child shape.
      { id: 'nav:next-load-entry', label: 'Next Load Entry' },
      // Independently selectable, same reasoning as Part Master Config /
      // Trend Config — a normal config screen, not reachable only through
      // another page's own button.
      { id: 'nav:next-load-config', label: 'Next Load Config' },
      { id: 'nav:tags', label: 'Tag Monitor' },
      // Independently selectable (unlike Part Master's own display page
      // above) — this is a normal config screen, same as any CONFIGURE
      // page, just grouped under CONFIGS since it's Part Master's own
      // settings. Maps PartMasterPage.jsx's fields to real DB columns; see
      // PartMasterConfigPage.jsx's header comment for the full picture.
      { id: 'nav:part-master-config', label: 'Part Master Config' },
      { id: 'nav:trend', label: 'Trend' },
      // Independently selectable, same reasoning as Part Master Config
      // above — a normal config screen, not reachable only through
      // another page's own button.
      { id: 'nav:trend-config', label: 'Trend Config' },
      // Independently selectable, same reasoning as Trend Config above —
      // config surface only right now (which tables the eventual GET/PUT
      // data logger will write to), no event-logging code behind it yet.
      { id: 'nav:datalogger-config', label: 'Data Logger Config' },
    ],
  },
  {
    group: 'CONFIGURE',
    pages: [
      { id: 'nav:config', label: 'Configuration' },
      { id: 'nav:tags-config', label: 'Tank Tags' },
      { id: 'nav:wagon-tags', label: 'Wagon Tags' },
      { id: 'nav:station-cols', label: 'Col. Config' },
      { id: 'nav:station-names', label: 'Stn. Names' },
      { id: 'nav:tank-partitions', label: 'Tank Partitions' },
      { id: 'nav:cross-trolley', label: 'Cross Trolley' },
      { id: 'nav:general-config', label: 'General Config' },
    ],
  },
  {
    group: 'DIAGNOSTICS',
    pages: [
      { id: 'nav:plc-test', label: 'PLC Connection Test' },
      { id: 'nav:db-test', label: 'Database Connection Test' },
    ],
  },
  {
    group: 'SETTINGS — PLANT IO STATUS',
    pages: [
      { id: 'settings:io-status', label: 'Input Output Status' },
      { id: 'settings:prerequisite', label: 'Prerequisite' },
    ],
  },
  {
    group: 'SETTINGS — SET POINTS',
    pages: [
      { id: 'settings:temperature', label: 'Temperature' },
      { id: 'settings:alarm-time', label: 'Alarm Time' },
      { id: 'settings:spray-pump', label: 'Spray Pump' },
      { id: 'settings:drip-tray-bypass', label: 'Drip Tray Bypass and Settable Drip Time' },
      { id: 'settings:dunking', label: 'Dunking' },
      { id: 'settings:program-selection', label: 'Program Selection' },
    ],
  },
]

export const ALL_PAGE_IDS = PAGE_CATALOG.flatMap(g => g.pages.map(p => p.id))
