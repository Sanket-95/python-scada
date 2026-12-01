import { memo, useMemo, useState } from 'react';
import {
  TAG_DATA_TYPES, findStationParamEntry, setStationParamAddress, setStationParamType,
  getSettingsFieldAddress, setSettingsFieldAddress, getSettingsFieldType, setSettingsFieldType,
} from '../config/tagConfig';

const T = {
  panelBg: '#FFFFFF', cardBg: '#F4F5FA', cardHdr: '#E8EBF4', border: '#C4C8D4',
  accent: '#1565C0', ok: '#2E7D32', danger: '#C62828',
  textWh: '#1A2035', textLt: '#3A4F6A', textDim: '#8090A8',
};

const COLS = '1fr 170px 170px 170px';
const PAGE_ID = 'temperature';
const PARAM_KIND = 'Actual Temperature'; // the shared entity — see tagConfig.js's PARAM_KINDS

const addrInput = () => ({
  width: '100%', boxSizing: 'border-box', padding: '6px 8px', fontSize: 12.5, fontWeight: 600,
  fontFamily: 'inherit', textAlign: 'center', outline: 'none', borderRadius: 6,
  background: '#FFFFFF', color: T.textWh, border: `1.5px solid ${T.border}`,
});

const typeSelectStyle = {
  width: '100%', boxSizing: 'border-box', padding: '3px 4px', fontSize: 10, fontWeight: 600,
  fontFamily: 'inherit', textAlign: 'center', outline: 'none', borderRadius: 5, marginTop: 4,
  background: '#FFFFFF', color: T.textLt, border: `1px solid ${T.border}`,
};

const liveValueStyle = {
  textAlign: 'center', fontSize: 11, fontWeight: 700, color: T.ok, marginTop: 3,
};

// A deployed exe's "live value" cell — just the reading, big and plain, no
// address box or type select underneath (those are a one-time setup step
// done in the dev app before building, not something an operator needs or
// can act on in the field).
const frozenValueStyle = {
  textAlign: 'center', fontSize: 15, fontWeight: 700, color: T.ok,
};

