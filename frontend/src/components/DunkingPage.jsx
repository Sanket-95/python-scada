import { memo, useCallback, useMemo, useState } from 'react';
import RotarySwitch from './RotarySwitch';
import StatusLed from './StatusLed';
import { indexTags, ledStateOf } from '../config/ledState';
import { DEFAULT_DUNKING_SWITCH, loadDunkingSwitches, saveDunkingSwitches } from '../config/dunking';
import {
  TAG_DATA_TYPES, getSettingsFieldAddress, setSettingsFieldAddress,
  getSettingsFieldType, setSettingsFieldType,
} from '../config/tagConfig';

const T = {
  panelBg: '#FFFFFF', cardBg: '#F4F5FA', cardHdr: '#E8EBF4', border: '#C4C8D4',
  accent: '#1565C0', textWh: '#1A2035', textDim: '#8090A8', danger: '#C62828',
};

const PAGE_ID = 'dunking';
// Home Proxy / Output / Healthy used to be hardcoded tag names (dunkingTags
// in config/dunking.js) — now configurable address+type fields, same
// technique as TemperatureSettingsPage.jsx.
const LED_FIELDS = [
  { id: 'homeProxy', label: 'HOME PROXY' },
  { id: 'output',    label: 'OUTPUT' },
  { id: 'healthy',   label: 'HEALTHY' },
];

const COLS = 'minmax(180px, 1fr) 104px 104px repeat(3, 120px)';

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

