import { useEffect, useMemo, useState } from 'react';
import RotarySwitch from './RotarySwitch';
import StatusLed from './StatusLed';
import {
  DEFAULT_DRIP_TRAY_COLUMNS, loadDripTraySwitches, saveDripTraySwitches,
} from '../config/dripTrays';
import {
  TAG_DATA_TYPES, getSettingsFieldAddress, setSettingsFieldAddress,
  setSettingsFieldType,
} from '../config/tagConfig';
import { indexTags, ledStateOf } from '../config/ledState';

const T = {
  panelBg: '#FFFFFF', cardBg: '#F4F5FA', cardHdr: '#E8EBF4', border: '#C4C8D4',
  accent: '#1565C0', ok: '#2E7D32', warn: '#E65100', danger: '#C62828',
  textWh: '#1A2035', textLt: '#3A4F6A', textDim: '#8090A8',
};

const PAGE_ID = 'drip-tray-bypass';
const COL_KINDS = [
  { id: 'input', label: 'Input Field' },
  { id: 'button', label: 'Button' },
  { id: 'indicator', label: 'Indicator' },
  { id: 'rotary', label: 'Rotary Switch' },
];

const addrInput = () => ({
  width: '100%', boxSizing: 'border-box', padding: '6px 8px', fontSize: 12.5, fontWeight: 600,
  fontFamily: 'inherit', textAlign: 'center', outline: 'none', borderRadius: 6,
  background: '#FFFFFF', color: T.textWh, border: `1.5px solid ${T.border}`,
});
const liveValueStyle = { textAlign: 'center', fontSize: 11, fontWeight: 700, color: T.ok, marginTop: 3 };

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

// "+ Add Row" — for an EXTRA row beyond the real Mimic-configured station
// list (on request, "rest of stations can add or remove option here");
// the Mimic-sourced rows aren't removable from this screen at all, same
// "config pages configure, this page shows it" split as Rectifier
// Settings' own station list.
function AddRowForm({ onAdd }) {
  const [label, setLabel] = useState('');
  const submit = () => {
    const trimmed = label.trim();
    if (!trimmed) return;
    onAdd(trimmed);
    setLabel('');
  };
  return (
    <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
      <input value={label} placeholder="New row name, e.g. Drip Tray 31" onChange={e => setLabel(e.target.value)}
        onKeyDown={e => e.key === 'Enter' && submit()}
        style={{ ...addrInput(), textAlign: 'left', flex: 1 }} />
      <button onClick={submit} style={{
        padding: '8px 18px', fontSize: 12.5, fontWeight: 700,
        background: T.accent, border: 'none', color: '#FFFFFF',
        cursor: 'pointer', borderRadius: 6, fontFamily: 'inherit', whiteSpace: 'nowrap',
      }}>+ Add Row</button>
    </div>
  );
}

// "+ Add Column" — label + one of 4 kinds, same shape/terminology as
// RectifierSettingsPage.jsx's own AddColumnForm (input/push/radio/led
// there), renamed here to match this request's own wording.
function AddColumnForm({ onAdd }) {
  const [label, setLabel] = useState('');
  const [kind, setKind] = useState('input');
  const [access, setAccess] = useState('ro');
  const submit = () => {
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
        <input value={label} placeholder="e.g. Drain Valve" onChange={e => setLabel(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && submit()}
          style={{ ...addrInput(), textAlign: 'left' }} />
      </div>
      <div>
        <div style={{ fontSize: 10, fontWeight: 700, color: T.textDim, marginBottom: 4 }}>COLUMN TYPE</div>
        <div style={{ display: 'flex', gap: 10 }}>
          {COL_KINDS.map(k => (
            <label key={k.id} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11.5, color: T.textWh, cursor: 'pointer' }}>
              <input type="radio" name="drip-col-kind" checked={kind === k.id} onChange={() => setKind(k.id)} />
              {k.label}
            </label>
          ))}
        </div>
      </div>
      {kind === 'indicator' && (
        <div>
          <div style={{ fontSize: 10, fontWeight: 700, color: T.textDim, marginBottom: 4 }}>ACCESS</div>
          <div style={{ display: 'flex', gap: 10 }}>
            {[['ro', 'Read Only'], ['rw', 'Read / Write']].map(([id, text]) => (
              <label key={id} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11.5, color: T.textWh, cursor: 'pointer' }}>
                <input type="radio" name="drip-col-access" checked={access === id} onChange={() => setAccess(id)} />
                {text}
              </label>
            ))}
          </div>
        </div>
      )}
      <button onClick={submit} disabled={!label.trim()} style={{
        padding: '9px 20px', fontSize: 12.5, fontWeight: 700, cursor: label.trim() ? 'pointer' : 'default',
        fontFamily: 'inherit', borderRadius: 6, border: 'none', color: '#FFFFFF',
        background: label.trim() ? T.accent : T.textDim,
      }}>+ Add Column</button>
    </div>
  );
}

