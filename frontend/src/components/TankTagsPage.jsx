import { useState, useMemo } from 'react';
import {
  getTankIdsByLine, TAG_DATA_TYPES, MASTER_ENTITIES, stationHasEntity, setStationEntity,
  findStationParamEntry, setStationParamAddress, setStationParamType,
} from '../config/tagConfig';
import ExcelTagImportModal from './ExcelTagImportModal';
import { downloadSampleExcelTemplate } from '../utils/excelSample';

// The one kind each master entity's new address-entry box provisions (on
// request) — Rectifier bundles 3 kinds when checked (see MASTER_ENTITIES),
// but only its primary one, Actual Current, gets a dedicated address box
// here; Calculated Current/Set Current still only via "+ Add Parameter" on
// Station Info — Name Configuration.
const PRIMARY_KIND_BY_ENTITY = { temperature: 'Actual Temperature', rectifier: 'Actual Current', ph: 'Actual PH' };

// Covers every column this page has (on request, "as per page structure") —
// matches ExcelTagImportModal.jsx's FIELDS order left to right, 18 example
// rows across 2 lines so the import's Line Number -> tank-order assignment
// is obvious from the file itself, not just explained in prose.
const SAMPLE_HEADERS = [
  'Tag Name', 'Label', 'Color', 'Load At Station', 'Type', 'Load Number',
  'Temperature', 'Rectifier', 'PH',
  'Actual Temp Address', 'Actual Temp Type', 'Actual Current Address', 'Actual Current Type',
  'Actual PH Address', 'Actual PH Type',
  'Lower Temp Range', 'Below Temp Range', 'Higher Temp Range', 'Above Temp Range', 'Line Number',
];
const SAMPLE_ROWS = [
  ['TANK_001_LOAD', 'Zincate 1',            '1565C0', 'D100', 'bool', 'D500', 'Yes', 'No',  'No',  'D700', 'int16', '',      '',       '',      '',       '20', 'E53935', '80', 'FB8C00', '1'],
  ['TANK_002_LOAD', 'Zincate Stripping',    '2E7D32', 'D102', 'bool', 'D501', 'No',  'No',  'No',  '',     '',      '',      '',       '',      '',       '',   '',       '',   '',       '1'],
  ['TANK_003_LOAD', 'Zincate 2',            '1565C0', 'D104', 'bool', 'D502', 'Yes', 'No',  'No',  'D702', 'int16', '',      '',       '',      '',       '20', 'E53935', '80', 'FB8C00', '1'],
  ['TANK_004_LOAD', 'EN Strike 1',          'E65100', 'D106', 'bool', 'D503', 'Yes', 'Yes', 'No',  'D704', 'int16', 'D750',  'float32', '',     '',       '25', 'E53935', '70', 'FB8C00', '1'],
  ['TANK_005_LOAD', 'EN Strike 2',          'E65100', 'D108', 'bool', 'D504', 'Yes', 'Yes', 'No',  'D706', 'int16', 'D752',  'float32', '',     '',       '25', 'E53935', '70', 'FB8C00', '1'],
  ['TANK_006_LOAD', 'Nickel Plating 1',     '6A1B9A', 'D110', 'bool', 'D505', 'Yes', 'Yes', 'No',  'D708', 'int16', 'D754',  'float32', '',     '',       '30', 'E53935', '65', 'FB8C00', '1'],
  ['TANK_007_LOAD', 'Nickel Plating 2',     '6A1B9A', 'D112', 'bool', 'D506', 'Yes', 'Yes', 'No',  'D710', 'int16', 'D756',  'float32', '',     '',       '30', 'E53935', '65', 'FB8C00', '1'],
  ['TANK_008_LOAD', 'Nickel Plating 3',     '6A1B9A', 'D114', 'bool', 'D507', 'Yes', 'Yes', 'No',  'D712', 'int16', 'D758',  'float32', '',     '',       '30', 'E53935', '65', 'FB8C00', '1'],
  ['TANK_009_LOAD', 'Nickel Plating 4',     '6A1B9A', 'D116', 'bool', 'D508', 'Yes', 'Yes', 'No',  'D714', 'int16', 'D760',  'float32', '',     '',       '30', 'E53935', '65', 'FB8C00', '1'],
  ['TANK_010_LOAD', 'Zinc-Cobalt Plating 1','00838F', 'D200', 'bool', 'D600', 'Yes', 'Yes', 'Yes', 'D716', 'int16', 'D762',  'float32', 'D800', 'int16',  '28', 'E53935', '60', 'FB8C00', '2'],
  ['TANK_011_LOAD', 'Zinc-Cobalt Plating 2','00838F', 'D202', 'bool', 'D601', 'Yes', 'Yes', 'Yes', 'D718', 'int16', 'D764',  'float32', 'D802', 'int16',  '28', 'E53935', '60', 'FB8C00', '2'],
  ['TANK_012_LOAD', 'Zinc-Cobalt Plating 3','00838F', 'D204', 'bool', 'D602', 'Yes', 'Yes', 'Yes', 'D720', 'int16', 'D766',  'float32', 'D804', 'int16',  '28', 'E53935', '60', 'FB8C00', '2'],
  ['TANK_013_LOAD', 'Zinc-Cobalt Plating 4','00838F', 'D206', 'bool', 'D603', 'Yes', 'Yes', 'Yes', 'D722', 'int16', 'D768',  'float32', 'D806', 'int16',  '28', 'E53935', '60', 'FB8C00', '2'],
  ['TANK_014_LOAD', 'Zinc-Cobalt Plating 5','00838F', 'D208', 'bool', 'D604', 'Yes', 'Yes', 'Yes', 'D724', 'int16', 'D770',  'float32', 'D808', 'int16',  '28', 'E53935', '60', 'FB8C00', '2'],
  ['TANK_015_LOAD', 'Zinc-Cobalt Plating 6','00838F', 'D210', 'bool', 'D605', 'Yes', 'Yes', 'Yes', 'D726', 'int16', 'D772',  'float32', 'D810', 'int16',  '28', 'E53935', '60', 'FB8C00', '2'],
  ['TANK_016_LOAD', 'Black Passivation',    '424242', 'D212', 'bool', 'D606', 'No',  'No',  'No',  '',     '',      '',      '',       '',      '',       '',   '',       '',   '',       '2'],
  ['TANK_017_LOAD', 'Post Dip',             '424242', 'D214', 'bool', 'D607', 'No',  'No',  'No',  '',     '',      '',      '',       '',      '',       '',   '',       '',   '',       '2'],
  ['TANK_018_LOAD', 'Rack Stripping',       '424242', 'D216', 'bool', 'D608', 'No',  'No',  'No',  '',     '',      '',      '',       '',      '',       '',   '',       '',   '',       '2'],
];