// One row per station. Memoised on plain values only — the app re-renders on
// every simulation tick and there are 60+ rows, each with two SVG switches, so
// a row must repaint only when its own switch or LED actually changes.
const Row = memo(function Row({ id, no, name, mode, manual, isFrozen, leds, onFlip, onAddr }) {
  return (
    <div style={{
      display: 'grid', gridTemplateColumns: COLS, gap: 12, alignItems: 'center',
      padding: '4px 16px', borderBottom: `1px solid ${T.border}55`,
      background: no % 2 ? T.panelBg : T.cardBg,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
        <span style={{
          flexShrink: 0, minWidth: 26, textAlign: 'center', fontSize: 10.5, fontWeight: 800,
          color: T.accent, background: '#E3F2FD', borderRadius: 4, padding: '2px 6px',
        }}>{no}</span>
        <span style={{
          fontSize: 13, fontWeight: 700, color: T.textWh,
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        }} title={name}>{name}</span>
      </div>
      <div style={{ display: 'flex', justifyContent: 'center' }}>
        <RotarySwitch
          label={`${name} Man/Auto`} leftLabel="MAN" rightLabel="AUTO"
          isRight={mode === 'auto'} onToggle={() => onFlip(id, 'mode')}
        />
      </div>
      <div style={{ display: 'flex', justifyContent: 'center' }}>
        <RotarySwitch
          label={`${name} Manual Off/On`} leftLabel="OFF" rightLabel="ON"
          isRight={manual === 'on'} onToggle={() => onFlip(id, 'manual')}
        />
      </div>
      {LED_FIELDS.map(f => {
        const l = leds[f.id];
        return (
          <div key={f.id}>
            <StatusLed label={`${name} ${f.label}`} state={l.state} />
            {!isFrozen && (
              <input
                value={l.addr} placeholder="address" onChange={e => onAddr(f.id, e.target.value)}
                onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()}
                style={{
                  width: '100%', boxSizing: 'border-box', padding: '4px 6px', fontSize: 11, fontWeight: 600,
                  fontFamily: 'inherit', textAlign: 'center', outline: 'none', borderRadius: 5, marginTop: 5,
                  background: '#FFFFFF', color: T.textWh, border: `1.5px solid ${T.border}`,
                }}
              />
            )}
          </div>
        );
      })}
    </div>
  );
});

// stations / stationNames / grpcTags / grpcConnected / isFrozen /
// settingsFieldAddresses / onSaveSettingsFieldAddresses / settingsFieldTypes /
// onSaveSettingsFieldTypes come from the app shell through SettingsPage's
// pageContext. Rows are the same configured station list the Temperature
// page uses; the switches are local-only, operator controls, untouched.
export default function DunkingPage({
  stations = [], stationNames = [], grpcTags = {}, grpcConnected = false, isFrozen = false,
  settingsFieldAddresses = {}, onSaveSettingsFieldAddresses,
  settingsFieldTypes = {}, onSaveSettingsFieldTypes,
}) {
  const [switches, setSwitches] = useState(loadDunkingSwitches);

  const flip = useCallback((id, field) => setSwitches(prev => {
    const cur = { ...DEFAULT_DUNKING_SWITCH, ...prev[id] };
    if (field === 'mode') cur.mode = cur.mode === 'auto' ? 'man' : 'auto';
    else cur.manual = cur.manual === 'on' ? 'off' : 'on';

    const next = { ...prev };
    if (cur.mode === DEFAULT_DUNKING_SWITCH.mode && cur.manual === DEFAULT_DUNKING_SWITCH.manual) delete next[id];
    else next[id] = cur;
    saveDunkingSwitches(next);
    return next;
  }), []);

  const tagIndex = useMemo(() => indexTags(grpcTags), [grpcTags]);

  const setAddr = (fieldId, stationId, address) => {
    onSaveSettingsFieldAddresses?.(setSettingsFieldAddress(settingsFieldAddresses, PAGE_ID, fieldId, stationId, address));
  };
  const setType = (fieldId, dataType) => {
    onSaveSettingsFieldTypes?.(setSettingsFieldType(settingsFieldTypes, PAGE_ID, fieldId, dataType));
  };
  // Builds the whole updated addresses object in one local pass before
  // saving once (Gotcha #7 shape).
  const fillFrom = (fieldId, prefix, startDigits) => {
    const width = startDigits.length;
    const base = parseInt(startDigits, 10);
    let next = settingsFieldAddresses;
    stations.forEach((st, i) => {
      const address = `${prefix}${String(base + i).padStart(width, '0')}`;
      next = setSettingsFieldAddress(next, PAGE_ID, fieldId, String(st.id), address);
    });
    onSaveSettingsFieldAddresses?.(next);
  };

  return (
    <div style={{ maxWidth: 900, margin: '0 auto', overflowX: 'auto' }}>
      <div style={{ minWidth: 760, background: T.panelBg, border: `1px solid ${T.border}`, borderRadius: 10, overflow: 'hidden' }}>
        <div style={{
          display: 'grid', gridTemplateColumns: COLS, gap: 12, padding: '11px 16px',
          background: T.cardHdr, borderBottom: `2px solid ${T.accent}`,
          fontSize: 10.5, fontWeight: 800, letterSpacing: 1, color: T.accent,
        }}>
          <div>DUNKING</div>
          <div style={{ textAlign: 'center' }}>MAN / AUTO</div>
          <div style={{ textAlign: 'center' }}>MANUAL OFF / ON</div>
          {LED_FIELDS.map(f => (
            <div key={f.id} style={{ textAlign: 'center' }}>
              {f.label}
              {!isFrozen && <>
                <StartAddrBox onFill={(p, d) => fillFrom(f.id, p, d)} />
                <FieldTypeSelect value={getSettingsFieldType(settingsFieldTypes, PAGE_ID, f.id)} onChange={v => setType(f.id, v)} />
              </>}
            </div>
          ))}
        </div>
        <div style={{ maxHeight: 'calc(100vh - 270px)', minHeight: 220, overflowY: 'auto' }}>
          {stations.map((st, i) => {
            const sw = switches[st.id] || DEFAULT_DUNKING_SWITCH;
            const stationId = String(st.id);
            const leds = {};
            LED_FIELDS.forEach(f => {
              const addr = getSettingsFieldAddress(settingsFieldAddresses, PAGE_ID, f.id, stationId);
              const tagName = `STATION_${stationId}_SET_${PAGE_ID}_${f.id}`;
              leds[f.id] = { addr, state: addr ? ledStateOf(tagIndex, grpcConnected, tagName) : 'unknown' };
            });
            return (
              <Row
                key={st.id} id={st.id} no={i + 1}
                name={stationNames[i] || `Station ${i + 1}`}
                mode={sw.mode} manual={sw.manual} isFrozen={isFrozen} leds={leds}
                onFlip={flip} onAddr={(fieldId, v) => setAddr(fieldId, stationId, v)}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}
