import { useState } from 'react';
import RotarySwitch from './RotarySwitch';
import StatusLed from './StatusLed';
import {
  SPRAY_PUMPS, ledState, loadSprayPumpSwitches, saveSprayPumpSwitches,
} from '../config/sprayPumps';
import {
  TAG_DATA_TYPES, getSettingsFieldAddress, setSettingsFieldAddress,
  getSettingsFieldType, setSettingsFieldType,
} from '../config/tagConfig';

const T = {
  panelBg: '#FFFFFF', cardBg: '#F4F5FA', cardHdr: '#E8EBF4', border: '#C4C8D4',
  accent: '#1565C0', textWh: '#1A2035', textDim: '#8090A8', danger: '#C62828',
};

const PAGE_ID = 'spray-pump';
// Healthy / Scrubber Healthy / Output Status used to be hardcoded tag names
// in config/sprayPumps.js — now configurable address+type fields, same
// technique as TemperatureSettingsPage.jsx.
const LED_FIELDS = [
  { id: 'healthy',         label: 'HEALTHY' },
  { id: 'scrubberHealthy', label: 'SCRUBBER HEALTHY' },
  { id: 'outputStatus',    label: 'OUTPUT STATUS' },
];

const COLS = '210px 118px 118px repeat(3, minmax(120px, 1fr))';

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

// grpcTags / grpcConnected / isFrozen / settingsFieldAddresses /
// onSaveSettingsFieldAddresses / settingsFieldTypes / onSaveSettingsFieldTypes
// come from the app shell through SettingsPage's pageContext — same props
// TemperatureSettingsPage.jsx uses, keyed by pump id instead of station id.
// The two rotary switches are local-only (operator controls, no live tag
// behind them, same as before) — not touched by this conversion.
export default function SprayPumpPage({
  grpcTags = {}, grpcConnected = false, isFrozen = false,
  settingsFieldAddresses = {}, onSaveSettingsFieldAddresses,
  settingsFieldTypes = {}, onSaveSettingsFieldTypes,
}) {
  const [switches, setSwitches] = useState(loadSprayPumpSwitches);

  const flip = (pumpId, field, a, b) => setSwitches(prev => {
    const next = { ...prev, [pumpId]: { ...prev[pumpId], [field]: prev[pumpId][field] === a ? b : a } };
    saveSprayPumpSwitches(next);
    return next;
  });

  const setAddr = (fieldId, pumpId, address) => {
    onSaveSettingsFieldAddresses?.(setSettingsFieldAddress(settingsFieldAddresses, PAGE_ID, fieldId, pumpId, address));
  };
  const setType = (fieldId, dataType) => {
    onSaveSettingsFieldTypes?.(setSettingsFieldType(settingsFieldTypes, PAGE_ID, fieldId, dataType));
  };
  // Builds the whole updated addresses object in one local pass before
  // saving once (Gotcha #7 shape) — same as every other settings-field
  // array-fill in the app.
  const fillFrom = (fieldId, prefix, startDigits) => {
    const width = startDigits.length;
    const base = parseInt(startDigits, 10);
    let next = settingsFieldAddresses;
    SPRAY_PUMPS.forEach((p, i) => {
      const address = `${prefix}${String(base + i).padStart(width, '0')}`;
      next = setSettingsFieldAddress(next, PAGE_ID, fieldId, p.id, address);
    });
    onSaveSettingsFieldAddresses?.(next);
  };

  return (
    <div style={{ maxWidth: 1000, margin: '0 auto', overflowX: 'auto' }}>
      <div style={{ minWidth: 820, background: T.panelBg, border: `1px solid ${T.border}`, borderRadius: 10, overflow: 'hidden' }}>
        <div style={{
          display: 'grid', gridTemplateColumns: COLS, gap: 12, padding: '11px 16px',
          background: T.cardHdr, borderBottom: `2px solid ${T.accent}`,
          fontSize: 10.5, fontWeight: 800, letterSpacing: 1, color: T.accent,
        }}>
          <div>PUMP</div>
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

        {SPRAY_PUMPS.map((pump, i) => {
          const sw = switches[pump.id];
          const title = `${pump.label} (Stn ${pump.station})`;
          return (
            <div key={pump.id} style={{
              display: 'grid', gridTemplateColumns: COLS, gap: 12, alignItems: 'center',
              padding: '14px 16px', background: i % 2 ? T.cardBg : T.panelBg,
              borderBottom: i < SPRAY_PUMPS.length - 1 ? `1px solid ${T.border}55` : 'none',
            }}>
              <div style={{ fontSize: 14, fontWeight: 700, color: T.textWh }}>{title}</div>
              <div style={{ display: 'flex', justifyContent: 'center' }}>
                <RotarySwitch
                  label={`${title} Man/Auto`} leftLabel="MAN" rightLabel="AUTO"
                  isRight={sw.mode === 'auto'} onToggle={() => flip(pump.id, 'mode', 'man', 'auto')}
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'center' }}>
                <RotarySwitch
                  label={`${title} Manual Off/On`} leftLabel="OFF" rightLabel="ON"
                  isRight={sw.manual === 'on'} onToggle={() => flip(pump.id, 'manual', 'off', 'on')}
                />
              </div>
              {LED_FIELDS.map(f => {
                const addr = getSettingsFieldAddress(settingsFieldAddresses, PAGE_ID, f.id, pump.id);
                const tagName = `STATION_${pump.id}_SET_${PAGE_ID}_${f.id}`;
                return (
                  <div key={f.id}>
                    <StatusLed label={`${title} ${f.label}`} state={addr ? ledState(grpcTags, grpcConnected, tagName) : 'unknown'} />
                    {!isFrozen && (
                      <input
                        value={addr} placeholder="address" onChange={e => setAddr(f.id, pump.id, e.target.value)}
                        onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()}
                        style={{
                          width: '100%', boxSizing: 'border-box', padding: '5px 7px', fontSize: 11.5, fontWeight: 600,
                          fontFamily: 'inherit', textAlign: 'center', outline: 'none', borderRadius: 5, marginTop: 6,
                          background: '#FFFFFF', color: T.textWh, border: `1.5px solid ${T.border}`,
                        }}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