// Random tank color — on request, kept to the SAME brightness/saturation
// range the built-in cycling palette already uses (roughly 30-47%
// lightness, 55-75% saturation), never dark: a near-black tank would hide
// the load rendered inside it. Plain HSL->hex, no library.
function randomTankColor() {
  const h = Math.floor(Math.random() * 360);
  const s = 55 + Math.random() * 20;
  const l = 32 + Math.random() * 15;
  const c = (1 - Math.abs(2 * l / 100 - 1)) * (s / 100);
  const x = c * (1 - Math.abs((h / 60) % 2 - 1));
  const m = l / 100 - c / 2;
  const [r1, g1, b1] =
    h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] :
    h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  const to255 = v => Math.round((v + m) * 255);
  const hex = v => v.toString(16).padStart(2, '0');
  return `#${hex(to255(r1))}${hex(to255(g1))}${hex(to255(b1))}`;
}

// Column-header "common value" box — type a value, blur/Enter applies it to
// EVERY tank's own field in one shot, same "common set" role the COLOR
// column's 🎨 picker plays, just for a plain number instead of a color.
function CommonValueBox({ onApply, placeholder }) {
  const [value, setValue] = useState('');
  const commit = () => {
    if (value.trim() === '') return;
    onApply(value.trim());
  };
  return (
    <input
      type="number" value={value} placeholder={placeholder}
      onChange={e => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()}
      style={{
        width: 64, boxSizing: 'border-box', padding: '3px 5px', fontSize: 10.5, fontWeight: 600,
        fontFamily: 'inherit', textAlign: 'center', outline: 'none', borderRadius: 4,
        background: '#FFFFFF', color: '#3A4F6A', border: '1px solid #C4C8D4',
      }}
    />
  );
}

// Tiny "clear this column for every tank" button — on request, each tag
// column header gets one. Confirms first since it wipes every row at once
// (unlike a single row's own × button elsewhere on this page).
function ClearColBtn({ onClear, label }) {
  return (
    <button
      onClick={() => { if (window.confirm(`Clear ${label} for every tank?`)) onClear(); }}
      title={`Clear ${label} for every tank`}
      style={{
        width: 14, height: 14, borderRadius: '50%', border: 'none',
        background: '#C4C8D4', color: '#FFFFFF', fontSize: 9, fontWeight: 700, cursor: 'pointer',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, lineHeight: 1, flexShrink: 0,
      }}
    >✕</button>
  );
}

