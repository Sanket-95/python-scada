import { memo, useMemo, useState } from 'react';
import {
  TAG_DATA_TYPES, getSettingsFieldAddress, setSettingsFieldAddress,
  getSettingsFieldType, setSettingsFieldType,
} from '../config/tagConfig';

const T = {
  panelBg: '#FFFFFF', cardBg: '#F4F5FA', cardHdr: '#E8EBF4', border: '#C4C8D4',
  accent: '#1565C0', ok: '#2E7D32', danger: '#C62828',
  textWh: '#1A2035', textLt: '#3A4F6A', textDim: '#8090A8',
};

const PAGE_ID = 'alarm-time';

const addrInput = () => ({
  width: '100%', boxSizing: 'border-box', padding: '6px 8px', fontSize: 12.5, fontWeight: 600,
  fontFamily: 'inherit', textAlign: 'center', outline: 'none', borderRadius: 6,
  background: '#FFFFFF', color: T.textWh, border: `1.5px solid ${T.border}`,
});

const liveValueStyle = { textAlign: 'center', fontSize: 11, fontWeight: 700, color: T.ok, marginTop: 3 };
const frozenValueStyle = { textAlign: 'center', fontSize: 15, fontWeight: 700, color: T.ok };

// Row label cell — row's own data type + array-fill box live here (not a
// column header), since rows, not columns, are the field on this screen —
// the transpose of TemperatureSettingsPage.jsx's layout, same underlying
// StartAddrBox/FieldTypeSelect mechanism.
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

// "+ Add Parameter" — on request, the row set itself (not just the wagon
// columns) is now configurable: any number of extra rows, plus the 5
// default ones, all independently removable (see Row's own × below and
// removeRow in the main component).
function AddRowForm({ onAdd }) {
  const [label, setLabel] = useState('');
  const add = () => {
    const trimmed = label.trim();
    if (!trimmed) return;
    onAdd(trimmed);
    setLabel('');
  };
  return (
    <div style={{
      display: 'flex', alignItems: 'flex-end', gap: 12, background: T.cardBg,
      border: `1px dashed ${T.border}`, borderRadius: 8, padding: '12px 16px', marginBottom: 14,
    }}>
      <div style={{ flex: 1, maxWidth: 320 }}>
        <div style={{ fontSize: 10, fontWeight: 700, color: T.textDim, marginBottom: 4 }}>PARAMETER NAME</div>
        <input value={label} placeholder="e.g. Fast Forward" onChange={e => setLabel(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && add()}
          style={{ ...addrInput(), textAlign: 'left' }} />
      </div>
      <button onClick={add} disabled={!label.trim()} style={{
        padding: '9px 20px', fontSize: 12.5, fontWeight: 700, cursor: label.trim() ? 'pointer' : 'default',
        fontFamily: 'inherit', borderRadius: 6, border: 'none', color: '#FFFFFF',
        background: label.trim() ? T.accent : T.textDim,
      }}>+ Add Parameter</button>
    </div>
  );
}

const Row = memo(function Row({ frozen, no, label, type, onChangeType, onFill, onRemove, wagons, addrs, lives, onChangeAddr }) {
  return (
    <div style={{
      display: 'grid', gridTemplateColumns: `220px repeat(${wagons.length}, 1fr)`, gap: 12, alignItems: 'center',
      padding: '7px 16px', borderBottom: `1px solid ${T.border}55`,
      background: no % 2 ? T.panelBg : T.cardBg,
    }}>
      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ fontSize: 13, fontWeight: 700, color: T.textWh }}>{label}</span>
          {!frozen && (
            <button onClick={onRemove} title="Remove this parameter" style={{
              width: 18, height: 18, lineHeight: '16px', borderRadius: '50%', border: `1px solid ${T.danger}`,
              background: '#FFFFFF', color: T.danger, fontSize: 11, fontWeight: 700, cursor: 'pointer', padding: 0,
            }}>×</button>
          )}
        </div>
        {!frozen && <>
          <FieldTypeSelect value={type} onChange={onChangeType} />
          <StartAddrBox onFill={onFill} />
        </>}
      </div>
      {wagons.map(w => (
        frozen ? (
          <div key={w.id} style={frozenValueStyle}>{lives[w.id]}</div>
        ) : (
          <div key={w.id}>
            <input value={addrs[w.id] || ''} placeholder="address" style={addrInput()}
              onChange={e => onChangeAddr(w.id, e.target.value)}
              onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()} />
            <div style={liveValueStyle}>{lives[w.id]}</div>
          </div>
        )
      ))}
    </div>
  );
});

