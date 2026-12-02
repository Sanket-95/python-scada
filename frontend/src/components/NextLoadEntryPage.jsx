// Next Load Entry — layout/alignment/sizing built from notes/Nextload.JPG (a
// real HMI screen capture the user supplied to replicate): Select Part
// Number + Refresh/Search along the top, Part Name/Client Name/Description/
// Area Per Part/Weight Per Part/Total Weight/Actual Load Cell/Load Type
// Selection on the left with its own "Load Type" legend box, Current
// Density + Calculated Current panels on the right, Calculate Current/
// Download To PLC/Part Master along the bottom. COLORS do NOT copy that
// screenshot's own dark-teal/pink/green/tan palette, though — same lesson
// already applied to PartMasterPage.jsx after its first pink/green pass
// was called out as unprofessional: this app's own theme (T below) is used
// throughout instead, so this page reads as part of the same app.
//
// Sized to fit one screen with no page scroll (on request — the first pass
// needed ~850px of content height and always scrolled). Every card/row/
// button's padding, gap and font size was shrunk; the content area keeps
// overflowY: 'auto' only as a safety net for a genuinely short window, not
// as the normal case.
//
// Select Part Number now reads live from the DB — deliberately the exact
// same backend Part Master itself uses (/api/part-master/part-numbers,
// /api/part-master/<partNumber>, /api/part-master-config), not a separate
// "/api/next-load/*" endpoint family: this screen looks up the very same
// [dbo].[PartMaster] row by the very same Part Number key, through the
// same user-configurable field mapping (Part Master Config) and the same
// one-bad-column-doesn't-break-the-rest resilience (db_client.py's
// _select_with_fallback) — no new backend code needed for this reuse.
// Only the 7 fields this screen's own layout already shows are read out
// of that response (PartName/CustomerName/PartDescription/
// SurfaceAreaPerPart/WeightPerPart/AnodicCleaningCD/AlkalineZincCD) —
// Total Weight, Actual Load Cell, Load Type Selection, and Calculated
// Current stay exactly as before (static placeholders): none of them are
// a plain Part Master column (Total Weight/Load Type are derived/entered
// per load, Actual Load Cell is a live PLC tag, Calculated Current is the
// Calculate Current button's own output) — wiring those is a separate,
// not-yet-requested piece of work. Search stays inert too (no free-text
// box exists on this screen's own layout to drive it, unlike Part
// Master's separate Search field) — ask if that's wanted.

import { useEffect, useState } from 'react';
import { DEFAULT_PART_MASTER_FIELDS } from '../config/partMaster';

async function readJsonOrThrow(res) {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.detail || res.statusText);
  return body;
}

const T = {
  pageBg: '#F0F2F6', panelBg: '#FFFFFF', cardBg: '#F4F5FA', cardHdr: '#E8EBF4',
  border: '#C4C8D4', accent: '#1565C0', accentBg: '#E3F2FD',
  textWh: '#1A2035', textLt: '#3A4F6A', textDim: '#8090A8',
};
const FONT = "'Segoe UI', system-ui, monospace";

// Centered toast for the Download To PLC result — on request, distinct from
// every other page's own bottom-right Toast (e.g. NextLoadConfigPage.jsx):
// writing to a live PLC is a bigger deal than a plain config save, so its
// confirmation/warning sits center-screen, stays 5s (vs those pages' 3.5s),
// and has an explicit close button rather than only auto-dismissing.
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
        border: `2px solid ${ok ? '#2E7D32' : '#C62828'}`, boxShadow: '0 10px 40px rgba(0,0,0,0.35)',
        fontFamily: FONT, display: 'flex', flexDirection: 'column', gap: 10, position: 'relative',
      }}>
        <button onClick={onClose} title="Close" style={{
          position: 'absolute', top: 8, right: 10, border: 'none', background: 'none',
          fontSize: 16, fontWeight: 700, color: T.textDim, cursor: 'pointer', lineHeight: 1,
        }}>×</button>
        <div style={{ fontSize: 14, fontWeight: 700, color: ok ? '#2E7D32' : '#C62828' }}>
          {ok ? '✔ ' : '⚠ '}{toast.title}
        </div>
        {toast.message && <div style={{ fontSize: 12, color: T.textLt, lineHeight: 1.5 }}>{toast.message}</div>}
      </div>
    </div>
  );
}

