import { useEffect, useMemo, useState } from 'react';
import {
  MASTER_ENTITIES, stationHasEntity, TAG_DATA_TYPES,
  getSettingsFieldAddress, setSettingsFieldAddress, setSettingsFieldType,
} from '../config/tagConfig';
import { indexTags, ledStateOf } from '../config/ledState';
import RotarySwitch from './RotarySwitch';
import StatusLed from './StatusLed';

// Rectifier Settings — unlike every other Settings sub-screen, this one's
// COLUMN SET itself is configurable (on request, "hase multiple column
// varrying from plant to plant"), not a fixed hardcoded set. Rows are
// pre-rendered from Mimic Page Configuration's checked RECTIFIER station
// list (stationHasEntity, same source the ⚙ Configure box on that page
// reads) — this screen never edits that checkbox, only reads it, same
// config-pages-configure/this-page-just-shows-it split as Column Config vs
// Station Info. Each dynamic column is one of 4 kinds:
//   input — a plain PLC READ, address+type+live-value, identical shape to
//           Temperature Settings' own Low/High Set Point/Actual Temp.
//   push  — a one-shot WRITE: configure an address + ONE shared write value
//           per column; clicking the button POSTs that value via the
//           existing generic /api/settings-field/write endpoint (no backend
//           change needed — it already takes {pageId, fieldId, stationId,
//           value} and writes through _write_plc_client).
//   radio — a 2-option WRITE: configure an address + 2 (label, value) pairs
//           shared per column; clicking an option writes ITS value the same
//           way push does, and the option matching the current live reading
//           shows as selected. Rendered as a 2-position RotarySwitch, same
//           component Spray Pump/Dunking's Man/Auto switches use — not flat
//           buttons (on request).
//   led   — a bit/bool status light (StatusLed, same component/ledState
//           helper Spray Pump/Dunking/Prerequisites already read their LEDs
//           from) — always forced to the 'bool' data type, never a
//           FieldTypeSelect. Has its own per-column `access`: 'ro' (default,
//           on request — just a read-only status light, same as every other
//           LED in the app) or 'rw', which makes the light itself clickable:
//           a click writes the OPPOSITE boolean to the SAME address it
//           reads from (common on real plant bit coils that are both status
//           and command on one address) via the same /api/settings-field/
//           write endpoint push/radio already use.
// Every column's per-station address/type still goes through the exact
// same userCfg.settingsFieldAddresses/settingsFieldTypes (pageId
// 'rectifier', fieldId = column id) every other Settings screen's
// per-station fields already use — only the column DEFINITIONS themselves
// (label/kind/write-value/radio options/led access) are a new userCfg key,
// rectifierColumns, see WagonScada3D.jsx's handleSaveRectifierColumns.
const PAGE_ID = 'rectifier';
const RECTIFIER_ENTITY = MASTER_ENTITIES.find(e => e.id === 'rectifier');
const COL_KINDS = [
  { id: 'input', label: 'Input Field' },
  { id: 'radio', label: 'Radio Button' },
  { id: 'push', label: 'Push Button' },
  { id: 'led', label: 'LED Indicator' },
];

const T = {
  panelBg: '#FFFFFF', cardBg: '#F4F5FA', cardHdr: '#E8EBF4', border: '#C4C8D4',
  accent: '#1565C0', ok: '#2E7D32', warn: '#E65100', danger: '#C62828',
  textWh: '#1A2035', textLt: '#3A4F6A', textDim: '#8090A8',
};

const addrInput = () => ({
  width: '100%', boxSizing: 'border-box', padding: '6px 8px', fontSize: 12.5, fontWeight: 600,
  fontFamily: 'inherit', textAlign: 'center', outline: 'none', borderRadius: 6,
  background: '#FFFFFF', color: T.textWh, border: `1.5px solid ${T.border}`,
});

const liveValueStyle = { textAlign: 'center', fontSize: 11, fontWeight: 700, color: T.ok, marginTop: 3 };