// stations / stationNames / grpcTags / grpcConnected / isFrozen /
// settingsFieldAddresses / onSaveSettingsFieldAddresses / settingsFieldTypes /
// onSaveSettingsFieldTypes come from the app shell through SettingsPage's
// pageContext, same props TemperatureSettingsPage.jsx uses — `stations`/
// `stationNames` is the real Mimic Page Configuration list, which forms
// this screen's BASE rows (not removable here, see config/dripTrays.js).
// dripTrayExtraRows/onSaveDripTrayExtraRows is the additive, fully
// add/removable row list layered on top of that. dripTrayColumns/
// onSaveDripTrayColumns is the fully add/removable column list — defaults
// reproduce the screen's original fixed structure (BYPASS rotary + TOP
// DRIP TIME input) so nothing changes on first load.
export default function DripTrayBypassPage({
  stations = [], stationNames = [], grpcTags = {}, grpcConnected = false, isFrozen = false,
  dripTrayExtraRows = [], onSaveDripTrayExtraRows,
  dripTrayColumns = [], onSaveDripTrayColumns,
  settingsFieldAddresses = {}, onSaveSettingsFieldAddresses,
  settingsFieldTypes = {}, onSaveSettingsFieldTypes,
}) {
  // Local draft — nothing persists until "✔ Save" (Gotcha #7 shape, same
  // as every other multi-field Save button in this app). The Mimic-sourced
  // base rows are NOT part of any draft — they're read straight from
  // stations/stationNames every render, there's nothing to edit about them
  // here beyond their field values.
  const [draftExtraRows, setDraftExtraRows] = useState(() => dripTrayExtraRows.map(r => ({ ...r })));
  const [draftColumns, setDraftColumns] = useState(() => dripTrayColumns.map(c => ({ ...c, options: c.options ? c.options.map(o => ({ ...o })) : undefined })));
  const [draftAddrs, setDraftAddrs] = useState(() => {
    const byField = settingsFieldAddresses[PAGE_ID] || {};
    const init = {};
    Object.entries(byField).forEach(([colId, byRow]) => { init[colId] = { ...byRow }; });
    return init;
  });
  const [draftTypes, setDraftTypes] = useState(() => ({ ...(settingsFieldTypes[PAGE_ID] || {}) }));
  const [saved, setSaved] = useState(false);
  const [toast, setToast] = useState(null);

  const rows = useMemo(() => {
    const base = stations.map((st, i) => ({
      rowId: String(st.id), no: i + 1, name: stationNames[i] || `Station ${i + 1}`, extra: false,
    }));
    const extra = draftExtraRows.map((r, i) => ({
      rowId: r.id, no: base.length + i + 1, name: r.label, extra: true,
    }));
    return [...base, ...extra];
  }, [stations, stationNames, draftExtraRows]);

  // Rotary switch positions for a row with no PLC address configured —
  // purely local operator state, independent of the draft/Save flow above.
  const [switches, setSwitches] = useState(() => loadDripTraySwitches(rows.map(r => r.rowId), draftColumns));
  const flip = (rowId, colId) => setSwitches(prev => {
    const cur = prev[rowId]?.[colId] || 'left';
    const next = { ...prev, [rowId]: { ...prev[rowId], [colId]: cur === 'left' ? 'right' : 'left' } };
    saveDripTraySwitches(next);
    return next;
  });

  const addRow = label => {
    const base = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'row';
    let id = base, n = 1;
    while (draftExtraRows.some(r => r.id === id) || stations.some(st => String(st.id) === id)) id = `${base}_${n++}`;
    setDraftExtraRows(prev => [...prev, { id, label }]);
  };

  const removeRow = id => {
    if (!window.confirm('Remove this row? Its configured addresses stay saved but will no longer be shown.')) return;
    setDraftExtraRows(prev => prev.filter(r => r.id !== id));
  };

  const addColumn = (label, kind, access) => {
    const base = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'col';
    let id = base, n = 1;
    while (draftColumns.some(c => c.id === id)) id = `${base}_${n++}`;
    const col = { id, label, kind };
    if (kind === 'button') col.writeValue = '1';
    if (kind === 'rotary') { col.leftLabel = 'OFF'; col.rightLabel = 'ON'; }
    if (kind === 'indicator') col.access = access || 'ro';
    setDraftColumns(prev => [...prev, col]);
    setDraftTypes(prev => ({ ...prev, [id]: kind === 'indicator' ? 'bool' : 'int16' }));
  };

  const removeColumn = id => {
    if (!window.confirm('Remove this column? Its configured addresses for every row stay saved but will no longer be shown.')) return;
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
      rows.forEach((r, i) => { next[colId][r.rowId] = `${prefix}${String(base + i).padStart(width, '0')}`; });
      return next;
    });
  };

  const handleSave = () => {
    onSaveDripTrayExtraRows?.(draftExtraRows);
    onSaveDripTrayColumns?.(draftColumns);

    let nextAddrs = settingsFieldAddresses;
    draftColumns.forEach(col => {
      rows.forEach(r => {
        nextAddrs = setSettingsFieldAddress(nextAddrs, PAGE_ID, col.id, r.rowId, draftAddrs[col.id]?.[r.rowId] ?? '');
      });
    });
    onSaveSettingsFieldAddresses?.(nextAddrs);

    let nextTypes = settingsFieldTypes;
    draftColumns.forEach(col => {
      nextTypes = setSettingsFieldType(nextTypes, PAGE_ID, col.id, draftTypes[col.id] || (col.kind === 'indicator' ? 'bool' : 'int16'));
    });
    onSaveSettingsFieldTypes?.(nextTypes);

    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const liveOf = tagName => {
    const live = grpcConnected ? grpcTags[tagName] : null;
    const num = live ? Number(live.value) : NaN;
    return Number.isFinite(num) ? num : null;
  };

  const tagIndex = useMemo(() => indexTags(grpcTags), [grpcTags]);

  const writeValue = (col, rowId, rowName, value) => {
    if (!window.confirm(`Write ${value} to ${col.label} for ${rowName}?`)) return;
    fetch('/api/settings-field/write', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pageId: PAGE_ID, fieldId: col.id, stationId: rowId, value: Number(value) }),
    })
      .then(res => res.ok ? res.json() : res.json().catch(() => ({})).then(e => Promise.reject(new Error(e.detail || `HTTP ${res.status}`))))
      .then(() => setToast({ kind: 'success', title: `${col.label} written to PLC`, message: `${rowName}: ${value}` }))
      .catch(e => setToast({ kind: 'error', title: 'Write failed', message: e.message }));
  };

  const gridCols = `1fr ${draftColumns.map(() => '170px').join(' ')}`;

  return (
    <div style={{ maxWidth: Math.max(900, 260 + draftColumns.length * 170), margin: '0 auto' }}>
      <div style={{ fontSize: 12, color: T.textDim, marginBottom: 12 }}>
        {stations.length} station{stations.length === 1 ? '' : 's'} from Mimic Page Configuration, plus any extra rows added below.
      </div>

      {!isFrozen && <AddRowForm onAdd={addRow} />}
      {!isFrozen && <AddColumnForm onAdd={addColumn} />}

      {rows.length === 0 ? (
        <div style={{
          background: T.panelBg, border: `1px dashed ${T.border}`, borderRadius: 10,
          padding: '32px 24px', textAlign: 'center', color: T.textDim, fontSize: 13,
        }}>
          No stations configured on Mimic Page Configuration yet, and no extra rows added.
        </div>
      ) : draftColumns.length === 0 ? (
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
            <div>DRIP TRAY</div>
            {draftColumns.map(col => (
              <div key={col.id} style={{ textAlign: 'center', position: 'relative' }}>
                {!isFrozen && (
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
                {!isFrozen && (
                  <>
                    {col.kind === 'rotary' ? (
                      <div style={{ display: 'flex', gap: 3, marginTop: 4 }}>
                        <input value={col.leftLabel} placeholder="left"
                          onChange={e => updateColumn(col.id, { leftLabel: e.target.value })}
                          style={{ ...addrInput(), fontSize: 9.5, padding: '3px 4px', flex: 1 }} />
                        <input value={col.rightLabel} placeholder="right"
                          onChange={e => updateColumn(col.id, { rightLabel: e.target.value })}
                          style={{ ...addrInput(), fontSize: 9.5, padding: '3px 4px', flex: 1 }} />
                      </div>
                    ) : null}
                    <StartAddrBox onFill={(p, d) => fillAddrsFrom(col.id, p, d)} />
                    {col.kind === 'indicator' ? (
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
                    {col.kind === 'button' && (
                      <input value={col.writeValue ?? ''} placeholder="write value" onChange={e => updateColumn(col.id, { writeValue: e.target.value })}
                        style={{ ...addrInput(), fontSize: 10.5, padding: '3px 5px', marginTop: 4 }} />
                    )}
                    {col.kind === 'rotary' && (
                      <div style={{ fontSize: 8, color: T.textDim, marginTop: 2 }}>no address = plain local toggle</div>
                    )}
                  </>
                )}
              </div>
            ))}
          </div>

          <div style={{ maxHeight: 'calc(100vh - 360px)', minHeight: 200, overflowY: 'auto' }}>
            {rows.map(r => (
              <div key={r.rowId} style={{
                display: 'grid', gridTemplateColumns: gridCols, gap: 12, alignItems: 'center',
                padding: '7px 16px', borderBottom: `1px solid ${T.border}55`,
                background: r.no % 2 ? T.panelBg : T.cardBg,
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                  {!isFrozen && r.extra && (
                    <button onClick={() => removeRow(r.rowId)} title="Remove row" style={{
                      flexShrink: 0, width: 16, height: 16, lineHeight: '14px', fontSize: 10,
                      border: `1px solid ${T.danger}`, color: T.danger, background: '#FFFFFF',
                      borderRadius: '50%', cursor: 'pointer', padding: 0,
                    }}>✕</button>
                  )}
                  <span style={{
                    flexShrink: 0, minWidth: 26, textAlign: 'center', fontSize: 10.5, fontWeight: 800,
                    color: T.accent, background: '#E3F2FD', borderRadius: 4, padding: '2px 6px',
                  }}>{r.no}</span>
                  <span style={{
                    fontSize: 13, fontWeight: 700, color: T.textWh,
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  }} title={r.name}>{r.name}</span>
                </div>

                {draftColumns.map(col => {
                  const savedAddr = getSettingsFieldAddress(settingsFieldAddresses, PAGE_ID, col.id, r.rowId);
                  const hasAddr = Boolean(savedAddr);
                  const tagName = `STATION_${r.rowId}_SET_${PAGE_ID}_${col.id}`;

                  if (col.kind === 'input') {
                    return (
                      <div key={col.id}>
                        {!isFrozen && (
                          <input value={draftAddrs[col.id]?.[r.rowId] ?? ''} placeholder="address"
                            onChange={e => setDraftAddrs(prev => ({ ...prev, [col.id]: { ...(prev[col.id] || {}), [r.rowId]: e.target.value } }))}
                            onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()}
                            style={addrInput()} />
                        )}
                        <div style={isFrozen ? { ...liveValueStyle, fontSize: 14 } : liveValueStyle}>
                          {hasAddr ? (liveOf(tagName) ?? '—') : '—'}
                        </div>
                      </div>
                    );
                  }

                  if (col.kind === 'button') {
                    return (
                      <div key={col.id}>
                        {!isFrozen && (
                          <input value={draftAddrs[col.id]?.[r.rowId] ?? ''} placeholder="address"
                            onChange={e => setDraftAddrs(prev => ({ ...prev, [col.id]: { ...(prev[col.id] || {}), [r.rowId]: e.target.value } }))}
                            onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()}
                            style={{ ...addrInput(), marginBottom: 4 }} />
                        )}
                        <button
                          disabled={!hasAddr}
                          onClick={() => writeValue(col, r.rowId, r.name, col.writeValue ?? '1')}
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

                  if (col.kind === 'rotary') {
                    const liveNum = hasAddr ? liveOf(tagName) : null;
                    const isRight = hasAddr ? (liveNum != null && liveNum !== 0) : switches[r.rowId]?.[col.id] === 'right';
                    const onToggle = hasAddr
                      ? () => writeValue(col, r.rowId, r.name, isRight ? '0' : '1')
                      : () => flip(r.rowId, col.id);
                    return (
                      <div key={col.id}>
                        {!isFrozen && (
                          <input value={draftAddrs[col.id]?.[r.rowId] ?? ''} placeholder="address (optional)"
                            onChange={e => setDraftAddrs(prev => ({ ...prev, [col.id]: { ...(prev[col.id] || {}), [r.rowId]: e.target.value } }))}
                            onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()}
                            style={{ ...addrInput(), marginBottom: 4 }} />
                        )}
                        <div style={{ display: 'flex', justifyContent: 'center', opacity: hasAddr && liveNum == null ? 0.4 : 1 }}>
                          <RotarySwitch
                            label={`${r.name} ${col.label}`} leftLabel={col.leftLabel} rightLabel={col.rightLabel}
                            isRight={isRight} onToggle={onToggle}
                          />
                        </div>
                      </div>
                    );
                  }

                  // indicator — StatusLed + ledState, read-only or
                  // read/write (click writes the opposite boolean to the
                  // same address), same shape as Rectifier Settings' own
                  // led kind.
                  {
                    const state = hasAddr ? ledStateOf(tagIndex, grpcConnected, tagName) : 'unknown';
                    const rw = col.access === 'rw';
                    const led = <StatusLed label={`${r.name} ${col.label}`} state={state} shape="rect" />;
                    return (
                      <div key={col.id}>
                        {!isFrozen && (
                          <input value={draftAddrs[col.id]?.[r.rowId] ?? ''} placeholder="address"
                            onChange={e => setDraftAddrs(prev => ({ ...prev, [col.id]: { ...(prev[col.id] || {}), [r.rowId]: e.target.value } }))}
                            onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()}
                            style={{ ...addrInput(), marginBottom: 4 }} />
                        )}
                        <div style={{ display: 'flex', justifyContent: 'center', opacity: (rw && !hasAddr) ? 0.4 : 1 }}>
                          {rw ? (
                            <button
                              disabled={!hasAddr}
                              onClick={() => writeValue(col, r.rowId, r.name, state === 'on' ? '0' : '1')}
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
            ))}
          </div>
        </div>
      )}

      {!isFrozen && rows.length > 0 && draftColumns.length > 0 && (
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
