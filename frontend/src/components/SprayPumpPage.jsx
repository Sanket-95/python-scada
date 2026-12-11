import { useEffect, useState } from 'react';
import RotarySwitch from './RotarySwitch';
import StatusLed from './StatusLed';
import {
  DEFAULT_PUMPS, DEFAULT_SPRAY_PUMP_COLUMNS, ledState, loadSprayPumpSwitches, saveSprayPumpSwitches,
} from '../config/sprayPumps';
import {
  TAG_DATA_TYPES, getSettingsFieldAddress, setSettingsFieldAddress,
  setSettingsFieldType,
} from '../config/tagConfig';

const T = {
  panelBg: '#FFFFFF', cardBg: '#F4F5FA', cardHdr: '#E8EBF4', border: '#C4C8D4',
  accent: '#1565C0', ok: '#2E7D32', textWh: '#1A2035', textDim: '#8090A8', danger: '#C62828',
};

const PAGE_ID = 'spray-pump';
const COL_KINDS = [
  { id: 'indicator', label: 'Indicator' },
  { id: 'rotary', label: 'Rotary Switch' },
];

const addrInput = () => ({
  width: '100%', boxSizing: 'border-box', padding: '6px 8px', fontSize: 11.5, fontWeight: 600,
  fontFamily: 'inherit', textAlign: 'center', outline: 'none', borderRadius: 6,
  background: '#FFFFFF', color: T.textWh, border: `1.5px solid ${T.border}`,
});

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
          width: '100%', boxSizing: 'border-box', padding: '4px 6px', fontSize: 10, fontWeight: 600,
          fontFamily: 'inherit', textAlign: 'center', outline: 'none', borderRadius: 4,
          background: '#FFFFFF', color: T.textDim, border: `1px solid ${T.border}`, letterSpacing: 0.3,
        }} />
      {error && <div style={{ fontSize: 9, color: T.danger, textAlign: 'center', marginTop: 2 }}>{error}</div>}
    </div>
  );
}

function FieldTypeSelect({ value, onChange }) {
  return (
    <select value={value} onChange={e => onChange(e.target.value)} style={{
      width: '100%', boxSizing: 'border-box', padding: '3px 4px', fontSize: 9.5, fontWeight: 700,
      fontFamily: 'inherit', textAlign: 'center', outline: 'none', borderRadius: 5, marginTop: 4,
      background: '#FFFFFF', color: T.accent, border: `1px solid ${T.border}`,
    }}>
      {TAG_DATA_TYPES.map(t => <option key={t.id} value={t.id}>{t.id}</option>)}
    </select>
  );
}

// Centered write-result toast — same shape every other live-write Settings
// screen in this app (Temperature/Rectifier) already uses.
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
        {toast.message && <div style={{ fontSize: 12, color: '#3A4F6A', lineHeight: 1.5, marginTop: 6 }}>{toast.message}</div>}
      </div>
    </div>
  );
}

// "+ Add Pump" — label + station number, same minimal shape as every other
// dynamic row list's add form in this app.
function AddPumpForm({ onAdd }) {
  const [label, setLabel] = useState('');
  const [station, setStation] = useState('');
  const submit = () => {
    const trimmed = label.trim();
    if (!trimmed) return;
    onAdd(trimmed, station.trim());
    setLabel('');
    setStation('');
  };
  return (
    <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
      <input value={label} placeholder="New pump name, e.g. Spray Pump 3" onChange={e => setLabel(e.target.value)}
        onKeyDown={e => e.key === 'Enter' && submit()}
        style={{ ...addrInput(), textAlign: 'left', flex: 1 }} />
      <input value={station} placeholder="Stn no." onChange={e => setStation(e.target.value)}
        onKeyDown={e => e.key === 'Enter' && submit()}
        style={{ ...addrInput(), width: 90 }} />
      <button onClick={submit} style={{
        padding: '8px 18px', fontSize: 12.5, fontWeight: 700,
        background: T.accent, border: 'none', color: '#FFFFFF',
        cursor: 'pointer', borderRadius: 6, fontFamily: 'inherit', whiteSpace: 'nowrap',
      }}>+ Add Pump</button>
    </div>
  );
}