// Same letters-prefix + zero-padded-number array-fill scheme used
// everywhere else in the app (Load Number, Column Config's custom columns,
// Temperature Settings' Low/High Set Point).
function StartAddrBox({ onFill }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const commit = () => {
    const start = value.trim();
    if (!start) return;
    const m = start.match(/^([A-Za-z]+)(\d+)$/);
    if (!m) { setError('e.g. D500'); return; }
    setError('');
    onFill(m[1], m[2]);
  };
  return (
    <div style={{ marginTop: 4 }}>
      <input value={value} placeholder="start addr, auto-fill" onChange={e => setValue(e.target.value)}
        onBlur={commit} onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()}
        style={{
          width: '100%', boxSizing: 'border-box', padding: '4px 6px', fontSize: 10.5, fontWeight: 600,
          fontFamily: 'inherit', textAlign: 'center', outline: 'none', borderRadius: 4,
          background: '#FFFFFF', color: T.textLt, border: `1px solid ${T.border}`, letterSpacing: 0.3,
        }} />
      {error && <div style={{ fontSize: 9.5, color: T.danger, textAlign: 'center', marginTop: 2 }}>{error}</div>}
    </div>
  );
}

function FieldTypeSelect({ value, onChange }) {
  return (
    <select value={value} onChange={e => onChange(e.target.value)} style={{
      width: '100%', boxSizing: 'border-box', padding: '3px 4px', fontSize: 10, fontWeight: 700,
      fontFamily: 'inherit', textAlign: 'center', outline: 'none', borderRadius: 5, marginTop: 4,
      background: '#FFFFFF', color: T.accent, border: `1px solid ${T.border}`,
    }}>
      {TAG_DATA_TYPES.map(t => <option key={t.id} value={t.id}>{t.id}</option>)}
    </select>
  );
}

function CenterToast({ toast, onClose }) {
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(onClose, 5000);
    return () => clearTimeout(t);
  }, [toast, onClose]);
  if (!toast) return null;
  const ok = toast.kind !== 'error';
  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 400,
      display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,0.25)',
    }} onClick={onClose}>
      <div onClick={e => e.stopPropagation()} style={{
        background: '#FFFFFF', borderRadius: 10, padding: '22px 28px', maxWidth: 440,
        boxShadow: '0 8px 32px rgba(0,0,0,0.25)', position: 'relative',
      }}>
        <button onClick={onClose} style={{
          position: 'absolute', top: 8, right: 10, border: 'none', background: 'none',
          fontSize: 16, color: T.textDim, cursor: 'pointer', lineHeight: 1,
        }}>×</button>
        <div style={{ fontSize: 14, fontWeight: 700, color: ok ? T.ok : T.danger }}>
          {ok ? '✔ ' : '⚠ '}{toast.title}
        </div>
        {toast.message && <div style={{ fontSize: 12, color: T.textLt, lineHeight: 1.5, marginTop: 6 }}>{toast.message}</div>}
      </div>
    </div>
  );
}

