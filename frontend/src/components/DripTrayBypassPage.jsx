import { memo, useCallback, useMemo, useState } from 'react';
import RotarySwitch from './RotarySwitch';
import { loadDripBypass, saveDripBypass } from '../config/dripTrays';
import {
  TAG_DATA_TYPES, getSettingsFieldAddress, setSettingsFieldAddress,
  getSettingsFieldType, setSettingsFieldType,
} from '../config/tagConfig';

const T = {
  panelBg: '#FFFFFF', cardBg: '#F4F5FA', cardHdr: '#E8EBF4', border: '#C4C8D4',
  accent: '#1565C0', ok: '#2E7D32', danger: '#C62828',
  textWh: '#1A2035', textDim: '#8090A8',
};

const PAGE_ID = 'drip-tray-bypass';
const FIELD_ID = 'topDripTime';
const COLS = '1fr 130px 170px';

const addrInput = () => ({
  width: '100%', boxSizing: 'border-box', padding: '7px 10px', fontSize: 13, fontWeight: 600,
  fontFamily: 'inherit', textAlign: 'center', outline: 'none', borderRadius: 6,
  background: '#FFFFFF', color: T.textWh, border: `1.5px solid ${T.border}`,
});
const liveValueStyle = { textAlign: 'center', fontSize: 11, fontWeight: 700, color: T.ok, marginTop: 3 };
const frozenValueStyle = { textAlign: 'center', fontSize: 14, fontWeight: 700, color: T.ok };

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
          background: '#FFFFFF', color: T.textDim, border: `1px solid ${T.border}`, letterSpacing: 0.3,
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

const Row = memo(function Row({ frozen, n, name, bypassOn, addr, live, onToggle, onAddr }) {
  return (
    <div style={{
      display: 'grid', gridTemplateColumns: COLS, gap: 12, alignItems: 'center',
      padding: '6px 16px', borderBottom: `1px solid ${T.border}55`,
      background: n % 2 ? T.panelBg : T.cardBg,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
        <span style={{
          flexShrink: 0, minWidth: 26, textAlign: 'center', fontSize: 10.5, fontWeight: 800,
          color: T.accent, background: '#E3F2FD', borderRadius: 4, padding: '2px 6px',
        }}>{n}</span>
        <span style={{
          fontSize: 13, fontWeight: 700, color: T.textWh,
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        }} title={name}>{name}</span>
      </div>
      <div style={{ display: 'flex', justifyContent: 'center' }}>
        <RotarySwitch
          label={`Drip Tray Station ${n} Bypass`} leftLabel="OFF" rightLabel="ON"
          isRight={bypassOn} onToggle={() => onToggle(n)}
        />
      </div>
      {frozen ? (
        <div style={frozenValueStyle}>{live}</div>
      ) : (
        <div>
          <input value={addr} placeholder="address" style={addrInput()}
            onChange={e => onAddr(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()} />
          <div style={liveValueStyle}>{live}</div>
        </div>
      )}
    </div>
  );
});

// stations / stationNames / grpcTags / grpcConnected / isFrozen /
// settingsFieldAddresses / onSaveSettingsFieldAddresses / settingsFieldTypes /
// onSaveSettingsFieldTypes come from the app shell through SettingsPage's
// pageContext — the real configured station list (fixes the old hardcoded
// DRIP_TRAY_STATIONS = 30), same props TemperatureSettingsPage.jsx uses.
// Bypass stays local-only (an operator control, no live tag behind it).
export default function DripTrayBypassPage({
  stations = [], stationNames = [], grpcTags = {}, grpcConnected = false, isFrozen = false,
  settingsFieldAddresses = {}, onSaveSettingsFieldAddresses,
  settingsFieldTypes = {}, onSaveSettingsFieldTypes,
}) {
  const [bypass, setBypass] = useState(loadDripBypass);
  const dataType = getSettingsFieldType(settingsFieldTypes, PAGE_ID, FIELD_ID);

  const toggle = useCallback(n => setBypass(prev => {
    const next = { ...prev };
    if (next[n] === 'on') delete next[n]; else next[n] = 'on';
    saveDripBypass(next);
    return next;
  }), []);

  const liveOf = tagName => {
    const live = grpcConnected ? grpcTags[tagName] : null;
    const num = live ? Number(live.value) : NaN;
    return Number.isFinite(num) ? num.toFixed(1) : '—';
  };

  const rows = useMemo(() => stations.map((st, i) => {
    const stationId = String(st.id);
    const addr = getSettingsFieldAddress(settingsFieldAddresses, PAGE_ID, FIELD_ID, stationId);
    return {
      stationId, n: i + 1, name: stationNames[i] || `Station ${i + 1}`,
      addr, live: addr ? liveOf(`STATION_${stationId}_SET_${PAGE_ID}_${FIELD_ID}`) : '—',
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [stations, stationNames, settingsFieldAddresses, grpcTags, grpcConnected]);

  const setAddr = (stationId, address) => {
    onSaveSettingsFieldAddresses?.(setSettingsFieldAddress(settingsFieldAddresses, PAGE_ID, FIELD_ID, stationId, address));
  };
  const setType = v => onSaveSettingsFieldTypes?.(setSettingsFieldType(settingsFieldTypes, PAGE_ID, FIELD_ID, v));

  // Builds the whole updated addresses object in one local pass before
  // saving once (Gotcha #7 shape).
  const fillFrom = (prefix, startDigits) => {
    const width = startDigits.length;
    const base = parseInt(startDigits, 10);
    let next = settingsFieldAddresses;
    rows.forEach((r, i) => {
      const address = `${prefix}${String(base + i).padStart(width, '0')}`;
      next = setSettingsFieldAddress(next, PAGE_ID, FIELD_ID, r.stationId, address);
    });
    onSaveSettingsFieldAddresses?.(next);
  };

  return (
    <div style={{ maxWidth: 720, margin: '0 auto' }}>
      <div style={{ fontSize: 12, color: T.textDim, marginBottom: 12 }}>
        Bypass applies as soon as you set it. Top Drip Time is a live reading from the address below.
      </div>

      <div style={{ background: T.panelBg, border: `1px solid ${T.border}`, borderRadius: 10, overflow: 'hidden' }}>
        <div style={{
          display: 'grid', gridTemplateColumns: COLS, gap: 12, padding: '11px 16px',
          background: T.cardHdr, borderBottom: `2px solid ${T.accent}`,
          fontSize: 10.5, fontWeight: 800, letterSpacing: 1, color: T.accent,
        }}>
          <div>DRIP TRAY</div>
          <div style={{ textAlign: 'center' }}>BYPASS</div>
          <div style={{ textAlign: 'center' }}>
            TOP DRIP TIME
            {!isFrozen && <>
              <StartAddrBox onFill={fillFrom} />
              <FieldTypeSelect value={dataType} onChange={setType} />
            </>}
          </div>
        </div>
        <div style={{ maxHeight: 'calc(100vh - 330px)', minHeight: 220, overflowY: 'auto' }}>
          {rows.map(r => (
            <Row
              key={r.stationId} frozen={isFrozen} n={r.n} name={r.name}
              bypassOn={bypass[r.n] === 'on'} addr={r.addr} live={r.live}
              onToggle={toggle} onAddr={v => setAddr(r.stationId, v)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