// Only re-renders when its own cells change — the live tag stream ticks
// constantly, and 60+ rows shouldn't all repaint for that.
const Row = memo(function Row({
  frozen, no, name, low, lowLive, high, highLive, actualAddr, actualType, actualLive,
  onChangeLow, onChangeHigh, onChangeActual, onChangeActualType,
}) {
  const onKeyDown = e => e.key === 'Enter' && e.currentTarget.blur();
  return (
    <div style={{
      display: 'grid', gridTemplateColumns: COLS, gap: 12, alignItems: 'center',
      padding: '7px 16px', borderBottom: `1px solid ${T.border}55`,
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

      {frozen ? (
        <>
          <div style={frozenValueStyle}>{lowLive}</div>
          <div style={frozenValueStyle}>{highLive}</div>
          <div style={frozenValueStyle}>{actualLive}</div>
        </>
      ) : (
        <>
          <div>
            <input value={low} placeholder="address, e.g. D500" style={addrInput()}
              onChange={e => onChangeLow(e.target.value)} onKeyDown={onKeyDown} />
            <div style={liveValueStyle}>{lowLive}</div>
          </div>
          <div>
            <input value={high} placeholder="address, e.g. D500" style={addrInput()}
              onChange={e => onChangeHigh(e.target.value)} onKeyDown={onKeyDown} />
            <div style={liveValueStyle}>{highLive}</div>
          </div>
          <div>
            <input value={actualAddr} placeholder="address, e.g. D100" style={addrInput()}
              onChange={e => onChangeActual(e.target.value)} onKeyDown={onKeyDown} />
            <div style={liveValueStyle}>{actualLive}</div>
            {/* Actual Temp's type is per-STATION (its own stationParams entry,
                same one Name Configuration edits), unlike Low/High Set Point's
                one-per-column type picked in the header below. */}
            <select value={actualType} onChange={e => onChangeActualType(e.target.value)} style={typeSelectStyle}>
              {TAG_DATA_TYPES.map(t => <option key={t.id} value={t.id}>{t.id}</option>)}
            </select>
          </div>
        </>
      )}
    </div>
  );
});

// StartAddrBox — the small "type a start address, auto-fill every row"
// control shown in a column's header, same letters-prefix +
// zero-padded-number scheme as every other array-fill in the app
// (StationNamesConfigPage.jsx's Load Number, StationColumnConfigPage.jsx's
// custom columns).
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

// FieldTypeSelect — a column's own data type (Low/High Set Point): ONE
// dropdown in the header, shared by every station's address for that field,
// same per-column (not per-row) shape as a Column Config "+Add Column"
// column's dataType.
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

// stations / stationNames / stationParams / onSaveStationParams /
// settingsFieldAddresses / onSaveSettingsFieldAddresses / settingsFieldTypes /
// onSaveSettingsFieldTypes come from the app shell through SettingsPage's
// pageContext (WagonScada3D.jsx).
//
//   ACTUAL TEMP   — the shared "Actual Temperature" station-parameter entity
//                   (tagConfig.js's PARAM_KINDS): same address, same tag, same
//                   userCfg.stationParams edited by Name Config / Column
//                   Config — editing it here edits that exact same entry, not
//                   a separate copy. A station with no entry yet gets one the
//                   moment an address is typed here (findStationParamEntry /
//                   setStationParamAddress's own existing behavior). Its data
//                   type is likewise per-station (that same entry's own
//                   `type`), edited with a dropdown right in its row.
//   LOW/HIGH SET POINT — this screen's OWN per-station address fields
//                   (userCfg.settingsFieldAddresses.temperature), not shared
//                   with anything else, configured the same "+Add Column"-
//                   style way (per-station address box, plus a start-address
//                   box in the header for array-fill) as every other
//                   per-station address column in the app. Their data type
//                   is ONE per field (userCfg.settingsFieldTypes.temperature),
//                   picked with a dropdown in the column header — shared by
//                   every station's address for that field, same per-column
//                   shape as a Column Config "+Add Column" column's dataType.
//
// All three are a single editable address box per station, pre-filled with
// whatever's already configured, plus a read-only live-value line underneath
// — sourced from grpcTags/grpcConnected, the SAME continuous WebSocket tag
// stream (plc_publisher.py's poll loop → tag_store → useTagSocket.js) every
// other live value in this app already comes from. This reads that existing
// stream, it does not start a second one — there is only ever the one poll.
//
// isFrozen (true only inside a generated exe) switches the whole screen to a
// plain read-only display of just the live values — no address boxes, no
// type dropdowns, no array-fill — since address/type configuration is a
// one-time setup step done here in THIS dev app before building; a deployed
// exe's operator only ever needs the reading itself. On request, after a
// deployed exe was reported showing the configured tag address and its data
// type alongside the value, which only makes sense during setup, not for a
// client in the field.
export default function TemperatureSettingsPage({
  stations = [], stationNames = [], grpcTags = {}, grpcConnected = false, isFrozen = false,
  stationParams = {}, onSaveStationParams,
  settingsFieldAddresses = {}, onSaveSettingsFieldAddresses,
  settingsFieldTypes = {}, onSaveSettingsFieldTypes,
}) {
  const fields = settingsFieldAddresses[PAGE_ID] || {};
  const lowAddrs = fields.lowSet || {};
  const highAddrs = fields.highSet || {};
  const lowType = getSettingsFieldType(settingsFieldTypes, PAGE_ID, 'lowSet');
  const highType = getSettingsFieldType(settingsFieldTypes, PAGE_ID, 'highSet');

  const setLow = (stationId, address) => {
    onSaveSettingsFieldAddresses?.(setSettingsFieldAddress(settingsFieldAddresses, PAGE_ID, 'lowSet', stationId, address));
  };
  const setHigh = (stationId, address) => {
    onSaveSettingsFieldAddresses?.(setSettingsFieldAddress(settingsFieldAddresses, PAGE_ID, 'highSet', stationId, address));
  };
  const setLowType = dataType => {
    onSaveSettingsFieldTypes?.(setSettingsFieldType(settingsFieldTypes, PAGE_ID, 'lowSet', dataType));
  };
  const setHighType = dataType => {
    onSaveSettingsFieldTypes?.(setSettingsFieldType(settingsFieldTypes, PAGE_ID, 'highSet', dataType));
  };
  const setActualAddr = (stationId, address) => {
    onSaveStationParams?.(setStationParamAddress(stationParams, stationId, PARAM_KIND, address));
  };
  const setActualType = (stationId, dataType) => {
    onSaveStationParams?.(setStationParamType(stationParams, stationId, PARAM_KIND, dataType));
  };

  // Only stations that already have "Actual Temperature" configured as a
  // parameter (Station Info Name Configuration's "+ Add Parameter" — the
  // same entity Station Wise Info / Column Config show) belong on a
  // Temperature screen — on request: most stations carry no temperature
  // sensor at all (baskets/racks-only tanks, load/unload stations, ...), so
  // listing every configured station here (as the first draft did) buried
  // the handful that actually matter in dozens of irrelevant rows. A station
  // with no such entry yet must get one added there first; it won't appear
  // here until it does.
  // Live value only — no simulated fallback. Without a connection, or
  // without an address configured for that field/station, shows "—" rather
  // than a made-up number. Reads grpcTags, which is already populated
  // continuously by the one existing poll — nothing here triggers a read.
  const liveOf = tagName => {
    const live = grpcConnected ? grpcTags[tagName] : null;
    const num = live ? Number(live.value) : NaN;
    return Number.isFinite(num) ? num.toFixed(1) : '—';
  };

  const rows = useMemo(() => {
    let no = 0;
    const out = [];
    stations.forEach((st, i) => {
      const stationId = String(st.id);
      const found = findStationParamEntry(stationParams, stationId, PARAM_KIND);
      if (!found) return;
      no += 1;
      const lowAddr = lowAddrs[stationId] || '';
      const highAddr = highAddrs[stationId] || '';
      out.push({
        stationId, no, name: stationNames[i] || `Station ${i + 1}`,
        low: lowAddr, high: highAddr,
        actualAddr: found.entry.address || '', actualType: found.entry.type || 'float32',
        // Same tag-name conventions the backend publishes under —
        // station_param_tag_name / settings_field_tag_name in
        // plc_publisher.py, which both ends must agree on exactly.
        lowLive: lowAddr ? liveOf(`STATION_${stationId}_SET_${PAGE_ID}_lowSet`) : '—',
        highLive: highAddr ? liveOf(`STATION_${stationId}_SET_${PAGE_ID}_highSet`) : '—',
        actualLive: liveOf(`STATION_${stationId}_P${found.index}`),
      });
    });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stations, stationNames, stationParams, lowAddrs, highAddrs, grpcTags, grpcConnected]);

  // Array-fill only ever touches the stations actually shown here — never
  // the ones filtered out above, which have no Actual Temperature entry and
  // so aren't relevant to this screen at all.
  //
  // Builds the WHOLE updated addresses object in one local pass before
  // saving once — calling setLow/setHigh once per row in the loop instead
  // (as an earlier version did) looked right but silently filled only the
  // LAST row: each of those calls reads the same settingsFieldAddresses
  // PROP (a snapshot from this render, since React doesn't re-render
  // between synchronous calls in a forEach) and immediately pushes its own
  // one-station update to the parent, so each save in the loop overwrote
  // the previous one's change instead of building on it — the same stale-
  // snapshot shape as Gotcha #7 in CLAUDE.md, just within one component's
  // own loop instead of across several handleSave* props.
  const fillFrom = (fieldId, prefix, startDigits) => {
    const width = startDigits.length;
    const base = parseInt(startDigits, 10);
    let next = settingsFieldAddresses;
    rows.forEach((r, i) => {
      const address = `${prefix}${String(base + i).padStart(width, '0')}`;
      next = setSettingsFieldAddress(next, PAGE_ID, fieldId, r.stationId, address);
    });
    onSaveSettingsFieldAddresses?.(next);
  };

  return (
    <div style={{ maxWidth: 900, margin: '0 auto' }}>
      <div style={{ fontSize: 12, color: T.textDim, marginBottom: 12 }}>
        {isFrozen
          ? `${rows.length} station${rows.length === 1 ? '' : 's'} with Actual Temperature configured.`
          : <>{rows.length} station{rows.length === 1 ? '' : 's'} with Actual Temperature configured ·
              configure the PLC address for each field — Actual Temp reuses the same address already
              set on Station Info Name Configuration.</>}
      </div>

      {rows.length === 0 ? (
        <div style={{
          background: T.panelBg, border: `1px dashed ${T.border}`, borderRadius: 10,
          padding: '32px 24px', textAlign: 'center', color: T.textDim, fontSize: 13,
        }}>
          No station has "Actual Temperature" configured yet — add it from
          Station Info Name Configuration's "+ Add Parameter" first.
        </div>
      ) : (
        <div style={{ background: T.panelBg, border: `1px solid ${T.border}`, borderRadius: 10, overflow: 'hidden' }}>
          <div style={{
            display: 'grid', gridTemplateColumns: COLS, gap: 12, padding: '11px 16px',
            background: T.cardHdr, borderBottom: `2px solid ${T.accent}`,
            fontSize: 10.5, fontWeight: 800, letterSpacing: 1, color: T.accent,
          }}>
            <div>STATION NAME</div>
            <div style={{ textAlign: 'center' }}>
              LOW SET POINT
              {!isFrozen && <>
                <StartAddrBox onFill={(p, d) => fillFrom('lowSet', p, d)} />
                <FieldTypeSelect value={lowType} onChange={setLowType} />
              </>}
            </div>
            <div style={{ textAlign: 'center' }}>
              HIGH SET POINT
              {!isFrozen && <>
                <StartAddrBox onFill={(p, d) => fillFrom('highSet', p, d)} />
                <FieldTypeSelect value={highType} onChange={setHighType} />
              </>}
            </div>
            <div style={{ textAlign: 'center' }}>ACTUAL TEMP</div>
          </div>
          <div style={{ maxHeight: 'calc(100vh - 300px)', minHeight: 200, overflowY: 'auto' }}>
            {rows.map(r => (
              <Row
                key={r.stationId} frozen={isFrozen} no={r.no} name={r.name}
                low={r.low} lowLive={r.lowLive} high={r.high} highLive={r.highLive}
                actualAddr={r.actualAddr} actualType={r.actualType} actualLive={r.actualLive}
                onChangeLow={v => setLow(r.stationId, v)}
                onChangeHigh={v => setHigh(r.stationId, v)}
                onChangeActual={v => setActualAddr(r.stationId, v)}
                onChangeActualType={v => setActualType(r.stationId, v)}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
