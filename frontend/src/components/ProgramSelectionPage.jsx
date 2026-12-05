import { PROGRAM_FIELDS, PROGRAM_ENTITY_ID } from '../config/programSelection';
import {
  TAG_DATA_TYPES, getSettingsFieldAddress, setSettingsFieldAddress,
  getSettingsFieldType, setSettingsFieldType,
} from '../config/tagConfig';

const T = {
  panelBg: '#FFFFFF', cardBg: '#F4F5FA', cardHdr: '#E8EBF4', border: '#C4C8D4',
  accent: '#1565C0', ok: '#2E7D32', danger: '#C62828',
  textWh: '#1A2035', textDim: '#8090A8',
};

const PAGE_ID = 'program-selection';

// Left panel: the label is here now; the description content comes later, so
// the body is just a reserved area.
function ProgramDescription() {
  return (
    <div style={{
      flex: '1 1 300px', minWidth: 260, maxWidth: 440, alignSelf: 'stretch',
      background: T.panelBg, border: `1px solid ${T.border}`, borderRadius: 10,
      padding: 20, display: 'flex', flexDirection: 'column', gap: 14,
    }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: T.accent, letterSpacing: 1.5, textAlign: 'center' }}>
        PROGRAM DESCRIPTION
      </div>
      <div style={{ flex: 1, minHeight: 160, border: `1px dashed ${T.border}`, borderRadius: 8 }} />
    </div>
  );
}

// grpcTags / grpcConnected / isFrozen / settingsFieldAddresses /
// onSaveSettingsFieldAddresses / settingsFieldTypes / onSaveSettingsFieldTypes
// come from the app shell through SettingsPage's pageContext — same props
// TemperatureSettingsPage.jsx uses. Each field is a single address+type+
// live-value (not per-station), keyed under PROGRAM_ENTITY_ID since there's
// only ever one of each on this screen.
export default function ProgramSelectionPage({
  grpcTags = {}, grpcConnected = false, isFrozen = false,
  settingsFieldAddresses = {}, onSaveSettingsFieldAddresses,
  settingsFieldTypes = {}, onSaveSettingsFieldTypes,
}) {
  const liveOf = tagName => {
    const live = grpcConnected ? grpcTags[tagName] : null;
    const num = live ? Number(live.value) : NaN;
    return Number.isFinite(num) ? num.toFixed(1) : '—';
  };

  const setAddr = (fieldId, address) => {
    onSaveSettingsFieldAddresses?.(setSettingsFieldAddress(settingsFieldAddresses, PAGE_ID, fieldId, PROGRAM_ENTITY_ID, address));
  };
  const setType = (fieldId, dataType) => {
    onSaveSettingsFieldTypes?.(setSettingsFieldType(settingsFieldTypes, PAGE_ID, fieldId, dataType));
  };

  return (
    <div style={{ maxWidth: 920, margin: '0 auto' }}>
      <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', justifyContent: 'center', alignItems: 'flex-start' }}>
        <ProgramDescription />

        <div style={{
          flex: '1 1 300px', minWidth: 260, maxWidth: 440,
          background: T.panelBg, border: `1px solid ${T.border}`, borderRadius: 10, overflow: 'hidden',
        }}>
          {PROGRAM_FIELDS.map((f, i) => {
            const addr = getSettingsFieldAddress(settingsFieldAddresses, PAGE_ID, f.id, PROGRAM_ENTITY_ID);
            const live = addr ? liveOf(`STATION_${PROGRAM_ENTITY_ID}_SET_${PAGE_ID}_${f.id}`) : '—';
            const dataType = getSettingsFieldType(settingsFieldTypes, PAGE_ID, f.id);
            return (
              <div key={f.id} style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16,
                padding: '14px 20px', background: i % 2 ? T.cardBg : T.panelBg,
                borderBottom: i < PROGRAM_FIELDS.length - 1 ? `1px solid ${T.border}55` : 'none',
              }}>
                <div style={{ fontSize: 14, fontWeight: 700, color: T.textWh }}>{f.label}</div>
                {isFrozen ? (
                  <div style={{ fontSize: 16, fontWeight: 700, color: T.ok }}>{live}</div>
                ) : (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <div>
                      <input
                        value={addr} placeholder="address" onChange={e => setAddr(f.id, e.target.value)}
                        onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()}
                        style={{
                          width: 130, boxSizing: 'border-box', padding: '7px 10px', fontSize: 13, fontWeight: 600,
                          fontFamily: 'inherit', textAlign: 'center', outline: 'none', borderRadius: 6,
                          background: '#FFFFFF', color: T.textWh, border: `1.5px solid ${T.border}`,
                        }}
                      />
                      <div style={{ textAlign: 'center', fontSize: 11, fontWeight: 700, color: T.ok, marginTop: 3 }}>{live}</div>
                    </div>
                    <select value={dataType} onChange={e => setType(f.id, e.target.value)} style={{
                      padding: '6px 4px', fontSize: 10, fontWeight: 700, fontFamily: 'inherit',
                      textAlign: 'center', outline: 'none', borderRadius: 5,
                      background: '#FFFFFF', color: T.accent, border: `1px solid ${T.border}`,
                    }}>
                      {TAG_DATA_TYPES.map(t => <option key={t.id} value={t.id}>{t.id}</option>)}
                    </select>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