// wagons / grpcTags / grpcConnected / isFrozen / settingsFieldAddresses /
// onSaveSettingsFieldAddresses / settingsFieldTypes / onSaveSettingsFieldTypes
// come from the app shell through SettingsPage's pageContext — same props
// TemperatureSettingsPage.jsx uses, just keyed by wagon id here instead of
// station id (tagConfig.js's getter/setter helpers don't care which).
// alarmTimeRows/onSaveAlarmTimeRows is the row set itself — on request,
// "+Add Parameter"/× remove, same userCfg-backed shape as Rectifier
// Settings' own dynamic column list (rectifierColumns), just rows instead
// of columns — see WagonScada3D.jsx's handleSaveAlarmTimeRows.
export default function AlarmTimeSettingsPage({
  wagons = [], grpcTags = {}, grpcConnected = false, isFrozen = false,
  alarmTimeRows = [], onSaveAlarmTimeRows,
  settingsFieldAddresses = {}, onSaveSettingsFieldAddresses,
  settingsFieldTypes = {}, onSaveSettingsFieldTypes,
}) {
  const liveOf = tagName => {
    const live = grpcConnected ? grpcTags[tagName] : null;
    const num = live ? Number(live.value) : NaN;
    return Number.isFinite(num) ? num.toFixed(1) : '—';
  };

  const addRow = label => {
    const base = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'param';
    let id = base, n = 1;
    while (alarmTimeRows.some(r => r.id === id)) id = `${base}_${n++}`;
    onSaveAlarmTimeRows?.([...alarmTimeRows, { id, label }]);
  };

  const removeRow = id => {
    if (!window.confirm('Remove this parameter row? Its configured addresses for every wagon stay saved but will no longer be shown.')) return;
    onSaveAlarmTimeRows?.(alarmTimeRows.filter(r => r.id !== id));
  };

  const rows = useMemo(() => alarmTimeRows.map((r, i) => {
    const addrs = {};
    const lives = {};
    wagons.forEach(w => {
      const addr = getSettingsFieldAddress(settingsFieldAddresses, PAGE_ID, r.id, w.id);
      addrs[w.id] = addr;
      lives[w.id] = addr ? liveOf(`STATION_${w.id}_SET_${PAGE_ID}_${r.id}`) : '—';
    });
    return {
      ...r, no: i, addrs,
      type: getSettingsFieldType(settingsFieldTypes, PAGE_ID, r.id),
      lives,
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [alarmTimeRows, settingsFieldAddresses, settingsFieldTypes, wagons, grpcTags, grpcConnected]);

  const setAddr = (rowId, wagonId, address) => {
    onSaveSettingsFieldAddresses?.(setSettingsFieldAddress(settingsFieldAddresses, PAGE_ID, rowId, wagonId, address));
  };
  const setType = (rowId, dataType) => {
    onSaveSettingsFieldTypes?.(setSettingsFieldType(settingsFieldTypes, PAGE_ID, rowId, dataType));
  };

  // Builds the WHOLE updated addresses object in one local pass before
  // saving once — same Gotcha #7 shape TemperatureSettingsPage.jsx's own
  // fillFrom uses (calling the save prop once per wagon in the loop would
  // silently keep only the last one).
  const fillFrom = (rowId, prefix, startDigits) => {
    const width = startDigits.length;
    const base = parseInt(startDigits, 10);
    let next = settingsFieldAddresses;
    wagons.forEach((w, i) => {
      const address = `${prefix}${String(base + i).padStart(width, '0')}`;
      next = setSettingsFieldAddress(next, PAGE_ID, rowId, w.id, address);
    });
    onSaveSettingsFieldAddresses?.(next);
  };

  return (
    <div style={{ maxWidth: 1000, margin: '0 auto', overflowX: 'auto' }}>
      {!isFrozen && <AddRowForm onAdd={addRow} />}
      {wagons.length === 0 ? (
        <div style={{
          background: T.panelBg, border: `1px dashed ${T.border}`, borderRadius: 10,
          padding: '32px 24px', textAlign: 'center', color: T.textDim, fontSize: 13,
        }}>
          No wagons are configured yet — add them from Wagon Tags configuration first.
        </div>
      ) : rows.length === 0 ? (
        <div style={{
          background: T.panelBg, border: `1px dashed ${T.border}`, borderRadius: 10,
          padding: '32px 24px', textAlign: 'center', color: T.textDim, fontSize: 13,
        }}>
          No parameter rows configured — add one above.
        </div>
      ) : (
        <div style={{ minWidth: 220 + wagons.length * 140, background: T.panelBg, border: `1px solid ${T.border}`, borderRadius: 10, overflow: 'hidden' }}>
          <div style={{
            display: 'grid', gridTemplateColumns: `220px repeat(${wagons.length}, 1fr)`, gap: 12, padding: '11px 16px',
            background: T.cardHdr, borderBottom: `2px solid ${T.accent}`,
            fontSize: 10.5, fontWeight: 800, letterSpacing: 1, color: T.accent,
          }}>
            <div>ALARM TIME</div>
            {wagons.map(w => <div key={w.id} style={{ textAlign: 'center' }}>{w.label}</div>)}
          </div>
          <div style={{ maxHeight: 'calc(100vh - 300px)', minHeight: 200, overflowY: 'auto' }}>
            {rows.map(r => (
              <Row
                key={r.id} frozen={isFrozen} no={r.no} label={r.label} type={r.type}
                onChangeType={v => setType(r.id, v)} onFill={(p, d) => fillFrom(r.id, p, d)}
                onRemove={() => removeRow(r.id)}
                wagons={wagons} addrs={r.addrs} lives={r.lives}
                onChangeAddr={(wagonId, v) => setAddr(r.id, wagonId, v)}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
