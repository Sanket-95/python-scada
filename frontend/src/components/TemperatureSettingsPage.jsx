import { memo, useEffect, useMemo, useRef, useState } from 'react';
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

const WRITE_DEBOUNCE_MS = 3000;

// Low/High Set Point in a DEPLOYED exe — on request, these become a real
// write-to-PLC control instead of a plain reading (Actual Temp stays
// read-only always, it's a sensor value, not a setpoint). Tracks the live
// value while the operator isn't actively touching it; the moment they
// type, it switches to showing their own draft instead, so a poll tick
// every 0.5s can never overwrite what they're mid-typing. A write fires on
// WHICHEVER comes first — losing focus, or 3s of no further typing — and
// either path asks for confirmation before anything is sent, since this is
// a live PLC write triggered by editing a plain field, not a deliberate
// button click like Next Load Entry's Download To PLC.
function WritableValueCell({ pageId, fieldId, fieldLabel, stationId, stationName, liveValue, hasAddress, onToast }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const timerRef = useRef(null);

  useEffect(() => () => clearTimeout(timerRef.current), []);

  const clearTimer = () => {
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
  };

  const commit = raw => {
    clearTimer();
    setEditing(false);
    const value = Number(raw);
    if (raw === '' || !Number.isFinite(value) || value === liveValue) return;
    if (!window.confirm(`Write ${value} to ${fieldLabel} for ${stationName}?`)) return;
    setSending(true);
    fetch('/api/settings-field/write', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pageId, fieldId, stationId, value }),
    })
      .then(res => res.ok ? res.json() : res.json().catch(() => ({})).then(e => Promise.reject(new Error(e.detail || `HTTP ${res.status}`))))
      .then(() => onToast({ kind: 'success', title: `${fieldLabel} written to PLC`, message: `${stationName}: ${value}` }))
      .catch(e => onToast({ kind: 'error', title: 'Write failed', message: e.message }))
      .finally(() => setSending(false));
  };

  const onChange = e => {
    const v = e.target.value;
    setEditing(true);
    setDraft(v);
    clearTimer();
    timerRef.current = setTimeout(() => commit(v), WRITE_DEBOUNCE_MS);
  };

  const onBlur = e => {
    if (!editing) return; // focus passed through with nothing typed — nothing to write
    commit(e.target.value);
  };

  const displayValue = editing ? draft : (liveValue != null ? String(liveValue) : '');
  return (
    <div>
      <input
        value={displayValue}
        disabled={sending || !hasAddress}
        placeholder={hasAddress ? '' : 'not configured'}
        onChange={onChange}
        onBlur={onBlur}
        onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()}
        style={{ ...addrInput(), textAlign: 'center', fontSize: 15, fontWeight: 700, color: T.ok }}
      />
    </div>
  );
}

// Centered toast for a write result — on request, distinct from a plain
// config Save confirmation: writing to a live PLC is a bigger deal, same
// "center screen, explicit close" shape NextLoadEntryPage.jsx's own
// Download-To-PLC toast already established.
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
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: 'rgba(0,0,0,0.25)',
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