// Column-header data-type picker — ONE shared type for every tank's tag in
// that column, replacing a per-row dropdown (on request, same "one type for
// everyone" shape Temperature Settings/Column Config's custom columns
// already use, so LOAD AT STATION and LOAD NUMBER behave consistently with
// the rest of the app instead of allowing silently-mismatched per-tank types).
function HeaderTypeSelect({ value, onApply, title }) {
  return (
    <select
      value={value}
      onChange={e => onApply(e.target.value)}
      title={title}
      style={{
        width: '100%', boxSizing: 'border-box', padding: '3px 4px', fontSize: 10, fontWeight: 600,
        fontFamily: 'inherit', textAlign: 'center', outline: 'none', borderRadius: 4, cursor: 'pointer',
        background: '#FFFFFF', color: '#3A4F6A', border: '1px solid #C4C8D4',
      }}
    >
      {TAG_DATA_TYPES.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
    </select>
  );
}

// Dedicated address+type entry box for the 3 most common parameter kinds
// (on request) — opened from a small "⚙ Configure" button under each of the
// TEMPERATURE/RECTIFIER/PH header checkboxes, all 3 opening this same box.
// Only lists stations that have at least one of the 3 entities checked;
// within a row, only the kinds THAT station actually has checked get a real
// input — every other cell renders as a plain gray disabled box, so this
// never silently creates a parameter entry for an entity that isn't
// checked (setStationParamAddress/setStationParamType would otherwise do
// exactly that — same risk as the header type-select below, guarded the
// same way). Auto-saves on close — no separate Save button, per request.
function ParamAddressModal({ tankTags, paramsDraft, onClose }) {
  const [local, setLocal] = useState(() => JSON.parse(JSON.stringify(paramsDraft)));

  const rows = useMemo(() => Object.keys(tankTags)
    .map(Number).filter(Number.isFinite).sort((a, b) => a - b).map(String)
    .filter(id => MASTER_ENTITIES.some(e => stationHasEntity(local, id, e)))
  , [tankTags, local]);

  const commonType = kind => {
    for (const id of rows) {
      const found = findStationParamEntry(local, id, kind);
      if (found?.entry?.type) return found.entry.type;
    }
    return 'float32';
  };

  const applyTypeToAll = (entity, kind, type) => {
    setLocal(prev => {
      let next = prev;
      rows.forEach(id => { if (stationHasEntity(next, id, entity)) next = setStationParamType(next, id, kind, type); });
      return next;
    });
  };

  return (
    <div style={{
      position: 'fixed', inset: 0, background: 'rgba(10,20,34,0.55)', zIndex: 300,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
    }}>
      <div style={{
        background: '#FFFFFF', borderRadius: 10, width: 760, maxWidth: '94vw', maxHeight: '86vh',
        overflow: 'hidden', display: 'flex', flexDirection: 'column',
        fontFamily: "'Segoe UI', system-ui, monospace", boxShadow: '0 12px 40px rgba(0,0,0,0.35)',
      }}>
        <div style={{
          background: '#E8EBF4', borderBottom: '3px solid #1565C0', padding: '14px 24px',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        }}>
          <div>
            <div style={{ fontSize: 11, color: '#1565C0', letterSpacing: 2, fontWeight: 700 }}>CONFIGURE PARAMETERS</div>
            <div style={{ fontSize: 16, fontWeight: 700, color: '#1A2035', marginTop: 2 }}>
              Actual Temperature / Actual Current / Actual PH — only checked stations shown
            </div>
          </div>
          <button onClick={() => onClose(local)} style={{
            padding: '8px 18px', fontSize: 12.5, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
            background: '#1565C0', border: 'none', color: '#FFFFFF', borderRadius: 6,
          }}>✔ Done</button>
        </div>
        <div style={{ flex: 1, overflow: 'auto', padding: '16px 24px' }}>
          {rows.length === 0 ? (
            <div style={{ fontSize: 12.5, color: '#8090A8', fontStyle: 'italic' }}>
              No station has Temperature, Rectifier, or PH checked yet — check one on the main grid first.
            </div>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ background: '#E8EBF4' }}>
                  <th style={{
                    padding: '8px 12px', textAlign: 'left', fontSize: 9, fontWeight: 700, color: '#8090A8',
                    letterSpacing: 1.5, borderBottom: '1px solid #C4C8D4',
                  }}>STATION NAME</th>
                  {MASTER_ENTITIES.map(entity => {
                    const kind = PRIMARY_KIND_BY_ENTITY[entity.id];
                    return (
                      <th key={entity.id} style={{
                        padding: '8px 12px', textAlign: 'left', fontSize: 9, fontWeight: 700, color: '#8090A8',
                        letterSpacing: 1.5, borderBottom: '1px solid #C4C8D4', width: 190,
                      }}>
                        <span style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                          <span>{kind.toUpperCase()}</span>
                          <HeaderTypeSelect
                            value={commonType(kind)}
                            onApply={v => applyTypeToAll(entity, kind, v)}
                            title={`Data type for every checked station's ${kind} tag`}
                          />
                        </span>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {rows.map((id, i) => (
                  <tr key={id} style={{ background: i % 2 === 0 ? '#F4F5FA' : '#FFFFFF' }}>
                    <td style={{
                      padding: '6px 12px', borderBottom: '1px solid #C4C8D444',
                      fontSize: 13, fontWeight: 600, color: '#1A2035',
                    }}>
                      {tankTags[id]?.label || `Station ${id}`}
                    </td>
                    {MASTER_ENTITIES.map(entity => {
                      const kind = PRIMARY_KIND_BY_ENTITY[entity.id];
                      const has = stationHasEntity(local, id, entity);
                      const addr = findStationParamEntry(local, id, kind)?.entry?.address || '';
                      return (
                        <td key={entity.id} style={{ padding: '6px 12px', borderBottom: '1px solid #C4C8D444' }}>
                          <input
                            value={addr}
                            disabled={!has}
                            placeholder={has ? 'e.g. D200' : ''}
                            onChange={e => setLocal(prev => setStationParamAddress(prev, id, kind, e.target.value))}
                            style={{
                              width: '100%', boxSizing: 'border-box', padding: '5px 8px', fontSize: 12,
                              fontFamily: 'monospace', borderRadius: 4, outline: 'none',
                              border: `1.5px solid ${has ? '#C4C8D4' : '#DDE1E8'}`,
                              background: has ? '#FFFFFF' : '#ECEEF2',
                              color: has ? '#1A2035' : '#B0B6C0',
                            }}
                          />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Semi-dark config theme (same as ConfigPanel) ──────────────────────────────
const T = {
  pageBg:    '#F0F2F6',
  panelBg:   '#FFFFFF',
  cardBg:    '#F4F5FA',
  cardHdr:   '#E8EBF4',
  inputBg:   '#FFFFFF',
  inputText: '#1A2035',
  border:    '#C4C8D4',
  yellow:    '#1565C0',
  accent:    '#1565C0',
  ok:        '#2E7D32',
  textWhite: '#1A2035',
  textLt:    '#3A4F6A',
  textDim:   '#8090A8',
};

const TYPE_COL = { barrel: '#4DBAFF', basket: '#30D878', rack: '#FFB300' };
const ENTITY_BY_LABEL = Object.fromEntries(MASTER_ENTITIES.map(e => [e.label, e]));

// First 4 columns (TANK #, COLOR, TAG NAME, LABEL) stay fixed in place while
// everything after them scrolls horizontally (on request — with LOAD AT
// STATION/LOAD NUMBER added, the full header row no longer fit and wasn't
// readable). Needs FIXED pixel widths (not 'auto') so each sticky column's
// left offset is predictable.
const STICKY_WIDTHS = [72, 84, 140, 140];
const STICKY_LEFT = STICKY_WIDTHS.map((_, i) => STICKY_WIDTHS.slice(0, i).reduce((a, b) => a + b, 0));

export default function TankTagsPage({
  userCfg, tankTags, stationParams = {}, onSave, onSaveStationParams,
  stationLoadNumbers = {}, loadNumberType, onSaveLoadNumbers, onSaveLoadNumberType,
  onBack,
}) {
  const [draft, setDraft] = useState(() => JSON.parse(JSON.stringify(tankTags)));
  const [showImport, setShowImport] = useState(false);
  const [importedCount, setImportedCount] = useState(null);
  const [showParamModal, setShowParamModal] = useState(false);

  const setTag = (id, field, val) =>
    setDraft(d => ({ ...d, [id]: { ...d[id], [field]: val } }));

  // ── LOAD AT STATION's shared data type ──────────────────────────────────
  // One type for every tank's load-presence tag (removed the old per-row
  // dropdown, on request — same "one header control, applies to all" shape
  // as setAllColors/setAllField below). Reflects whatever's actually saved
  // right now (first tank found with a type set), so once applied it always
  // shows the true current shared value, not just a one-time default.
  const commonLoadAtStationType = useMemo(() => {
    const found = Object.values(draft).find(t => t?.type);
    return found?.type || 'bool';
  }, [draft]);

  // Array fill for LOAD AT STATION — same "type a start address, Fill
  // assigns every tank sequentially" functionality as Load Number (on
  // request), just writing into each tank's own `address` field instead of
  // a separate draft object.
  const [loadAtStationArrayStart, setLoadAtStationArrayStart] = useState('');
  const [loadAtStationArrayError, setLoadAtStationArrayError] = useState('');
  const fillLoadAtStationArray = () => {
    const m = loadAtStationArrayStart.trim().match(/^([A-Za-z]+)(\d+)$/);
    if (!m) {
      setLoadAtStationArrayError('Start address must be letters followed by a number, e.g. D100');
      return;
    }
    setLoadAtStationArrayError('');
    const [, prefix, digits] = m;
    const width = digits.length;
    const base = parseInt(digits, 10);
    const total = Object.keys(draft).length;
    setDraft(d => {
      const next = { ...d };
      for (let i = 0; i < total; i++) {
        const id = String(i + 1);
        next[id] = { ...next[id], address: `${prefix}${String(base + i).padStart(width, '0')}` };
      }
      return next;
    });
  };

  // ── Load Number — moved here from Station Info — Name Configuration (on
  // request, right after LOAD AT STATION) — one dedicated tag per station,
  // address + a single type shared by every station, same
  // userCfg.stationLoadNumbers/stationLoadNumberType Station Info Column
  // Config's own read-only Load No Tag column/header still mirror; moving
  // the EDITING here doesn't require any backend change — same storage key.
  const [loadNumberDraft, setLoadNumberDraft] = useState(() => ({ ...stationLoadNumbers }));
  const setLoadNumber = (id, val) => setLoadNumberDraft(p => ({ ...p, [id]: val }));
  const [loadNumberTypeDraft, setLoadNumberTypeDraft] = useState(loadNumberType || 'int16');

  // Array fill: given a start address like "D500", auto-fills every
  // station's Load Number sequentially (station 1 -> D500, station 2 ->
  // D501, ...), preserving zero-padding if the start address has any.
  const [loadNumArrayStart, setLoadNumArrayStart] = useState('');
  const [loadNumArrayError, setLoadNumArrayError] = useState('');
  const fillLoadNumberArray = () => {
    const m = loadNumArrayStart.trim().match(/^([A-Za-z]+)(\d+)$/);
    if (!m) {
      setLoadNumArrayError('Start address must be letters followed by a number, e.g. D500');
      return;
    }
    setLoadNumArrayError('');
    const [, prefix, digits] = m;
    const width = digits.length;
    const base = parseInt(digits, 10);
    const total = Object.keys(draft).length;
    const next = {};
    for (let i = 0; i < total; i++) {
      next[String(i + 1)] = `${prefix}${String(base + i).padStart(width, '0')}`;
    }
    setLoadNumberDraft(next);
  };

  // ── Master entity checkboxes (Temperature/Rectifier/PH) ─────────────────
  // The master definition of "this tank has X" — on request, replacing the
  // confusing STATION INFO — NAME CONFIGURATION "+ Add Parameter" dropdown
  // as the PRIMARY way to turn these on (that page's dropdown stays as a
  // fallback for anything unusual, e.g. a 2nd Actual Temperature entry on
  // one station — both edit the exact same userCfg.stationParams, so they
  // can never disagree). Checking a box just adds/removes that entity's
  // PARAM_KINDS entry/entries (see MASTER_ENTITIES/stationHasEntity/
  // setStationEntity, tagConfig.js) for that tank — every downstream
  // consumer (Temperature Settings screen, Column Config's param-kind
  // columns, Station Info, hover tooltips) already keys off whether that
  // entry exists, so this page checking/unchecking a box is all it takes to
  // populate or clear them everywhere else in the app.
  const [paramsDraft, setParamsDraft] = useState(() => JSON.parse(JSON.stringify(stationParams)));

  const toggleEntity = (id, entity) => {
    const checked = !stationHasEntity(paramsDraft, id, entity);
    setParamsDraft(prev => setStationEntity(prev, id, entity, checked));
  };

  // Header "check/uncheck all" — operates across EVERY tank on the page,
  // same scope as the COLOR column's own "apply to all" (not just the line
  // group it's clicked from).
  const allHaveEntity = entity => Object.keys(draft).every(id => stationHasEntity(paramsDraft, id, entity));
  const setAllEntity = (entity, checked) => {
    setParamsDraft(prev => {
      let next = prev;
      Object.keys(draft).forEach(id => { next = setStationEntity(next, id, entity, checked); });
      return next;
    });
  };

  // Bulk color actions — "apply to all" (the COLOR column header's own
  // picker) and "randomize all" both operate across EVERY tank on the
  // page, not just the line group they're clicked from (there's one
  // <table> per line, but conceptually one COLOR column for the whole
  // page, per request).
  const setAllColors = color =>
    setDraft(d => Object.fromEntries(Object.entries(d).map(([id, tag]) => [id, { ...tag, color }])));
  const randomizeAllColors = () =>
    setDraft(d => Object.fromEntries(Object.entries(d).map(([id, tag]) => [id, { ...tag, color: randomTankColor() }])));

  // Same "apply to every tank" role as setAllColors, generalized for any
  // plain field — backs the LOWER/HIGHER TEMP RANGE columns' header boxes.
  const setAllField = (field, value) =>
    setDraft(d => Object.fromEntries(Object.entries(d).map(([id, tag]) => [id, { ...tag, [field]: value }])));

  // Merge an Excel import's patches into their own drafts — only the fields
  // that were actually mapped+non-empty for each tank, leaving everything
  // else (including fields the user already hand-edited) untouched. Three
  // separate patches land in three different state slices (see
  // ExcelTagImportModal.jsx's build()): tankPatch -> draft, loadNumberPatch
  // -> loadNumberDraft, entityPatch -> paramsDraft (via setStationEntity).
  const applyImport = ({ tankPatch, loadNumberPatch, entityPatch, paramPatch }) => {
    setDraft(d => {
      const next = { ...d };
      Object.entries(tankPatch).forEach(([tankId, update]) => {
        next[tankId] = { ...next[tankId], ...update };
      });
      return next;
    });
    if (Object.keys(loadNumberPatch).length > 0) {
      setLoadNumberDraft(p => ({ ...p, ...loadNumberPatch }));
    }
    if (Object.keys(entityPatch).length > 0 || Object.keys(paramPatch || {}).length > 0) {
      setParamsDraft(prev => {
        let next = prev;
        // Entity checkboxes first — so a kind's entry (and thus the rest of
        // that entity's kinds, for RECTIFIER's 3-kind bundle) exists before
        // paramPatch below addresses/types it; an imported Actual Temp/
        // Current/PH address always implies its checkbox too, so it's
        // never a "ghost" address with no box shown on the main grid.
        Object.entries(entityPatch).forEach(([tankId, ents]) => {
          Object.entries(ents).forEach(([entityId, checked]) => {
            const entity = MASTER_ENTITIES.find(e => e.id === entityId);
            if (entity) next = setStationEntity(next, tankId, entity, checked);
          });
        });
        Object.entries(paramPatch || {}).forEach(([tankId, kinds]) => {
          Object.entries(kinds).forEach(([kind, { address, type }]) => {
            if (address != null) next = setStationParamAddress(next, tankId, kind, address);
            if (type != null) next = setStationParamType(next, tankId, kind, type);
          });
        });
        return next;
      });
    }
    setImportedCount(new Set([
      ...Object.keys(tankPatch), ...Object.keys(loadNumberPatch),
      ...Object.keys(entityPatch), ...Object.keys(paramPatch || {}),
    ]).size);
    setShowImport(false);
  };

  const lineGroups = useMemo(() =>
    getTankIdsByLine(userCfg).map((ids, idx) => ({
      line: userCfg.lines[idx],
      ids:  ids.map(String),
    }))
  , [userCfg]);

  const totalTags = Object.keys(draft).length;

  return (
    <div style={{
      width: '100%', height: '100%', overflowY: 'auto',
      background: T.pageBg,
      display: 'flex', flexDirection: 'column',
      fontFamily: "'Segoe UI', system-ui, monospace",
    }}>

      {/* ── Header ── */}
      <div style={{
        background: T.cardHdr, borderBottom: `3px solid ${T.accent}`,
        padding: '14px 28px', flexShrink: 0,
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        boxShadow: '0 2px 12px rgba(0,0,0,0.08)',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div style={{
            background: T.accent, color: '#001820',
            fontWeight: 900, fontSize: 18, padding: '6px 12px',
            borderRadius: 4, letterSpacing: 1,
          }}>⊞</div>
          <div>
            <div style={{ fontSize: 11, color: T.accent, letterSpacing: 3, fontWeight: 600 }}>
              MIMIC PAGE CONFIGURATION
            </div>
            <div style={{ fontSize: 18, fontWeight: 700, color: T.textWhite, marginTop: 2 }}>
              Define tag name, label, and PLC address for each tank
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <button onClick={() => { setImportedCount(null); setShowImport(true); }} style={{
            padding: '9px 18px', fontSize: 12.5, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
            background: T.cardBg, border: `1.5px solid ${T.accent}`, color: T.accent, borderRadius: 6,
          }}>📤 Import from Excel</button>
          <button
            onClick={() => downloadSampleExcelTemplate('tank-tags-sample.xlsx', SAMPLE_HEADERS, SAMPLE_ROWS)}
            title="Download a sample Excel file with the expected columns"
            style={{
              padding: '9px 18px', fontSize: 12.5, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
              background: T.cardBg, border: `1.5px solid ${T.border}`, color: T.textLt, borderRadius: 6,
            }}
          >⬇ Sample Format</button>
          <div style={{
            background: `${T.accent}18`, border: `1px solid ${T.accent}55`,
            borderRadius: 8, padding: '6px 18px', textAlign: 'center',
          }}>
            <div style={{ fontSize: 9, color: T.accent, fontWeight: 700, letterSpacing: 2 }}>TOTAL TAGS</div>
            <div style={{ fontSize: 22, fontWeight: 800, color: T.accent }}>{totalTags}</div>
          </div>
        </div>
      </div>

      {importedCount !== null && (
        <div style={{
          background: '#F1F8E9', borderBottom: `2px solid ${T.ok}55`,
          padding: '8px 28px', fontSize: 12, color: '#2E7D32', fontWeight: 600,
        }}>
          ✔ Imported {importedCount} tag(s) from Excel — review below, then press "Save Tags" to keep them.
        </div>
      )}

      {showImport && (
        <ExcelTagImportModal
          userCfg={userCfg}
          onApply={applyImport}
          onClose={() => setShowImport(false)}
        />
      )}

      {showParamModal && (
        <ParamAddressModal
          tankTags={draft}
          paramsDraft={paramsDraft}
          onClose={updated => { setParamsDraft(updated); setShowParamModal(false); }}
        />
      )}

      {/* ── Body — scrollable table per line ── */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '20px 28px', display: 'flex', flexDirection: 'column', gap: 28 }}>

        {lineGroups.map(({ line, ids }) => {
          const col = TYPE_COL[line.type] || T.accent;
          return (
            <div key={line.id}>
              {/* Line label */}
              <div style={{
                display: 'flex', alignItems: 'center', gap: 12, marginBottom: 10,
                paddingBottom: 8, borderBottom: `2px solid ${col}`,
              }}>
                <div style={{
                  background: col, color: '#0D1A10',
                  fontWeight: 800, fontSize: 11, padding: '4px 12px', borderRadius: 4, letterSpacing: 1,
                }}>{line.label}</div>
                <span style={{ fontSize: 12, color: T.textLt }}>
                  {ids.length} tanks · type: <span style={{ color: col, fontWeight: 700 }}>{line.type?.toUpperCase()}</span>
                </span>
              </div>

              {/* Table — horizontally scrollable, first 4 columns pinned */}
              <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ background: T.cardHdr }}>
                    {['TANK #', 'COLOR', 'TAG NAME', 'LABEL', 'LOAD AT STATION', 'LOAD NUMBER', 'TEMPERATURE', 'RECTIFIER', 'PH', 'LOWER TEMP RANGE', 'BELOW TEMP RANGE', 'HIGHER TEMP RANGE', 'ABOVE TEMP RANGE'].map((h, i) => (
                      <th key={h} style={{
                        padding: '8px 12px', textAlign: i >= 6 && i <= 8 ? 'center' : 'left',
                        fontSize: 9, fontWeight: 700, color: T.textDim, letterSpacing: 1.5,
                        borderBottom: `1px solid ${T.border}`,
                        width: i < 4 ? STICKY_WIDTHS[i] : i === 4 ? 230 : i === 5 ? 230 : i >= 6 && i <= 8 ? 104 : i >= 9 ? 110 : 'auto',
                        ...(i < 4 ? { position: 'sticky', left: STICKY_LEFT[i], zIndex: 3, background: T.cardHdr,
                          borderRight: i === 3 ? `2px solid ${T.accent}66` : undefined } : {}),
                      }}>
                        {h === 'COLOR' ? (
                          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            COLOR
                            <input
                              type="color" defaultValue="#1565C0"
                              onChange={e => setAllColors(e.target.value)}
                              title="Apply one color to every tank"
                              style={{
                                width: 18, height: 18, padding: 0, border: `1px solid ${T.border}`,
                                borderRadius: 4, cursor: 'pointer', background: 'none',
                              }}
                            />
                            <button
                              onClick={randomizeAllColors}
                              title="Randomize every tank's color"
                              style={{
                                width: 18, height: 18, borderRadius: 4, border: `1px solid ${T.border}`,
                                background: T.panelBg, color: T.accent, fontSize: 10, cursor: 'pointer',
                                display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0,
                              }}
                            >🎲</button>
                          </span>
                        ) : h === 'TAG NAME' ? (
                          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            TAG NAME
                            <ClearColBtn label="Tag Name" onClear={() => setAllField('name', '')} />
                          </span>
                        ) : h === 'LABEL' ? (
                          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            LABEL
                            <ClearColBtn label="Label" onClear={() => setAllField('label', '')} />
                          </span>
                        ) : h === 'LOAD AT STATION' ? (
                          // Renamed from "PLC ADDRESS" (on request, to read
                          // clearly alongside the new LOAD NUMBER column) —
                          // still the tank's own has-load sensor tag. Type
                          // is now ONE shared dropdown here instead of a
                          // per-row column (see commonLoadAtStationType).
                          <span style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              LOAD AT STATION
                              <ClearColBtn label="Load At Station" onClear={() => setAllField('address', '')} />
                            </span>
                            <HeaderTypeSelect
                              value={commonLoadAtStationType}
                              onApply={v => setAllField('type', v)}
                              title="Data type for every tank's load-presence tag"
                            />
                            <div style={{ display: 'flex', gap: 3 }}>
                              <input
                                value={loadAtStationArrayStart}
                                onChange={e => setLoadAtStationArrayStart(e.target.value)}
                                placeholder="e.g. D100"
                                style={{
                                  width: 110, boxSizing: 'border-box', padding: '3px 5px', fontSize: 10.5,
                                  fontFamily: 'monospace', borderRadius: 4, border: `1px solid ${T.border}`, outline: 'none',
                                }}
                              />
                              <button
                                onClick={fillLoadAtStationArray}
                                title="Auto-fill every tank's Load At Station address sequentially starting from this address"
                                style={{
                                  padding: '3px 9px', fontSize: 10, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
                                  background: T.accent, border: 'none', color: '#FFFFFF', borderRadius: 4,
                                }}
                              >Fill</button>
                            </div>
                            {loadAtStationArrayError && (
                              <span style={{ fontSize: 8.5, color: '#C62828', fontWeight: 600 }}>{loadAtStationArrayError}</span>
                            )}
                          </span>
                        ) : h === 'LOAD NUMBER' ? (
                          // Moved here from Station Info — Name Configuration
                          // (on request) — a separate per-station tag (load/
                          // batch identifier, not presence), address below,
                          // one shared type + array-fill here in the header.
                          <span style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              LOAD NUMBER
                              <ClearColBtn label="Load Number" onClear={() => setLoadNumberDraft({})} />
                            </span>
                            <HeaderTypeSelect
                              value={loadNumberTypeDraft}
                              onApply={setLoadNumberTypeDraft}
                              title="Data type for every station's Load Number tag"
                            />
                            <div style={{ display: 'flex', gap: 3 }}>
                              <input
                                value={loadNumArrayStart}
                                onChange={e => setLoadNumArrayStart(e.target.value)}
                                placeholder="e.g. D500"
                                style={{
                                  width: 110, boxSizing: 'border-box', padding: '3px 5px', fontSize: 10.5,
                                  fontFamily: 'monospace', borderRadius: 4, border: `1px solid ${T.border}`, outline: 'none',
                                }}
                              />
                              <button
                                onClick={fillLoadNumberArray}
                                title={`Auto-fill every station's Load Number sequentially starting from this address`}
                                style={{
                                  padding: '3px 9px', fontSize: 10, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
                                  background: T.accent, border: 'none', color: '#FFFFFF', borderRadius: 4,
                                }}
                              >Fill</button>
                            </div>
                            {loadNumArrayError && (
                              <span style={{ fontSize: 8.5, color: '#C62828', fontWeight: 600 }}>{loadNumArrayError}</span>
                            )}
                          </span>
                        ) : ENTITY_BY_LABEL[h] ? (
                          // Master "has this entity" checkbox, one per tank
                          // — header checkbox checks/unchecks every tank at
                          // once, same scope as COLOR's "apply to all". The
                          // small button below opens ParamAddressModal — all
                          // 3 entities' buttons open the exact same box (on
                          // request).
                          <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, width: '100%' }}>
                            <span style={{ whiteSpace: 'nowrap' }}>{h}</span>
                            <input
                              type="checkbox"
                              checked={allHaveEntity(ENTITY_BY_LABEL[h])}
                              onChange={e => setAllEntity(ENTITY_BY_LABEL[h], e.target.checked)}
                              title={`Check/uncheck ${h} for every tank`}
                              style={{ width: 14, height: 14, cursor: 'pointer', flexShrink: 0 }}
                            />
                            <button
                              onClick={() => setShowParamModal(true)}
                              title="Configure Actual Temperature / Actual Current / Actual PH addresses"
                              style={{
                                padding: '2px 5px', fontSize: 8.5, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
                                background: T.cardBg, border: `1px solid ${T.accent}`, color: T.accent, borderRadius: 4,
                                whiteSpace: 'nowrap',
                              }}
                            >⚙ Configure</button>
                          </span>
                        ) : h === 'LOWER TEMP RANGE' || h === 'HIGHER TEMP RANGE' ? (
                          <span style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                            {h}
                            <CommonValueBox
                              placeholder="set all"
                              onApply={v => setAllField(h === 'LOWER TEMP RANGE' ? 'lowerTempRange' : 'higherTempRange', v)}
                            />
                          </span>
                        ) : h === 'BELOW TEMP RANGE' || h === 'ABOVE TEMP RANGE' ? (
                          // Alert/blink color for the 3D view when live
                          // temperature falls outside this tank's configured
                          // range — same "apply one to every tank" header
                          // picker as COLOR, just no randomize (an alarm
                          // color shouldn't be random).
                          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            {h}
                            <input
                              type="color" defaultValue={h === 'BELOW TEMP RANGE' ? '#E53935' : '#FB8C00'}
                              onChange={e => setAllField(h === 'BELOW TEMP RANGE' ? 'belowRangeColor' : 'aboveRangeColor', e.target.value)}
                              title={`Apply one ${h === 'BELOW TEMP RANGE' ? 'below-range' : 'above-range'} alert color to every tank`}
                              style={{
                                width: 18, height: 18, padding: 0, border: `1px solid ${T.border}`,
                                borderRadius: 4, cursor: 'pointer', background: 'none',
                              }}
                            />
                          </span>
                        ) : h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {ids.map((id, i) => {
                    const tag = draft[id] || {};
                    const rowBg = i % 2 === 0 ? T.cardBg : T.panelBg;
                    const stickyTd = idx => ({
                      position: 'sticky', left: STICKY_LEFT[idx], zIndex: 1, background: rowBg,
                      borderRight: idx === 3 ? `2px solid ${T.accent}66` : undefined,
                    });
                    return (
                      <tr key={id} style={{
                        background: rowBg,
                        transition: 'background 0.1s',
                      }}>
                        {/* Tank # */}
                        <td style={{ padding: '6px 12px', borderBottom: `1px solid ${T.border}44`, ...stickyTd(0) }}>
                          <span style={{
                            fontWeight: 800, fontSize: 13, color: col,
                            background: `${col}18`, padding: '2px 8px', borderRadius: 4,
                          }}>#{id}</span>
                        </td>

                        {/* Color — blank = keeps the default cycling
                            palette (TANK_PALETTE, WagonScada3D.jsx);
                            clicking the swatch opens the native color
                            picker, × reverts to that default. */}
                        <td style={{ padding: '6px 12px', borderBottom: `1px solid ${T.border}44`, ...stickyTd(1) }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <input
                              type="color"
                              value={tag.color || '#C4C8D4'}
                              onChange={e => setTag(id, 'color', e.target.value)}
                              title={tag.color ? 'Tank color' : 'Not set — using the default cycling color (click to override)'}
                              style={{
                                width: 26, height: 26, padding: 0,
                                // Dashed, half-opacity border when unset — a plain
                                // solid gray swatch looked like "color IS gray",
                                // not "nothing's configured yet".
                                border: `1.5px ${tag.color ? 'solid' : 'dashed'} ${tag.color ? T.border : T.textDim}`,
                                opacity: tag.color ? 1 : 0.5,
                                borderRadius: 4, cursor: 'pointer', background: 'none',
                              }}
                            />
                            {tag.color ? (
                              <button
                                onClick={() => setTag(id, 'color', '')}
                                title="Clear — use the default cycling color"
                                style={{
                                  width: 18, height: 18, borderRadius: '50%', border: `1px solid ${T.border}`,
                                  background: T.panelBg, color: T.textDim, fontSize: 10, cursor: 'pointer',
                                  display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0,
                                }}
                              >×</button>
                            ) : (
                              <span style={{ fontSize: 9.5, color: T.textDim, fontStyle: 'italic' }}>auto</span>
                            )}
                          </div>
                        </td>

                        {/* Tag name */}
                        <td style={{ padding: '6px 12px', borderBottom: `1px solid ${T.border}44`, ...stickyTd(2) }}>
                          <input
                            value={tag.name || ''}
                            onChange={e => setTag(id, 'name', e.target.value)}
                            style={{
                              width: '100%', boxSizing: 'border-box',
                              background: T.inputBg, color: T.inputText,
                              border: `1.5px solid ${T.border}`, borderRadius: 4,
                              padding: '5px 8px', fontSize: 12, fontFamily: 'monospace',
                              outline: 'none',
                            }}
                            onFocus={e => e.target.style.borderColor = T.accent}
                            onBlur={e  => e.target.style.borderColor = T.border}
                          />
                        </td>

                        {/* Label */}
                        <td style={{ padding: '6px 12px', borderBottom: `1px solid ${T.border}44`, ...stickyTd(3) }}>
                          <input
                            value={tag.label || ''}
                            onChange={e => setTag(id, 'label', e.target.value)}
                            style={{
                              width: '100%', boxSizing: 'border-box',
                              background: T.inputBg, color: T.inputText,
                              border: `1.5px solid ${T.border}`, borderRadius: 4,
                              padding: '5px 8px', fontSize: 12, fontFamily: "'Segoe UI', sans-serif",
                              outline: 'none',
                            }}
                            onFocus={e => e.target.style.borderColor = T.accent}
                            onBlur={e  => e.target.style.borderColor = T.border}
                          />
                        </td>

                        {/* Load at station — where the real tank-loaded bit
                            is read from; blank means this tank keeps
                            following the mock simulation (see
                            plc_publisher.py). Data type is set ONCE for
                            every tank via the column header above. */}
                        <td style={{ padding: '6px 12px', borderBottom: `1px solid ${T.border}44` }}>
                          <input
                            value={tag.address || ''}
                            onChange={e => setTag(id, 'address', e.target.value)}
                            placeholder="e.g. DB200.DBX0.0"
                            style={{
                              width: '100%', boxSizing: 'border-box',
                              background: T.inputBg, color: T.inputText,
                              border: `1.5px solid ${T.border}`, borderRadius: 4,
                              padding: '5px 8px', fontSize: 12, fontFamily: 'monospace',
                              outline: 'none',
                            }}
                            onFocus={e => e.target.style.borderColor = T.accent}
                            onBlur={e  => e.target.style.borderColor = T.border}
                          />
                        </td>

                        {/* Load Number — moved here from Station Info — Name
                            Configuration; a separate per-station tag (load/
                            batch identifier, not presence). Type is set
                            once for every station via the column header. */}
                        <td style={{ padding: '6px 12px', borderBottom: `1px solid ${T.border}44` }}>
                          <input
                            value={loadNumberDraft[id] || ''}
                            onChange={e => setLoadNumber(id, e.target.value)}
                            placeholder="e.g. D500"
                            style={{
                              width: '100%', boxSizing: 'border-box',
                              background: T.inputBg, color: T.inputText,
                              border: `1.5px solid ${T.border}`, borderRadius: 4,
                              padding: '5px 8px', fontSize: 12, fontFamily: 'monospace',
                              outline: 'none',
                            }}
                            onFocus={e => e.target.style.borderColor = T.accent}
                            onBlur={e  => e.target.style.borderColor = T.border}
                          />
                        </td>

                        {/* Master entity checkboxes — "this tank has X",
                            see MASTER_ENTITIES/stationHasEntity/
                            setStationEntity (tagConfig.js). Checking/
                            unchecking adds/removes that entity's
                            parameter-kind entry/entries in paramsDraft, the
                            same userCfg.stationParams every Temperature/
                            Column Config/Station Info screen already reads.
                            Checked AND that entity's primary kind already
                            has an address (via ⚙ Configure above) gets an
                            orange border — opposite of this page's own blue
                            accent, so a glance tells "checked but still
                            needs an address" (plain border) apart from
                            "checked and fully configured" (orange), on
                            request. */}
                        {MASTER_ENTITIES.map(entity => {
                          const has = stationHasEntity(paramsDraft, id, entity);
                          const configured = has && !!findStationParamEntry(paramsDraft, id, PRIMARY_KIND_BY_ENTITY[entity.id])?.entry?.address;
                          return (
                            <td key={entity.id} style={{ padding: '6px 12px', borderBottom: `1px solid ${T.border}44`, textAlign: 'center' }}>
                              <input
                                type="checkbox"
                                checked={has}
                                onChange={() => toggleEntity(id, entity)}
                                title={`This tank has ${entity.label}${configured ? ' — address configured' : ''}`}
                                style={{
                                  width: 15, height: 15, cursor: 'pointer',
                                  ...(configured ? { outline: '2px solid #FB8C00', outlineOffset: 1 } : {}),
                                }}
                              />
                            </td>
                          );
                        })}

                        {/* Lower / Higher Temp Range — plain per-tank values,
                            same individual-set-or-bulk-set shape as COLOR
                            (header box sets every tank at once, this cell
                            overrides just one). */}
                        <td style={{ padding: '6px 12px', borderBottom: `1px solid ${T.border}44` }}>
                          <input
                            type="number"
                            value={tag.lowerTempRange ?? ''}
                            onChange={e => setTag(id, 'lowerTempRange', e.target.value)}
                            placeholder="e.g. 20"
                            style={{
                              width: '100%', boxSizing: 'border-box',
                              background: T.inputBg, color: T.inputText,
                              border: `1.5px solid ${T.border}`, borderRadius: 4,
                              padding: '5px 8px', fontSize: 12, fontFamily: 'monospace',
                              outline: 'none',
                            }}
                            onFocus={e => e.target.style.borderColor = T.accent}
                            onBlur={e  => e.target.style.borderColor = T.border}
                          />
                        </td>

                        {/* Below-range alert color — blank = no blink for
                            this tank even if its live temp falls below
                            lowerTempRange (see getTankAlertColor,
                            WagonScada3D.jsx) */}
                        <td style={{ padding: '6px 12px', borderBottom: `1px solid ${T.border}44` }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <input
                              type="color"
                              value={tag.belowRangeColor || '#C4C8D4'}
                              onChange={e => setTag(id, 'belowRangeColor', e.target.value)}
                              title={tag.belowRangeColor ? 'Below-range alert color' : 'Not set — no blink when below range'}
                              style={{
                                width: 26, height: 26, padding: 0,
                                border: `1.5px ${tag.belowRangeColor ? 'solid' : 'dashed'} ${tag.belowRangeColor ? T.border : T.textDim}`,
                                opacity: tag.belowRangeColor ? 1 : 0.5,
                                borderRadius: 4, cursor: 'pointer', background: 'none',
                              }}
                            />
                            {tag.belowRangeColor ? (
                              <button
                                onClick={() => setTag(id, 'belowRangeColor', '')}
                                title="Clear — no blink when below range"
                                style={{
                                  width: 18, height: 18, borderRadius: '50%', border: `1px solid ${T.border}`,
                                  background: T.panelBg, color: T.textDim, fontSize: 10, cursor: 'pointer',
                                  display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0,
                                }}
                              >×</button>
                            ) : (
                              <span style={{ fontSize: 9.5, color: T.textDim, fontStyle: 'italic' }}>off</span>
                            )}
                          </div>
                        </td>

                        <td style={{ padding: '6px 12px', borderBottom: `1px solid ${T.border}44` }}>
                          <input
                            type="number"
                            value={tag.higherTempRange ?? ''}
                            onChange={e => setTag(id, 'higherTempRange', e.target.value)}
                            placeholder="e.g. 80"
                            style={{
                              width: '100%', boxSizing: 'border-box',
                              background: T.inputBg, color: T.inputText,
                              border: `1.5px solid ${T.border}`, borderRadius: 4,
                              padding: '5px 8px', fontSize: 12, fontFamily: 'monospace',
                              outline: 'none',
                            }}
                            onFocus={e => e.target.style.borderColor = T.accent}
                            onBlur={e  => e.target.style.borderColor = T.border}
                          />
                        </td>

                        {/* Above-range alert color — same shape as
                            Below-range, mirrored for higherTempRange */}
                        <td style={{ padding: '6px 12px', borderBottom: `1px solid ${T.border}44` }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <input
                              type="color"
                              value={tag.aboveRangeColor || '#C4C8D4'}
                              onChange={e => setTag(id, 'aboveRangeColor', e.target.value)}
                              title={tag.aboveRangeColor ? 'Above-range alert color' : 'Not set — no blink when above range'}
                              style={{
                                width: 26, height: 26, padding: 0,
                                border: `1.5px ${tag.aboveRangeColor ? 'solid' : 'dashed'} ${tag.aboveRangeColor ? T.border : T.textDim}`,
                                opacity: tag.aboveRangeColor ? 1 : 0.5,
                                borderRadius: 4, cursor: 'pointer', background: 'none',
                              }}
                            />
                            {tag.aboveRangeColor ? (
                              <button
                                onClick={() => setTag(id, 'aboveRangeColor', '')}
                                title="Clear — no blink when above range"
                                style={{
                                  width: 18, height: 18, borderRadius: '50%', border: `1px solid ${T.border}`,
                                  background: T.panelBg, color: T.textDim, fontSize: 10, cursor: 'pointer',
                                  display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0,
                                }}
                              >×</button>
                            ) : (
                              <span style={{ fontSize: 9.5, color: T.textDim, fontStyle: 'italic' }}>off</span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
            </div>
          );
        })}

        {/* Info note */}
        <div style={{
          background: '#F1F8E9', border: `1px solid ${T.ok}55`,
          borderRadius: 6, padding: '10px 16px',
          fontSize: 11, color: '#4A8A30', lineHeight: 1.6,
        }}>
          <strong style={{ color: T.ok }}>Live PLC read — no mock data:</strong> A tank's loaded status comes entirely
          from its configured LOAD AT STATION address, read continuously from the real PLC (whichever brand/IP is
          saved on the PLC Connection Test screen) — any non-zero value shows the tank as loaded in the 3D/2D view. A
          tank with no address set here simply shows as never loaded until one is configured (there's no simulated
          fallback anymore).{' '}
          <strong style={{ color: T.ok }}>Load Number:</strong> a separate per-station identifier tag (not load
          presence) — type a start address in that column's header and click Fill to assign every station
          sequentially, or edit any row by hand. Shown on that tank's hover tooltip and on the Station Info pages.
        </div>
      </div>

      {/* ── Footer ── */}
      <div style={{
        background: T.panelBg, borderTop: `2px solid ${T.border}`,
        padding: '8px 28px', flexShrink: 0,
        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        boxShadow: '0 -2px 10px rgba(0,0,0,0.08)',
      }}>
        <button onClick={onBack} style={{
          padding: '10px 24px', fontSize: 13, fontWeight: 600,
          background: T.cardBg, border: `1.5px solid ${T.border}`,
          color: T.textLt, cursor: 'pointer', borderRadius: 6, fontFamily: 'inherit',
        }}>← Back to Lines</button>

        <button onClick={() => {
          onSave(draft);
          onSaveStationParams?.(paramsDraft);
          onSaveLoadNumbers?.(Object.fromEntries(Object.entries(loadNumberDraft).filter(([, v]) => v?.trim())));
          onSaveLoadNumberType?.(loadNumberTypeDraft);
        }} style={{
          padding: '10px 32px', fontSize: 13, fontWeight: 700,
          background: T.yellow, border: 'none', color: '#FFFFFF',
          cursor: 'pointer', borderRadius: 6, fontFamily: 'inherit',
          boxShadow: `0 0 18px ${T.yellow}55`,
        }}>✔ Save Tags</button>
      </div>
    </div>
  );
}