// "+ Add Column" form — label + a flat 3-way kind choice (Input Field /
// Radio Button / Push Button), matching the request's "option whether its
// input filed or button and button hase 2 type" as one picker instead of a
// two-step one — same information, one click fewer.
function AddColumnForm({ onAdd }) {
  const [label, setLabel] = useState('');
  const [kind, setKind] = useState('input');
  const [access, setAccess] = useState('ro');
  const add = () => {
    const trimmed = label.trim();
    if (!trimmed) return;
    onAdd(trimmed, kind, access);
    setLabel('');
    setKind('input');
    setAccess('ro');
  };
  return (
    <div style={{
      display: 'flex', alignItems: 'flex-end', gap: 12, background: T.cardBg,
      border: `1px dashed ${T.border}`, borderRadius: 8, padding: '12px 16px', marginBottom: 14,
    }}>
      <div style={{ flex: 1 }}>
        <div style={{ fontSize: 10, fontWeight: 700, color: T.textDim, marginBottom: 4 }}>COLUMN LABEL</div>
        <input value={label} placeholder="e.g. DC Voltage" onChange={e => setLabel(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && add()}
          style={{ ...addrInput(), textAlign: 'left' }} />
      </div>
      <div>
        <div style={{ fontSize: 10, fontWeight: 700, color: T.textDim, marginBottom: 4 }}>COLUMN TYPE</div>
        <div style={{ display: 'flex', gap: 10 }}>
          {COL_KINDS.map(k => (
            <label key={k.id} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11.5, color: T.textWh, cursor: 'pointer' }}>
              <input type="radio" name="col-kind" checked={kind === k.id} onChange={() => setKind(k.id)} />
              {k.label}
            </label>
          ))}
        </div>
      </div>
      {/* Only the LED kind needs this — Input/Push/Radio's read-or-write
          behavior is already fixed by their kind, see the file-top comment. */}
      {kind === 'led' && (
        <div>
          <div style={{ fontSize: 10, fontWeight: 700, color: T.textDim, marginBottom: 4 }}>ACCESS</div>
          <div style={{ display: 'flex', gap: 10 }}>
            {[['ro', 'Read Only'], ['rw', 'Read / Write']].map(([id, text]) => (
              <label key={id} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11.5, color: T.textWh, cursor: 'pointer' }}>
                <input type="radio" name="col-access" checked={access === id} onChange={() => setAccess(id)} />
                {text}
              </label>
            ))}
          </div>
        </div>
      )}
      <button onClick={add} disabled={!label.trim()} style={{
        padding: '9px 20px', fontSize: 12.5, fontWeight: 700, cursor: label.trim() ? 'pointer' : 'default',
        fontFamily: 'inherit', borderRadius: 6, border: 'none', color: '#FFFFFF',
        background: label.trim() ? T.accent : T.textDim,
      }}>+ Add Column</button>
    </div>
  );
}