// Only re-renders when its own cells change — the live tag stream ticks
// constantly, and 60+ rows shouldn't all repaint for that.
const Row = memo(function Row({
  frozen, no, name, stationId, low, lowLive, lowLiveNum, hasLowAddr,
  high, highLive, highLiveNum, hasHighAddr, actualAddr, actualLive,
  onChangeLow, onChangeHigh, onChangeActual, onToast,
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
          <WritableValueCell pageId={PAGE_ID} fieldId="lowSet" fieldLabel="Low Set Point"
            stationId={stationId} stationName={name} liveValue={lowLiveNum} hasAddress={hasLowAddr} onToast={onToast} />
          <WritableValueCell pageId={PAGE_ID} fieldId="highSet" fieldLabel="High Set Point"
            stationId={stationId} stationName={name} liveValue={highLiveNum} hasAddress={hasHighAddr} onToast={onToast} />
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
//                   moment an address is saved here (findStationParamEntry /
//                   setStationParamAddress's own existing behavior). Its data
//                   type is now ONE per column too (on request, for the same
//                   "structure as the other 2" reason below) — a single
//                   dropdown in the header, applied to every row's entry on
//                   Save, not a per-row select.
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
// All three columns now share the exact same structure (on request, after
// ACTUAL TEMP was reported inconsistent with the other 2): a header with a
// StartAddrBox (array-fill) + one shared FieldTypeSelect, and a body cell
// that's just an address input + a read-only live-value line underneath —
// sourced from grpcTags/grpcConnected, the SAME continuous WebSocket tag
// stream (plc_publisher.py's poll loop → tag_store → useTagSocket.js) every
// other live value in this app already comes from. This reads that existing
// stream, it does not start a second one — there is only ever the one poll.
//
// Edits are local-draft-then-Save (on request, after this screen was
// reported as having no Save button at all — every keystroke used to push
// straight to disk immediately, the one Settings sub-screen built that way).
// Typing into any address/type control only updates this component's own
// draft state; nothing is persisted until "✔ Save" is clicked, which then
// builds the whole updated settingsFieldAddresses/settingsFieldTypes/
// stationParams objects in one local pass and saves each exactly once — the
// same Gotcha #7 shape every other multi-field Save button in this app
// already follows. The live-value line always reflects the last SAVED
// address (what plc_publisher.py is actually polling), which may legitimately
// lag behind an unsaved edit in the box above it until Save is pressed.
//
// isFrozen (true only inside a generated exe) switches the whole screen to a
// read-only display of just the live values for everything EXCEPT Low/High
// Set Point — no address boxes, no type dropdowns, no array-fill, no Save
// button — since address/type configuration is a one-time setup step done
// here in THIS dev app before building. Low/High Set Point are different:
// on request, a deployed exe's operator can edit the live VALUE (not the
// address, that's still dev-only setup) and have it written straight to
// the PLC — see WritableValueCell. Actual Temp stays plain read-only even
// when frozen; it's a sensor reading, there's nothing to write.
export default function TemperatureSettingsPage({
  stations = [], stationNames = [], grpcTags = {}, grpcConnected = false, isFrozen = false,
  stationParams = {}, onSaveStationParams,
  settingsFieldAddresses = {}, onSaveSettingsFieldAddresses,
  settingsFieldTypes = {}, onSaveSettingsFieldTypes,
}) {
  const fields = settingsFieldAddresses[PAGE_ID] || {};
  const lowAddrs = fields.lowSet || {};
  const highAddrs = fields.highSet || {};
  const savedLowType = getSettingsFieldType(settingsFieldTypes, PAGE_ID, 'lowSet');
  const savedHighType = getSettingsFieldType(settingsFieldTypes, PAGE_ID, 'highSet');

  // Local draft state — see the big comment above. Initializers run once on
  // mount only, seeded from whatever's already saved; typing never touches
  // settingsFieldAddresses/settingsFieldTypes/stationParams directly, only
  // Save does.
  const [draftLow, setDraftLow] = useState(() => ({ ...lowAddrs }));
  const [draftHigh, setDraftHigh] = useState(() => ({ ...highAddrs }));
  const [draftLowType, setDraftLowType] = useState(savedLowType);
  const [draftHighType, setDraftHighType] = useState(savedHighType);
  const [draftActualAddr, setDraftActualAddr] = useState(() => {
    const init = {};
    stations.forEach(st => {
      const sid = String(st.id);
      const found = findStationParamEntry(stationParams, sid, PARAM_KIND);
      if (found) init[sid] = found.entry.address || '';
    });
    return init;
  });
  const [draftActualType, setDraftActualType] = useState(() => {
    for (const st of stations) {
      const found = findStationParamEntry(stationParams, String(st.id), PARAM_KIND);
      if (found) return found.entry.type || 'float32';
    }
    return 'float32';
  });
  const [saved, setSaved] = useState(false);
  // Write-to-PLC result toast (frozen/deployed mode only — see
  // WritableValueCell) — kept at this top level, not inside each Row, so
  // one toast shows regardless of which row's field triggered the write.
  const [toast, setToast] = useState(null);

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

  // Raw numeric (not the .toFixed(1) display string above) — WritableValueCell
  // needs the actual number to pre-fill its input and to tell "nothing
  // really changed" apart from a genuine edit.
  const liveOfRaw = tagName => {
    const live = grpcConnected ? grpcTags[tagName] : null;
    const num = live ? Number(live.value) : NaN;
    return Number.isFinite(num) ? num : null;
  };

  const rows = useMemo(() => {
    let no = 0;
    const out = [];
    stations.forEach((st, i) => {
      const stationId = String(st.id);
      const found = findStationParamEntry(stationParams, stationId, PARAM_KIND);
      if (!found) return;
      no += 1;
      // Live lookups gate on the SAVED address (what plc_publisher.py is
      // actually polling right now), not the draft — an unsaved edit has no
      // live value yet, by definition.
      const savedLowAddr = lowAddrs[stationId] || '';
      const savedHighAddr = highAddrs[stationId] || '';
      out.push({
        stationId, no, name: stationNames[i] || `Station ${i + 1}`,
        low: draftLow[stationId] ?? '', high: draftHigh[stationId] ?? '',
        actualAddr: draftActualAddr[stationId] ?? '',
        hasLowAddr: Boolean(savedLowAddr), hasHighAddr: Boolean(savedHighAddr),
        // Same tag-name conventions the backend publishes under —
        // station_param_tag_name / settings_field_tag_name in
        // plc_publisher.py, which both ends must agree on exactly.
        lowLive: savedLowAddr ? liveOf(`STATION_${stationId}_SET_${PAGE_ID}_lowSet`) : '—',
        highLive: savedHighAddr ? liveOf(`STATION_${stationId}_SET_${PAGE_ID}_highSet`) : '—',
        lowLiveNum: savedLowAddr ? liveOfRaw(`STATION_${stationId}_SET_${PAGE_ID}_lowSet`) : null,
        highLiveNum: savedHighAddr ? liveOfRaw(`STATION_${stationId}_SET_${PAGE_ID}_highSet`) : null,
        actualLive: liveOf(`STATION_${stationId}_P${found.index}`),
      });
    });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stations, stationNames, stationParams, lowAddrs, highAddrs, draftLow, draftHigh, draftActualAddr, grpcTags, grpcConnected]);

  // Array-fill only ever touches the stations actually shown here — never
  // the ones filtered out above, which have no Actual Temperature entry and
  // so aren't relevant to this screen at all. Fills the local draft only —
  // same as any other edit here, it's committed on Save, not immediately.
  const fillDraftFrom = (setDraft, prefix, startDigits) => {
    const width = startDigits.length;
    const base = parseInt(startDigits, 10);
    setDraft(prev => {
      const next = { ...prev };
      rows.forEach((r, i) => { next[r.stationId] = `${prefix}${String(base + i).padStart(width, '0')}`; });
      return next;
    });
  };

  // Builds the WHOLE updated settingsFieldAddresses / settingsFieldTypes /
  // stationParams objects in one local pass before saving each exactly
  // once — the Gotcha #7 shape (CLAUDE.md): calling a save prop once per
  // row/field in a loop instead would have each call read the same stale
  // prop snapshot and overwrite the previous call's change instead of
  // building on it.
  const handleSave = () => {
    let nextAddrs = settingsFieldAddresses;
    rows.forEach(r => {
      nextAddrs = setSettingsFieldAddress(nextAddrs, PAGE_ID, 'lowSet', r.stationId, draftLow[r.stationId] ?? '');
      nextAddrs = setSettingsFieldAddress(nextAddrs, PAGE_ID, 'highSet', r.stationId, draftHigh[r.stationId] ?? '');
    });
    onSaveSettingsFieldAddresses?.(nextAddrs);

    let nextTypes = setSettingsFieldType(settingsFieldTypes, PAGE_ID, 'lowSet', draftLowType);
    nextTypes = setSettingsFieldType(nextTypes, PAGE_ID, 'highSet', draftHighType);
    onSaveSettingsFieldTypes?.(nextTypes);

    let nextParams = stationParams;
    rows.forEach(r => {
      nextParams = setStationParamAddress(nextParams, r.stationId, PARAM_KIND, draftActualAddr[r.stationId] ?? '');
      nextParams = setStationParamType(nextParams, r.stationId, PARAM_KIND, draftActualType);
    });
    onSaveStationParams?.(nextParams);

    // Visible confirmation — on request, after the Save button was reported
    // as "not working": it does save, there was just no feedback telling
    // the user that. Clears itself after a couple seconds.
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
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
                <StartAddrBox onFill={(p, d) => fillDraftFrom(setDraftLow, p, d)} />
                <FieldTypeSelect value={draftLowType} onChange={setDraftLowType} />
              </>}
            </div>
            <div style={{ textAlign: 'center' }}>
              HIGH SET POINT
              {!isFrozen && <>
                <StartAddrBox onFill={(p, d) => fillDraftFrom(setDraftHigh, p, d)} />
                <FieldTypeSelect value={draftHighType} onChange={setDraftHighType} />
              </>}
            </div>
            <div style={{ textAlign: 'center' }}>
              ACTUAL TEMP
              {!isFrozen && <>
                <StartAddrBox onFill={(p, d) => fillDraftFrom(setDraftActualAddr, p, d)} />
                <FieldTypeSelect value={draftActualType} onChange={setDraftActualType} />
              </>}
            </div>
          </div>
          <div style={{ maxHeight: 'calc(100vh - 300px)', minHeight: 200, overflowY: 'auto' }}>
            {rows.map(r => (
              <Row
                key={r.stationId} frozen={isFrozen} no={r.no} name={r.name} stationId={r.stationId}
                low={r.low} lowLive={r.lowLive} lowLiveNum={r.lowLiveNum} hasLowAddr={r.hasLowAddr}
                high={r.high} highLive={r.highLive} highLiveNum={r.highLiveNum} hasHighAddr={r.hasHighAddr}
                actualAddr={r.actualAddr} actualLive={r.actualLive}
                onChangeLow={v => setDraftLow(prev => ({ ...prev, [r.stationId]: v }))}
                onChangeHigh={v => setDraftHigh(prev => ({ ...prev, [r.stationId]: v }))}
                onChangeActual={v => setDraftActualAddr(prev => ({ ...prev, [r.stationId]: v }))}
                onToast={setToast}
              />
            ))}
          </div>
        </div>
      )}

      {!isFrozen && rows.length > 0 && (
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