// "+ Add Column" — label + kind (Indicator / Rotary Switch), same shape as
// RectifierSettingsPage.jsx's own AddColumnForm, just 2 kinds instead of 4.
function AddColumnForm({ onAdd }) {
  const [label, setLabel] = useState('');
  const [kind, setKind] = useState('indicator');
  const submit = () => {
    const trimmed = label.trim();
    if (!trimmed) return;
    onAdd(trimmed, kind);
    setLabel('');
    setKind('indicator');
  };
  return (
    <div style={{
      display: 'flex', alignItems: 'flex-end', gap: 12, background: T.cardBg,
      border: `1px dashed ${T.border}`, borderRadius: 8, padding: '12px 16px', marginBottom: 14,
    }}>
      <div style={{ flex: 1 }}>
        <div style={{ fontSize: 10, fontWeight: 700, color: T.textDim, marginBottom: 4 }}>COLUMN LABEL</div>
        <input value={label} placeholder="e.g. Trip Status" onChange={e => setLabel(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && submit()}
          style={{ ...addrInput(), textAlign: 'left' }} />
      </div>
      <div>
        <div style={{ fontSize: 10, fontWeight: 700, color: T.textDim, marginBottom: 4 }}>COLUMN TYPE</div>
        <div style={{ display: 'flex', gap: 10 }}>
          {COL_KINDS.map(k => (
            <label key={k.id} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11.5, color: T.textWh, cursor: 'pointer' }}>
              <input type="radio" name="spray-col-kind" checked={kind === k.id} onChange={() => setKind(k.id)} />
              {k.label}
            </label>
          ))}
        </div>
      </div>
      <button onClick={submit} disabled={!label.trim()} style={{
        padding: '9px 20px', fontSize: 12.5, fontWeight: 700, cursor: label.trim() ? 'pointer' : 'default',
        fontFamily: 'inherit', borderRadius: 6, border: 'none', color: '#FFFFFF',
        background: label.trim() ? T.accent : T.textDim,
      }}>+ Add Column</button>
    </div>
  );
}