export default function RectifierSettingsPage({
  stations = [], stationNames = [], grpcTags = {}, grpcConnected = false, isFrozen = false,
  stationParams = {},
  rectifierColumns = [], onSaveRectifierColumns,
  settingsFieldAddresses = {}, onSaveSettingsFieldAddresses,
  settingsFieldTypes = {}, onSaveSettingsFieldTypes,
}) {
  // Local draft — same "nothing persists until Save" shape as every other
  // multi-field config screen in this app (Gotcha #7: build the whole
  // updated object in one local pass, save once).
  const [draftColumns, setDraftColumns] = useState(() => rectifierColumns.map(c => ({ ...c, options: c.options ? c.options.map(o => ({ ...o })) : undefined })));
  const [draftAddrs, setDraftAddrs] = useState(() => {
    const byField = settingsFieldAddresses[PAGE_ID] || {};
    const init = {};
    Object.entries(byField).forEach(([colId, byStation]) => { init[colId] = { ...byStation }; });
    return init;
  });
  const [draftTypes, setDraftTypes] = useState(() => ({ ...(settingsFieldTypes[PAGE_ID] || {}) }));
  const [saved, setSaved] = useState(false);
  const [toast, setToast] = useState(null);

  // "👁 Preview Deployed View" — on request, a way to see how this screen
  // will render in a generated exe (no address/type/+Add Column controls,
  // just the live values an operator sees) without actually building one.
  // Only meaningful in the dev app; a REAL generated exe is already frozen
  // via the isFrozen prop, so the button has nothing to add there. Doesn't
  // touch any draft state — it only changes which view renders, same data
  // underneath either way, so the values shown are real/live if a PLC is
  // connected and "—" (a dummy, structural preview) if not.
  const [preview, setPreview] = useState(false);
  const frozenView = isFrozen || preview;

  const rows = useMemo(() => {
    let no = 0;
    const out = [];
    stations.forEach((st, i) => {
      const stationId = String(st.id);
      if (!stationHasEntity(stationParams, stationId, RECTIFIER_ENTITY)) return;
      no += 1;
      out.push({ stationId, no, name: stationNames[i] || `Station ${i + 1}` });
    });
    return out;
  }, [stations, stationNames, stationParams]);

  const liveOf = tagName => {
    const live = grpcConnected ? grpcTags[tagName] : null;
    const num = live ? Number(live.value) : NaN;
    return Number.isFinite(num) ? num : null;
  };

  // Shared with every other LED in the app (Spray Pump/Dunking/
  // Prerequisites) — built once per tag update, reused for every row's LED
  // instead of rescanning all tags per LED.
  const tagIndex = useMemo(() => indexTags(grpcTags), [grpcTags]);

  const addColumn = (label, kind, access) => {
    const base = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'col';
    let id = base, n = 1;
    while (draftColumns.some(c => c.id === id)) id = `${base}_${n++}`;
    const col = { id, label, kind };
    if (kind === 'push') col.writeValue = '1';
    if (kind === 'radio') col.options = [{ label: 'ON', value: '1' }, { label: 'OFF', value: '0' }];
    if (kind === 'led') col.access = access || 'ro';
    setDraftColumns(prev => [...prev, col]);
    setDraftTypes(prev => ({ ...prev, [id]: kind === 'led' ? 'bool' : 'int16' }));
  };

  const removeColumn = id => {
    if (!window.confirm('Remove this column? Its configured addresses for every station will be cleared on Save.')) return;
    setDraftColumns(prev => prev.filter(c => c.id !== id));
  };

  const updateColumn = (id, patch) => {
    setDraftColumns(prev => prev.map(c => (c.id === id ? { ...c, ...patch } : c)));
  };

  const fillAddrsFrom = (colId, prefix, startDigits) => {
    const width = startDigits.length;
    const base = parseInt(startDigits, 10);
    setDraftAddrs(prev => {
      const next = { ...prev, [colId]: { ...(prev[colId] || {}) } };
      rows.forEach((r, i) => { next[colId][r.stationId] = `${prefix}${String(base + i).padStart(width, '0')}`; });
      return next;
    });
  };

  const handleSave = () => {
    onSaveRectifierColumns?.(draftColumns);

    let nextAddrs = settingsFieldAddresses;
    draftColumns.forEach(col => {
      rows.forEach(r => {
        nextAddrs = setSettingsFieldAddress(nextAddrs, PAGE_ID, col.id, r.stationId, draftAddrs[col.id]?.[r.stationId] ?? '');
      });
    });
    onSaveSettingsFieldAddresses?.(nextAddrs);

    let nextTypes = settingsFieldTypes;
    draftColumns.forEach(col => {
      nextTypes = setSettingsFieldType(nextTypes, PAGE_ID, col.id, draftTypes[col.id] || 'int16');
    });
    onSaveSettingsFieldTypes?.(nextTypes);

    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  // Shared write path for both push/radio columns — the exact same
  // /api/settings-field/write endpoint Temperature's Low/High Set Point
  // already uses, so no backend change was needed for either new kind.
  const writeValue = (col, stationId, stationName, value) => {
    if (!window.confirm(`Write ${value} to ${col.label} for ${stationName}?`)) return;
    fetch('/api/settings-field/write', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pageId: PAGE_ID, fieldId: col.id, stationId, value: Number(value) }),
    })
      .then(res => res.ok ? res.json() : res.json().catch(() => ({})).then(e => Promise.reject(new Error(e.detail || `HTTP ${res.status}`))))
      .then(() => setToast({ kind: 'success', title: `${col.label} written to PLC`, message: `${stationName}: ${value}` }))
      .catch(e => setToast({ kind: 'error', title: 'Write failed', message: e.message }));
  };

  const cols = frozenView ? rectifierColumns : draftColumns;
  const gridCols = `1fr ${cols.map(() => '170px').join(' ')}`;

  return (
    <div style={{ maxWidth: Math.max(900, 260 + cols.length * 170), margin: '0 auto' }}>
      {!isFrozen && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 10 }}>
          <button onClick={() => setPreview(p => !p)} style={{
            padding: '7px 16px', fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
            borderRadius: 6, border: `1.5px solid ${T.accent}`,
            color: preview ? '#FFFFFF' : T.accent, background: preview ? T.accent : '#FFFFFF',
          }}>{preview ? '← Back to Editing' : '👁 Preview Deployed View'}</button>
        </div>
      )}

      {preview && !isFrozen && (
        <div style={{
          background: '#FFF8E1', border: `1px solid ${T.warn}55`, borderRadius: 8,
          padding: '8px 14px', fontSize: 11.5, color: '#7A4A00', marginBottom: 12,
        }}>
          👁 <strong>Preview — dummy, not a real exe.</strong> Shows the last SAVED columns/addresses as a
          deployed build would render them (no setup controls) — any unsaved edit below won't appear until
          you Save first. Values show "—" without a live PLC connection.
        </div>
      )}

      <div style={{ fontSize: 12, color: T.textDim, marginBottom: 12 }}>
        {rows.length} station{rows.length === 1 ? '' : 's'} with Rectifier checked on Mimic Page Configuration.
        {!frozenView && ' Add columns below — each one varies from plant to plant.'}
      </div>

      {!frozenView && <AddColumnForm onAdd={addColumn} />}

      {rows.length === 0 ? (
        <div style={{
          background: T.panelBg, border: `1px dashed ${T.border}`, borderRadius: 10,
          padding: '32px 24px', textAlign: 'center', color: T.textDim, fontSize: 13,
        }}>
          No station has "Rectifier" checked yet — check it on Mimic Page Configuration first.
        </div>
      ) : cols.length === 0 ? (
        <div style={{
          background: T.panelBg, border: `1px dashed ${T.border}`, borderRadius: 10,
          padding: '32px 24px', textAlign: 'center', color: T.textDim, fontSize: 13,
        }}>
          No columns configured yet — use "+ Add Column" above.
        </div>
      ) : (
        <div style={{ background: T.panelBg, border: `1px solid ${T.border}`, borderRadius: 10, overflow: 'hidden' }}>
          <div style={{
            display: 'grid', gridTemplateColumns: gridCols, gap: 12, padding: '11px 16px',
            background: T.cardHdr, borderBottom: `2px solid ${T.accent}`,
            fontSize: 10.5, fontWeight: 800, letterSpacing: 1, color: T.accent,
          }}>
            <div>STATION NAME</div>
            {cols.map(col => (
              <div key={col.id} style={{ textAlign: 'center', position: 'relative' }}>
                {!frozenView && (
                  <button onClick={() => removeColumn(col.id)} title="Remove column" style={{
                    position: 'absolute', top: -4, right: -4, width: 16, height: 16, lineHeight: '14px',
                    fontSize: 10, border: `1px solid ${T.danger}`, color: T.danger, background: '#FFFFFF',
                    borderRadius: '50%', cursor: 'pointer', padding: 0,
                  }}>✕</button>
                )}
                <div style={{ textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }} title={col.label}>{col.label}</div>
                <div style={{ fontSize: 8.5, color: T.textDim, fontWeight: 600, marginTop: 1 }}>
                  {COL_KINDS.find(k => k.id === col.kind)?.label}
                </div>
                {!frozenView && (
                  <>
                    <StartAddrBox onFill={(p, d) => fillAddrsFrom(col.id, p, d)} />
                    {col.kind === 'led' ? (
                      <select value={col.access || 'ro'} onChange={e => updateColumn(col.id, { access: e.target.value })} style={{
                        width: '100%', boxSizing: 'border-box', padding: '3px 4px', fontSize: 9.5, fontWeight: 700,
                        fontFamily: 'inherit', textAlign: 'center', outline: 'none', borderRadius: 5, marginTop: 4,
                        background: '#FFFFFF', color: T.accent, border: `1px solid ${T.border}`,
                      }}>
                        <option value="ro">Read Only</option>
                        <option value="rw">Read / Write</option>
                      </select>
                    ) : (
                      <FieldTypeSelect value={draftTypes[col.id] || 'int16'} onChange={v => setDraftTypes(prev => ({ ...prev, [col.id]: v }))} />
                    )}
                    {col.kind === 'push' && (
                      <input value={col.writeValue ?? ''} placeholder="write value" onChange={e => updateColumn(col.id, { writeValue: e.target.value })}
                        style={{ ...addrInput(), fontSize: 10.5, padding: '3px 5px', marginTop: 4 }} />
                    )}
                    {col.kind === 'radio' && (col.options || []).map((opt, oi) => (
                      <div key={oi} style={{ display: 'flex', gap: 3, marginTop: 4 }}>
                        <input value={opt.label} placeholder={`option ${oi + 1} label`}
                          onChange={e => updateColumn(col.id, { options: col.options.map((o, i) => i === oi ? { ...o, label: e.target.value } : o) })}
                          style={{ ...addrInput(), fontSize: 9.5, padding: '3px 4px', flex: 1 }} />
                        <input value={opt.value} placeholder="value"
                          onChange={e => updateColumn(col.id, { options: col.options.map((o, i) => i === oi ? { ...o, value: e.target.value } : o) })}
                          style={{ ...addrInput(), fontSize: 9.5, padding: '3px 4px', width: 44 }} />
                      </div>
                    ))}
                  </>
                )}
              </div>
            ))}
          </div>

          <div style={{ maxHeight: 'calc(100vh - 360px)', minHeight: 200, overflowY: 'auto' }}>
            {rows.map(r => {
              const savedForCol = colId => getSettingsFieldAddress(settingsFieldAddresses, PAGE_ID, colId, r.stationId);
              return (
                <div key={r.stationId} style={{
                  display: 'grid', gridTemplateColumns: gridCols, gap: 12, alignItems: 'center',
                  padding: '7px 16px', borderBottom: `1px solid ${T.border}55`,
                  background: r.no % 2 ? T.panelBg : T.cardBg,
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                    <span style={{
                      flexShrink: 0, minWidth: 26, textAlign: 'center', fontSize: 10.5, fontWeight: 800,
                      color: T.accent, background: '#E3F2FD', borderRadius: 4, padding: '2px 6px',
                    }}>{r.no}</span>
                    <span style={{
                      fontSize: 13, fontWeight: 700, color: T.textWh,
                      overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                    }} title={r.name}>{r.name}</span>
                  </div>

                  {cols.map(col => {
                    const savedAddr = savedForCol(col.id);
                    const hasAddr = Boolean(savedAddr);
                    const tagName = `STATION_${r.stationId}_SET_${PAGE_ID}_${col.id}`;

                    if (col.kind === 'input') {
                      return (
                        <div key={col.id}>
                          {!frozenView && (
                            <input value={draftAddrs[col.id]?.[r.stationId] ?? ''} placeholder="address"
                              onChange={e => setDraftAddrs(prev => ({ ...prev, [col.id]: { ...(prev[col.id] || {}), [r.stationId]: e.target.value } }))}
                              onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()}
                              style={addrInput()} />
                          )}
                          <div style={frozenView ? { ...liveValueStyle, fontSize: 15 } : liveValueStyle}>
                            {hasAddr ? (liveOf(tagName) ?? '—') : '—'}
                          </div>
                        </div>
                      );
                    }

                    if (col.kind === 'push') {
                      return (
                        <div key={col.id}>
                          {!frozenView && (
                            <input value={draftAddrs[col.id]?.[r.stationId] ?? ''} placeholder="address"
                              onChange={e => setDraftAddrs(prev => ({ ...prev, [col.id]: { ...(prev[col.id] || {}), [r.stationId]: e.target.value } }))}
                              onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()}
                              style={{ ...addrInput(), marginBottom: 4 }} />
                          )}
                          <button
                            disabled={!hasAddr}
                            onClick={() => writeValue(col, r.stationId, r.name, col.writeValue ?? '1')}
                            title={hasAddr ? `Write ${col.writeValue ?? '1'} to ${col.label}` : 'Address not configured'}
                            style={{
                              width: '100%', padding: '6px 8px', fontSize: 11.5, fontWeight: 700,
                              fontFamily: 'inherit', borderRadius: 6, border: 'none', color: '#FFFFFF',
                              cursor: hasAddr ? 'pointer' : 'default',
                              background: hasAddr ? T.accent : T.textDim,
                            }}
                          >⏻ {col.label}</button>
                        </div>
                      );
                    }

                    if (col.kind === 'radio') {
                      // a 2-position rotary switch, same component/look as
                      // the Man/Auto, Manual On/Off switches already used on
                      // Spray Pump/Dunking (on request, "like rotary" — not
                      // flat buttons). Left = option 1, right = option 2;
                      // one click flips to the other position and writes
                      // ITS value, same write path push uses.
                      const liveNum = hasAddr ? liveOf(tagName) : null;
                      const opts = col.options || [];
                      const isRight = liveNum != null && opts[1] != null && String(liveNum) === String(Number(opts[1].value));
                      return (
                        <div key={col.id}>
                          {!frozenView && (
                            <input value={draftAddrs[col.id]?.[r.stationId] ?? ''} placeholder="address"
                              onChange={e => setDraftAddrs(prev => ({ ...prev, [col.id]: { ...(prev[col.id] || {}), [r.stationId]: e.target.value } }))}
                              onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()}
                              style={{ ...addrInput(), marginBottom: 4 }} />
                          )}
                          <div style={{ display: 'flex', justifyContent: 'center', opacity: hasAddr ? 1 : 0.4 }}>
                            <RotarySwitch
                              label={`${r.name} ${col.label}`}
                              leftLabel={opts[0]?.label || 'A'} rightLabel={opts[1]?.label || 'B'}
                              isRight={isRight}
                              onToggle={() => {
                                if (!hasAddr) return;
                                const target = isRight ? opts[0] : opts[1];
                                if (target) writeValue(col, r.stationId, r.name, target.value);
                              }}
                            />
                          </div>
                        </div>
                      );
                    }

                    // led — a bit/bool status light (StatusLed + ledState,
                    // the same helpers every other LED in the app reads
                    // from). Read Only just displays it; Read/Write also
                    // makes it clickable — a click writes the OPPOSITE
                    // boolean to the SAME address it reads from, the
                    // common real-plant "status and command on one bit
                    // coil" shape.
                    {
                      const state = hasAddr ? ledStateOf(tagIndex, grpcConnected, tagName) : 'unknown';
                      const rw = col.access === 'rw';
                      const led = <StatusLed label={`${r.name} ${col.label}`} state={state} shape="rect" />;
                      return (
                        <div key={col.id}>
                          {!frozenView && (
                            <input value={draftAddrs[col.id]?.[r.stationId] ?? ''} placeholder="address"
                              onChange={e => setDraftAddrs(prev => ({ ...prev, [col.id]: { ...(prev[col.id] || {}), [r.stationId]: e.target.value } }))}
                              onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()}
                              style={{ ...addrInput(), marginBottom: 4 }} />
                          )}
                          <div style={{ display: 'flex', justifyContent: 'center', opacity: (rw && !hasAddr) ? 0.4 : 1 }}>
                            {rw ? (
                              <button
                                disabled={!hasAddr}
                                onClick={() => writeValue(col, r.stationId, r.name, state === 'on' ? '0' : '1')}
                                title={hasAddr ? `Click to turn ${state === 'on' ? 'OFF' : 'ON'}` : 'Address not configured'}
                                style={{ background: 'none', border: 'none', padding: 0, cursor: hasAddr ? 'pointer' : 'default' }}
                              >{led}</button>
                            ) : led}
                          </div>
                        </div>
                      );
                    }
                  })}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {!frozenView && rows.length > 0 && cols.length > 0 && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 12, marginTop: 14 }}>
          {saved && <span style={{ fontSize: 12, fontWeight: 700, color: T.ok }}>✔ Saved</span>}
          <button onClick={handleSave} style={{
            padding: '10px 32px', fontSize: 13, fontWeight: 700,
            background: T.accent, border: 'none', color: '#FFFFFF',
            cursor: 'pointer', borderRadius: 6, fontFamily: 'inherit',
            boxShadow: `0 0 18px ${T.accent}55`,
          }}>✔ Save</button>
        </div>
      )}

      <CenterToast toast={toast} onClose={() => setToast(null)} />
    </div>
  );
}