function Card({ title, tinted, children, style }) {
  return (
    <div style={{
      border: `1.5px solid ${T.border}`, borderRadius: 8,
      background: tinted ? T.accentBg : T.panelBg, padding: 10, ...style,
    }}>
      {title && (
        <div style={{
          fontSize: 10, fontWeight: 700, color: T.accent, letterSpacing: 1,
          textAlign: 'center', marginBottom: 6, textTransform: 'uppercase',
        }}>{title}</div>
      )}
      {children}
    </div>
  );
}

function LabelChip({ children, width = 150 }) {
  return (
    <div style={{
      width, flexShrink: 0, padding: '5px 8px', borderRadius: 5,
      background: T.cardHdr, color: T.textLt, fontWeight: 700, fontSize: 11,
      border: `1.5px solid ${T.border}`,
    }}>{children}</div>
  );
}

function ValueBox({ value, width, flex }) {
  return (
    <div style={{
      width, flex, padding: '5px 8px', borderRadius: 5, background: T.cardBg,
      color: T.textLt, fontSize: 11.5, textAlign: 'center',
      border: `1.5px solid ${T.border}`,
    }}>{value || ' '}</div>
  );
}

function Range({ children }) {
  return <div style={{ fontSize: 9.5, color: T.textDim, whiteSpace: 'nowrap' }}>{children}</div>;
}

function Row({ label, value, range, labelWidth = 150, valueWidth = 140 }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 5 }}>
      <LabelChip width={labelWidth}>{label}</LabelChip>
      <ValueBox value={value} width={valueWidth} />
      {range && <Range>{range}</Range>}
    </div>
  );
}

const LOAD_TYPES = [
  '1 - Nitric Dip + Black Passivation + Top Coat 1',
  '2 - Nitric Dip + Black Passivation + Top Coat 2',
  '3 - Nitric Dip + Black Passivation',
  '4 - HCL Dip + Silver Passivation + Top Coat 1',
  '5 - HCL Dip + Silver Passivation + Top Coat 2',
  '6 - HCL Dip + Silver Passivation',
];

// A real industrial control-panel push button, not a flat web button —
// beveled metallic face, pressed/released states via mouse down/up (no CSS
// file in this app, so :active isn't available on an inline style object).
function PanelButton({ label, onClick, disabled }) {
  const [pressed, setPressed] = useState(false);
  const face = pressed
    ? 'linear-gradient(180deg, #0D4A96 0%, #0B3D80 100%)'
    : 'linear-gradient(180deg, #2E7BC4 0%, #1565C0 48%, #0D4A96 52%, #0B3D80 100%)';
  const shadow = pressed
    ? 'inset 0 1px 0 rgba(255,255,255,0.2), inset 0 2px 4px rgba(0,0,0,0.5), 0 1px 0 #082C5E'
    : 'inset 0 1px 0 rgba(255,255,255,0.4), inset 0 -1px 3px rgba(0,0,0,0.35), 0 2px 0 #082C5E, 0 3px 6px rgba(0,0,0,0.3)';
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      onMouseDown={() => setPressed(true)}
      onMouseUp={() => setPressed(false)}
      onMouseLeave={() => setPressed(false)}
      style={{
        flex: '1 1 0', minWidth: 110, padding: '8px 14px',
        fontFamily: FONT, fontSize: 10.5, fontWeight: 800, letterSpacing: 0.5,
        textTransform: 'uppercase', color: disabled ? '#A9C4E3' : '#EAF4FF',
        textShadow: '0 1px 1px rgba(0,0,0,0.4)',
        background: disabled ? 'linear-gradient(180deg, #7C8FA3 0%, #5C6E80 100%)' : face,
        border: '1px solid #082C5E', borderRadius: 6,
        boxShadow: shadow,
        transform: pressed ? 'translateY(1px)' : 'none',
        cursor: disabled ? 'default' : 'pointer',
        transition: 'transform 0.05s, box-shadow 0.05s',
      }}
    >{label}</button>
  );
}