// grpcTags / grpcConnected / isFrozen / settingsFieldAddresses /
// onSaveSettingsFieldAddresses / settingsFieldTypes / onSaveSettingsFieldTypes
// come from the app shell through SettingsPage's pageContext — same props
// TemperatureSettingsPage.jsx uses, keyed by pump id instead of station id.
// sprayPumps/onSaveSprayPumps and sprayPumpColumns/onSaveSprayPumpColumns
// are this screen's own dynamic row/column lists (on request — "row and
// column add or remove"), same userCfg-backed shape as Rectifier Settings'
// rectifierColumns, just with the row axis ALSO configurable here (Rectifier's
// rows come from Mimic Page Config instead). Both column kinds can now
// configure a PLC address+type (on request, "like others") — an
// 'indicator' column shows a read-only StatusLed from it, same technique
// as Temperature's fields; a 'rotary' column, when an address IS
// configured, reads its live value to drive the switch position (0 =
// left, nonzero = right) and a click WRITES the opposite (same
// /api/settings-field/write path Rectifier's own radio-kind columns use).
// A rotary column left unconfigured falls back to a plain local on/off
// toggle (no PLC tag at all) — exactly how Man/Auto and Manual Off/On
// behaved before this, so nothing regresses for a column nobody's wired
// up yet. Defaults reproduce the screen's original fixed structure so
// nothing changes on first load.
export default function SprayPumpPage({
  grpcTags = {}, grpcConnected = false, isFrozen = false,
  sprayPumps = [], onSaveSprayPumps,
  sprayPumpColumns = [], onSaveSprayPumpColumns,
  settingsFieldAddresses = {}, onSaveSettingsFieldAddresses,
  settingsFieldTypes = {}, onSaveSettingsFieldTypes,
}) {
  // Local draft — nothing persists until "✔ Save" (Gotcha #7 shape, same as
  // every other multi-field Save button in this app).
  const [draftPumps, setDraftPumps] = useState(() => sprayPumps.map(p => ({ ...p })));
  const [draftColumns, setDraftColumns] = useState(() => sprayPumpColumns.map(c => ({ ...c })));
  const [draftAddrs, setDraftAddrs] = useState(() => {
    const byField = settingsFieldAddresses[PAGE_ID] || {};
    const init = {};
    Object.entries(byField).forEach(([colId, byPump]) => { init[colId] = { ...byPump }; });
    return init;
  });
  const [draftTypes, setDraftTypes] = useState(() => ({ ...(settingsFieldTypes[PAGE_ID] || {}) }));
  const [saved, setSaved] = useState(false);
  const [toast, setToast] = useState(null);

  // Rotary switch positions — only used as a FALLBACK for a rotary column
  // with no PLC address configured (purely local operator state,
  // independent of the draft/Save flow above: flipping one takes effect
  // immediately, it's not "configuration"). Once an address is configured,
  // the live tag value drives the switch instead — see the render below.
  const [switches, setSwitches] = useState(() => loadSprayPumpSwitches(draftPumps, draftColumns));

  const flip = (pumpId, colId) => setSwitches(prev => {
    const cur = prev[pumpId]?.[colId] || 'left';
    const next = {
      ...prev,
      [pumpId]: { ...prev[pumpId], [colId]: cur === 'left' ? 'right' : 'left' },
    };
    saveSprayPumpSwitches(next);
    return next;
  });

  const addPump = (label, station) => {
    const base = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'pump';
    let id = base, n = 1;
    while (draftPumps.some(p => p.id === id)) id = `${base}_${n++}`;
    setDraftPumps(prev => [...prev, { id, label, station }]);
  };

  const removePump = id => {
    if (!window.confirm('Remove this pump? Its configured addresses stay saved but will no longer be shown.')) return;
    setDraftPumps(prev => prev.filter(p => p.id !== id));
  };

  const addColumn = (label, kind) => {
    const base = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'col';
    let id = base, n = 1;
    while (draftColumns.some(c => c.id === id)) id = `${base}_${n++}`;
    const col = kind === 'rotary' ? { id, label, kind, leftLabel: 'OFF', rightLabel: 'ON' } : { id, label, kind };
    setDraftColumns(prev => [...prev, col]);
    setDraftTypes(prev => ({ ...prev, [id]: kind === 'indicator' ? 'bool' : 'int16' }));
  };

  const removeColumn = id => {
    if (!window.confirm('Remove this column? Its configured addresses for every pump stay saved but will no longer be shown.')) return;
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
      draftPumps.forEach((p, i) => { next[colId][p.id] = `${prefix}${String(base + i).padStart(width, '0')}`; });
      return next;
    });
  };

  const handleSave = () => {
    onSaveSprayPumps?.(draftPumps);
    onSaveSprayPumpColumns?.(draftColumns);

    let nextAddrs = settingsFieldAddresses;
    draftColumns.forEach(col => {
      draftPumps.forEach(p => {
        nextAddrs = setSettingsFieldAddress(nextAddrs, PAGE_ID, col.id, p.id, draftAddrs[col.id]?.[p.id] ?? '');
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

  // Live numeric read — used by a configured rotary column to drive its
  // switch position (0 = left, nonzero = right).
  const liveOf = tagName => {
    const live = grpcConnected ? grpcTags[tagName] : null;
    const num = live ? Number(live.value) : NaN;
    return Number.isFinite(num) ? num : null;
  };

  // Same generic write path Temperature/Rectifier's own live-write fields
  // already use — no backend change needed.
  const writeValue = (col, pumpId, pumpName, value) => {
    if (!window.confirm(`Write ${value} to ${col.label} for ${pumpName}?`)) return;
    fetch('/api/settings-field/write', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pageId: PAGE_ID, fieldId: col.id, stationId: pumpId, value: Number(value) }),
    })
      .then(res => res.ok ? res.json() : res.json().catch(() => ({})).then(e => Promise.reject(new Error(e.detail || `HTTP ${res.status}`))))
      .then(() => setToast({ kind: 'success', title: `${col.label} written to PLC`, message: `${pumpName}: ${value}` }))
      .catch(e => setToast({ kind: 'error', title: 'Write failed', message: e.message }));
  };

  const gridCols = `210px ${draftColumns.map(() => '150px').join(' ')}`;

  return (
    <div style={{ maxWidth: Math.max(900, 260 + draftColumns.length * 150), margin: '0 auto', overflowX: 'auto' }}>
      {!isFrozen && <AddPumpForm onAdd={addPump} />}
      {!isFrozen && <AddColumnForm onAdd={addColumn} />}

      {draftPumps.length === 0 ? (
        <div style={{
          background: T.panelBg, border: `1px dashed ${T.border}`, borderRadius: 10,
          padding: '32px 24px', textAlign: 'center', color: T.textDim, fontSize: 13,
        }}>
          No pumps configured — use "+ Add Pump" above.
        </div>
      ) : (
        <div style={{ minWidth: 500, background: T.panelBg, border: `1px solid ${T.border}`, borderRadius: 10, overflow: 'hidden' }}>
          <div style={{
            display: 'grid', gridTemplateColumns: gridCols, gap: 12, padding: '11px 16px',
            background: T.cardHdr, borderBottom: `2px solid ${T.accent}`,
            fontSize: 10.5, fontWeight: 800, letterSpacing: 1, color: T.accent,
          }}>
            <div>PUMP</div>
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
                {!isFrozen && col.kind === 'indicator' && <>
                  <StartAddrBox onFill={(p, d) => fillAddrsFrom(col.id, p, d)} />
                  <FieldTypeSelect value={draftTypes[col.id] || 'bool'} onChange={v => setDraftTypes(prev => ({ ...prev, [col.id]: v }))} />
                </>}
                {!isFrozen && col.kind === 'rotary' && (
                  <>
                    <div style={{ display: 'flex', gap: 3, marginTop: 4 }}>
                      <input value={col.leftLabel} placeholder="left"
                        onChange={e => updateColumn(col.id, { leftLabel: e.target.value })}
                        style={{ ...addrInput(), fontSize: 9.5, padding: '3px 4px', flex: 1 }} />
                      <input value={col.rightLabel} placeholder="right"
                        onChange={e => updateColumn(col.id, { rightLabel: e.target.value })}
                        style={{ ...addrInput(), fontSize: 9.5, padding: '3px 4px', flex: 1 }} />
                    </div>
                    <StartAddrBox onFill={(p, d) => fillAddrsFrom(col.id, p, d)} />
                    <FieldTypeSelect value={draftTypes[col.id] || 'int16'} onChange={v => setDraftTypes(prev => ({ ...prev, [col.id]: v }))} />
                    <div style={{ fontSize: 8, color: T.textDim, marginTop: 2 }}>no address = plain local toggle</div>
                  </>
                )}
              </div>
            ))}
          </div>

          {draftPumps.map((pump, i) => {
            const title = `${pump.label}${pump.station ? ` (Stn ${pump.station})` : ''}`;
            return (
              <div key={pump.id} style={{
                display: 'grid', gridTemplateColumns: gridCols, gap: 12, alignItems: 'center',
                padding: '14px 16px', background: i % 2 ? T.cardBg : T.panelBg,
                borderBottom: i < draftPumps.length - 1 ? `1px solid ${T.border}55` : 'none',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                  {!isFrozen && (
                    <button onClick={() => removePump(pump.id)} title="Remove pump" style={{
                      flexShrink: 0, width: 18, height: 18, lineHeight: '15px', fontSize: 11,
                      border: `1px solid ${T.danger}`, color: T.danger, background: '#FFFFFF',
                      borderRadius: '50%', cursor: 'pointer', padding: 0,
                    }}>✕</button>
                  )}
                  <span style={{
                    fontSize: 14, fontWeight: 700, color: T.textWh,
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  }} title={title}>{title}</span>
                </div>

                {draftColumns.map(col => {
                  const addr = getSettingsFieldAddress(settingsFieldAddresses, PAGE_ID, col.id, pump.id);
                  const hasAddr = Boolean(addr);
                  const tagName = `STATION_${pump.id}_SET_${PAGE_ID}_${col.id}`;

                  if (col.kind === 'rotary') {
                    const liveNum = hasAddr ? liveOf(tagName) : null;
                    const isRight = hasAddr ? (liveNum != null && liveNum !== 0) : switches[pump.id]?.[col.id] === 'right';
                    const onToggle = hasAddr
                      ? () => writeValue(col, pump.id, title, isRight ? '0' : '1')
                      : () => flip(pump.id, col.id);
                    return (
                      <div key={col.id}>
                        <div style={{ display: 'flex', justifyContent: 'center', opacity: hasAddr && liveNum == null ? 0.4 : 1 }}>
                          <RotarySwitch
                            label={`${title} ${col.label}`} leftLabel={col.leftLabel} rightLabel={col.rightLabel}
                            isRight={isRight} onToggle={onToggle}
                          />
                        </div>
                        {!isFrozen && (
                          <input
                            value={draftAddrs[col.id]?.[pump.id] ?? ''} placeholder="address (optional)"
                            onChange={e => setDraftAddrs(prev => ({ ...prev, [col.id]: { ...(prev[col.id] || {}), [pump.id]: e.target.value } }))}
                            onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()}
                            style={{ ...addrInput(), marginTop: 6 }}
                          />
                        )}
                      </div>
                    );
                  }
                  return (
                    <div key={col.id}>
                      <StatusLed label={`${title} ${col.label}`} state={hasAddr ? ledState(grpcTags, grpcConnected, tagName) : 'unknown'} />
                      {!isFrozen && (
                        <input
                          value={draftAddrs[col.id]?.[pump.id] ?? ''} placeholder="address"
                          onChange={e => setDraftAddrs(prev => ({ ...prev, [col.id]: { ...(prev[col.id] || {}), [pump.id]: e.target.value } }))}
                          onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()}
                          style={{ ...addrInput(), marginTop: 6 }}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}

      {!isFrozen && (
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