// Current Density's value IS one specific Part Master column per row (see
// `val()` below) — matched by keyword in the row's own configured name
// (Next Load Config), same "Anodic"/"Alkaline" names that column mapping
// already exists for (AnodicCleaningCD/AlkalineZincCD). A row whose name
// matches neither keyword shows "—" until a real mapping exists for it —
// same never-fatal, just-shows-nothing-yet resilience as every other
// column-mapping gap in this app, rather than guessing at a new column.
function cdFieldFor(name) {
  const n = (name || '').toLowerCase();
  if (n.includes('anodic')) return 'AnodicCleaningCD';
  if (n.includes('alkalin')) return 'AlkalineZincCD';
  return null;
}

export default function NextLoadEntryPage({ onBack, onNavigateToPartMaster }) {
  const [fields, setFields] = useState(DEFAULT_PART_MASTER_FIELDS);
  const [partNumbers, setPartNumbers] = useState([]);
  const [selected, setSelected] = useState('');
  const [row, setRow] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [warnings, setWarnings] = useState([]);
  // Current Density / Calculated Current panels render one row per entry
  // configured on Next Load Config (CONFIGS > Next Load Config) — on
  // request, so adding/removing/renaming a row there shows up here too,
  // instead of the two names (Anodic/Alkaline) being fixed in this page's
  // own code.
  const [cdRows, setCdRows] = useState([]);
  useEffect(() => {
    fetch('/api/next-load-config')
      .then(readJsonOrThrow)
      .then(d => setCdRows(Array.isArray(d.currentDensity) ? d.currentDensity : []))
      .catch(() => {});
  }, []);

  // Total Weight — on request, made editable here (it had no input at all
  // before, just a hardcoded "0 kg"): Calculate Current's formula needs a
  // real number to multiply by and nothing else on this screen provides
  // one (Part Master's own trimmed field set has no Total Weight/Quantity
  // column). Resets whenever a different part loads, same as the
  // calculated results themselves below.
  const [totalWeight, setTotalWeight] = useState('');
  // { [cdRows row id]: number | null } — null means "can't be computed yet"
  // (missing Area/Weight/Total Weight, or this row's name has no Current
  // Density mapping — see cdFieldFor), shown as the same "0 amps" the
  // panel already showed before any calculation ever ran.
  const [calcCurrents, setCalcCurrents] = useState({});
  useEffect(() => { setTotalWeight(''); setCalcCurrents({}); }, [row]);

  const num = id => {
    if (!row) return null;
    const n = Number(row[id]);
    return row[id] !== '' && row[id] != null && Number.isFinite(n) ? n : null;
  };

  // Calculated Current = Area Per Part × Weight Per Part × Total Weight ×
  // that row's own Current Density value (e.g. Anodic uses Anodic CD) — on
  // request, the exact formula given.
  const calculateCurrent = () => {
    const area = num('SurfaceAreaPerPart');
    const weight = num('WeightPerPart');
    const tw = Number(totalWeight);
    const twOk = totalWeight !== '' && Number.isFinite(tw);
    const next = {};
    for (const r of cdRows) {
      const fieldId = cdFieldFor(r.name);
      const cd = fieldId ? num(fieldId) : null;
      next[r.id] = (area != null && weight != null && twOk && cd != null) ? area * weight * tw * cd : null;
    }
    setCalcCurrents(next);
  };

  // Download To PLC — the only PLC WRITE anywhere in this app. Checked
  // client-side first for instant feedback (no address/range configured,
  // or the calculated value is outside the configured range → blocked,
  // nothing sent); the backend re-checks the exact same things itself
  // before actually writing (never trusts the client alone for something
  // that touches a live PLC). All-or-nothing: one bad row blocks the whole
  // download, same as main.py's own all-or-nothing write.
  const [toast, setToast] = useState(null); // null | { kind, title, message }
  const [downloading, setDownloading] = useState(false);
  const downloadToPlc = () => {
    const ready = cdRows.filter(r => calcCurrents[r.id] != null);
    if (ready.length === 0) {
      setToast({ kind: 'error', title: 'Nothing to download', message: 'Press Calculate Current first.' });
      return;
    }
    const problems = [];
    for (const r of ready) {
      const value = calcCurrents[r.id];
      const hasRange = r.rangeLow !== '' && r.rangeLow != null && r.rangeHigh !== '' && r.rangeHigh != null;
      if (!r.address || !hasRange) {
        problems.push(`'${r.name}' has no PLC address/current range configured — set it up on Next Load Config.`);
      } else if (!(Number(r.rangeLow) <= value && value <= Number(r.rangeHigh))) {
        problems.push(`'${r.name}' current ${value.toFixed(2)} is outside its configured range (${r.rangeLow}–${r.rangeHigh}).`);
      }
    }
    if (problems.length) {
      setToast({ kind: 'error', title: 'Download blocked', message: problems.join(' ') });
      return;
    }
    setDownloading(true);
    const values = Object.fromEntries(ready.map(r => [r.id, calcCurrents[r.id]]));
    fetch('/api/next-load-config/download-to-plc', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ values }),
    })
      .then(readJsonOrThrow)
      .then(() => setToast({ kind: 'success', title: 'Successfully downloaded to PLC' }))
      .catch(e => setToast({ kind: 'error', title: 'Download failed', message: e.message }))
      .finally(() => setDownloading(false));
  };

  // Same field<->DB-column mapping Part Master Config saves — fetched once,
  // only used here to show each field's configured unit (e.g. "kg"); the
  // row labels themselves stay fixed, this screen's layout matches a real
  // HMI capture, not a generic field-mapping list like Part Master Config.
  useEffect(() => {
    fetch('/api/part-master-config')
      .then(readJsonOrThrow)
      .then(d => { if (Array.isArray(d.fields) && d.fields.length) setFields(d.fields); })
      .catch(() => {});
  }, []);

  const loadPartNumbers = () => fetch('/api/part-master/part-numbers')
    .then(readJsonOrThrow)
    .then(d => setPartNumbers(d.partNumbers || []))
    .catch(e => setError(e.message));

  useEffect(() => { loadPartNumbers(); }, []);

  const loadDetail = partNumber => {
    if (!partNumber) { setRow(null); setWarnings([]); setSelected(''); return; }
    setLoading(true);
    setError('');
    fetch(`/api/part-master/${encodeURIComponent(partNumber)}`)
      .then(readJsonOrThrow)
      .then(d => { setRow(d.data); setWarnings(d.warnings || []); setSelected(partNumber); })
      .catch(e => { setRow(null); setWarnings([]); setError(e.message); })
      .finally(() => setLoading(false));
  };

  const onRefresh = () => {
    loadPartNumbers();
    if (selected) loadDetail(selected);
  };

  const unit = id => fields.find(f => f.id === id)?.unit || '';
  const val = (id, fallbackUnit = '') => {
    if (!row || row[id] == null || row[id] === '') return '';
    const u = unit(id) || fallbackUnit;
    return u ? `${row[id]} ${u}` : String(row[id]);
  };

  return (
    <div style={{
      width: '100%', height: '100%', overflow: 'hidden', background: T.pageBg,
      display: 'flex', flexDirection: 'column', fontFamily: FONT,
    }}>
      <div style={{
        background: T.cardHdr, borderBottom: `3px solid ${T.accent}`,
        padding: '10px 28px', flexShrink: 0,
        display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 14,
        boxShadow: '0 2px 12px rgba(0,0,0,0.08)',
      }}>
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontSize: 16, fontWeight: 700, color: T.textWh }}>Next Load Entry</div>
        </div>
      </div>

      <div style={{ flex: 1, overflowY: 'auto', padding: 12, display: 'flex', justifyContent: 'center' }}>
        <div style={{ width: '100%', maxWidth: 1100, display: 'flex', flexDirection: 'column', gap: 8 }}>

          <Card>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <LabelChip width={150}>Select Part Number</LabelChip>
              <select value={selected} onChange={e => loadDetail(e.target.value)} style={{
                flex: 1, padding: '5px 10px', borderRadius: 5, background: T.cardBg,
                color: T.textLt, fontSize: 11.5, border: `1.5px solid ${T.border}`, fontFamily: 'inherit',
              }}>
                <option value="">{loading ? 'Loading…' : '— select —'}</option>
                {partNumbers.map(pn => <option key={pn} value={pn}>{pn}</option>)}
              </select>
              {/* PanelButton grows to fill its flex row by default (bottom
                  action row wants that) — wrapped here so it doesn't also
                  stretch to match the dropdown's width in this row. */}
              <div><PanelButton label="Refresh" onClick={onRefresh} /></div>
              <div><PanelButton label="Search" disabled /></div>
            </div>
            {error && <div style={{ fontSize: 11, color: '#C62828', marginTop: 6 }}>{error}</div>}
            {warnings.length > 0 && (
              <div style={{ fontSize: 11, color: '#A84B00', marginTop: 6, lineHeight: 1.5 }}>
                ⚠ {warnings.length} field{warnings.length === 1 ? '' : 's'} couldn't be read — configured database
                column not found: {warnings.map(w => w.column).join(', ')}. Fix on Part Master Config.
              </div>
            )}
          </Card>

          <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
            <Card style={{ flex: 1 }}>
              <Row label="Part Name" value={val('PartName')} valueWidth={320} />
              <Row label="Client Name" value={val('CustomerName')} valueWidth={320} />
              <Row label="Description" value={val('PartDescription')} valueWidth={320} />
              <Row label="Area Per Part" value={val('SurfaceAreaPerPart', 'sq ft')} range="Range (0-500 sq.dm.)" />
              <Row label="Weight Per Part" value={val('WeightPerPart', 'kg')} range="Range (0-1000 gm)" />

              <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 5 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <LabelChip>Total Weight</LabelChip>
                  <input
                    type="number" value={totalWeight} onChange={e => setTotalWeight(e.target.value)}
                    placeholder="0" style={{
                      width: 90, padding: '5px 8px', borderRadius: 5, background: '#FFFFFF',
                      color: T.textWh, fontSize: 11.5, textAlign: 'center', fontFamily: 'inherit',
                      border: `1.5px solid ${T.border}`, outline: 'none',
                    }}
                  />
                  <Range>Range (0-500)</Range>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <LabelChip width={110}>Actual Load Cell</LabelChip>
                  <ValueBox value="0" width={60} />
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                <LabelChip>Load Type Selection</LabelChip>
                <ValueBox value="" width={60} />
              </div>

              <div style={{ border: `1.5px solid ${T.border}`, borderRadius: 6, padding: '6px 10px' }}>
                <div style={{
                  fontSize: 10, fontWeight: 700, color: T.accent, letterSpacing: 1,
                  textAlign: 'center', marginBottom: 4, textTransform: 'uppercase',
                }}>Load Type</div>
                {LOAD_TYPES.map(t => (
                  <div key={t} style={{ fontSize: 10.5, color: T.textLt, padding: '1px 0' }}>{t}</div>
                ))}
              </div>
            </Card>

            <div style={{ width: 280, display: 'flex', flexDirection: 'column', gap: 8, flexShrink: 0 }}>
              <Card title="Current Density">
                {cdRows.map(r => {
                  const fieldId = cdFieldFor(r.name);
                  return (
                    <Row key={r.id} label={`${r.name} CD`}
                      value={fieldId ? val(fieldId, 'A/dm2') : '—'}
                      labelWidth={120} valueWidth={110}
                    />
                  );
                })}
              </Card>
              <Card title="Calculated Current — Next Load" tinted>
                {cdRows.map(r => {
                  const v = calcCurrents[r.id];
                  return (
                    <Row key={r.id} label={r.name}
                      value={v != null ? `${v.toFixed(2)} amps` : '0 amps'}
                      range="Range (0-1500 Amps.)" labelWidth={80} valueWidth={80}
                    />
                  );
                })}
              </Card>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'row', gap: 10, justifyContent: 'center' }}>
            <PanelButton label="Calculate Current" onClick={calculateCurrent} disabled={!row} />
            <PanelButton label="Download To PLC" onClick={downloadToPlc} disabled={!row || downloading} />
            <PanelButton label="Part Master" onClick={onNavigateToPartMaster} />
          </div>
        </div>
      </div>

      <div style={{
        background: T.panelBg, borderTop: `2px solid ${T.border}`,
        padding: '6px 28px', flexShrink: 0,
        display: 'flex', justifyContent: 'flex-end',
        boxShadow: '0 -2px 10px rgba(0,0,0,0.08)',
      }}>
        {onBack && (
          <button onClick={onBack} style={{
            padding: '6px 14px', fontSize: 11, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
            background: T.cardBg, border: `1.5px solid ${T.border}`, color: '#3A4F6A', borderRadius: 5, marginRight: 'auto',
          }}>← Back</button>
        )}
      </div>

      <CenterToast toast={toast} onClose={() => setToast(null)} />
    </div>
  );
}
