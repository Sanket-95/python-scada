// Next Load Config — sidebar: CONFIGS > Next Load Config. Config surface for
// Next Load Entry's own "Current Density" panel (NextLoadEntryPage.jsx —
// still a static placeholder there; this is the config half only, on
// request — "1st develop config page").
//
// Current Density is a plain, manually-named list — type a name, add/remove
// rows, same free-form shape as Column Config's custom columns. An earlier
// version picked each row from a dropdown of Trend Config's existing Set/
// Act current pairs instead; explicitly rejected on request ("not like
// that dropdown list just add row and enter name manually"). Saved into
// userCfg.nextLoadConfig.currentDensity (GET/POST /api/next-load-config,
// main.py) — a new FIELD inside the already-exe-seeded savedUserConfig.json,
// same convention as trendConfig/dataLoggerConfig, so no exe_builder.py/
// MASTER_CONFIG_FILES change was needed. Defaults to two rows — "Anodic"
// and "Alkaline", the names actually in use right now (main.py's own
// DEFAULT_CURRENT_DENSITY) — before anything's ever been saved.
//
// Each row also carries its own PLC write target (address + data type) and
// its own safe current range (Lower/Upper) — on request, so Next Load
// Entry's "Download To PLC" button can write that row's calculated current
// for real, but ONLY when both are configured and the value actually falls
// inside the range (see main.py's next_load_download_to_plc — the only PLC
// WRITE anywhere in this app). A blank address/range here is exactly what
// keeps that button from writing until someone sets it up on purpose.

import { useEffect, useState } from 'react';
import { TAG_DATA_TYPES } from '../config/tagConfig';

const T = {
  pageBg: '#F0F2F6', panelBg: '#FFFFFF', cardBg: '#F4F5FA', cardHdr: '#E8EBF4',
  border: '#C4C8D4', accent: '#1565C0', ok: '#2E7D32', danger: '#C62828',
  textWh: '#1A2035', textLt: '#3A4F6A', textDim: '#8090A8',
};
const FONT = "'Segoe UI', system-ui, monospace";

async function readJsonOrThrow(res) {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.detail || res.statusText);
  return body;
}

// Same minimal self-built toast as TrendConfigPage.jsx/DataLoggerConfigPage.jsx.
function Toast({ toast }) {
  if (!toast) return null;
  const ok = toast.kind !== 'error';
  return (
    <div style={{
      position: 'fixed', right: 24, bottom: 24, zIndex: 300,
      background: ok ? T.ok : T.danger, color: '#FFFFFF', fontFamily: FONT,
      fontSize: 13, fontWeight: 700, padding: '12px 20px', borderRadius: 8,
      boxShadow: '0 6px 20px rgba(0,0,0,0.3)', maxWidth: 420,
    }}>{(ok ? '✔ ' : '✖ ') + toast.message}</div>
  );
}

function useToast() {
  const [toast, setToast] = useState(null);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);
  return [toast, (message, kind = 'success') => setToast({ message, kind })];
}

function genId() {
  return 'cd_' + Math.random().toString(36).slice(2, 10);
}

export default function NextLoadConfigPage({ onBack }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [toast, showToast] = useToast();

  // Normalizes the backend's `null` (never configured) to '' — same
  // "blank" controlled-input value addRow() already uses for a brand-new
  // row, so a loaded row and a freshly-added one never disagree on type.
  const normalize = r => ({
    ...r,
    address: r.address || '',
    dataType: r.dataType || 'float32',
    rangeLow: r.rangeLow ?? '',
    rangeHigh: r.rangeHigh ?? '',
  });

  useEffect(() => {
    fetch('/api/next-load-config')
      .then(readJsonOrThrow)
      .then(d => setRows(Array.isArray(d.currentDensity) ? d.currentDensity.map(normalize) : []))
      .catch(e => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  const addRow = () => setRows(prev => [...prev, {
    id: genId(), name: '', address: '', dataType: 'float32', rangeLow: '', rangeHigh: '',
  }]);
  const removeRow = id => setRows(prev => prev.filter(r => r.id !== id));
  const updateRow = (id, patch) => setRows(prev => prev.map(r => (r.id === id ? { ...r, ...patch } : r)));

  const badRange = r => r.rangeLow !== '' && r.rangeHigh !== '' && Number(r.rangeLow) > Number(r.rangeHigh);

  const save = () => {
    if (rows.some(r => !r.name.trim())) {
      setError('Every row needs a name before saving.');
      return;
    }
    if (rows.some(badRange)) {
      setError("A row's Lower Range can't be greater than its Upper Range.");
      return;
    }
    setSaving(true);
    setError('');
    fetch('/api/next-load-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentDensity: rows }),
    })
      .then(readJsonOrThrow)
      .then(d => {
        setRows(d.currentDensity.map(normalize));
        showToast('Next Load configuration saved.', 'success');
      })
      .catch(e => { setError(e.message); showToast(e.message, 'error'); })
      .finally(() => setSaving(false));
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
        <div style={{ fontSize: 16, fontWeight: 700, color: T.textWh }}>Next Load Config</div>
      </div>

      <div style={{ flex: 1, overflowY: 'auto', padding: 20, display: 'flex', alignItems: 'flex-start', justifyContent: 'center' }}>
        <div style={{
          background: T.panelBg, border: `1px solid ${T.border}`, borderRadius: 10,
          padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: 16,
          width: '100%', maxWidth: 820,
        }}>
          <div style={{ fontSize: 12, color: T.textLt, lineHeight: 1.6 }}>
            <strong style={{ color: T.textWh }}>Current Density</strong> — rows shown on Next Load Entry's Current
            Density panel. Type each row's name, add or remove as needed. <strong style={{ color: T.textWh }}>PLC
            Address</strong>, <strong style={{ color: T.textWh }}>Data Type</strong> and the{' '}
            <strong style={{ color: T.textWh }}>Lower/Upper Range</strong> control Next Load Entry's "Download To
            PLC" button — it only writes a row's calculated current when all three are set AND the value actually
            falls inside that range; otherwise it's blocked with a warning.
          </div>

          {loading ? (
            <div style={{ fontSize: 12, color: T.textDim }}>Loading…</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {rows.map(row => (
                <div key={row.id} style={{
                  display: 'flex', flexDirection: 'column', gap: 8,
                  background: T.cardBg, border: `1.5px solid ${badRange(row) ? T.danger : T.border}`, borderRadius: 8, padding: '10px 14px',
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <input
                      value={row.name}
                      onChange={e => updateRow(row.id, { name: e.target.value })}
                      placeholder="e.g. Anodic"
                      style={{
                        flex: 1, padding: '7px 9px', fontSize: 13, fontWeight: 600, fontFamily: 'inherit',
                        borderRadius: 6, border: `1.5px solid ${T.border}`, background: '#FFFFFF', color: T.textWh,
                      }}
                    />
                    <button onClick={() => removeRow(row.id)} title="Remove row" style={{
                      width: 26, height: 26, borderRadius: '50%', border: `1.5px solid ${T.border}`,
                      background: T.panelBg, color: T.danger, fontSize: 13, fontWeight: 700, cursor: 'pointer',
                      display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'inherit',
                    }}>×</button>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 3, flex: '2 1 160px' }}>
                      <span style={{ fontSize: 9.5, color: T.textDim, letterSpacing: 0.5 }}>PLC ADDRESS</span>
                      <input
                        value={row.address}
                        onChange={e => updateRow(row.id, { address: e.target.value })}
                        placeholder="not configured"
                        style={{
                          padding: '6px 8px', fontSize: 12, fontFamily: 'inherit',
                          borderRadius: 6, border: `1.5px solid ${T.border}`, background: '#FFFFFF', color: T.textWh,
                        }}
                      />
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 3, flex: '2 1 150px' }}>
                      <span style={{ fontSize: 9.5, color: T.textDim, letterSpacing: 0.5 }}>DATA TYPE</span>
                      <select
                        value={row.dataType}
                        onChange={e => updateRow(row.id, { dataType: e.target.value })}
                        style={{
                          padding: '6px 8px', fontSize: 12, fontFamily: 'inherit',
                          borderRadius: 6, border: `1.5px solid ${T.border}`, background: '#FFFFFF', color: T.textWh,
                        }}
                      >
                        {TAG_DATA_TYPES.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
                      </select>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 3, flex: '1 1 90px' }}>
                      <span style={{ fontSize: 9.5, color: T.textDim, letterSpacing: 0.5 }}>LOWER RANGE</span>
                      <input
                        type="number" value={row.rangeLow}
                        onChange={e => updateRow(row.id, { rangeLow: e.target.value })}
                        placeholder="—"
                        style={{
                          padding: '6px 8px', fontSize: 12, fontFamily: 'inherit', textAlign: 'right',
                          borderRadius: 6, border: `1.5px solid ${T.border}`, background: '#FFFFFF', color: T.textWh,
                        }}
                      />
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 3, flex: '1 1 90px' }}>
                      <span style={{ fontSize: 9.5, color: T.textDim, letterSpacing: 0.5 }}>UPPER RANGE</span>
                      <input
                        type="number" value={row.rangeHigh}
                        onChange={e => updateRow(row.id, { rangeHigh: e.target.value })}
                        placeholder="—"
                        style={{
                          padding: '6px 8px', fontSize: 12, fontFamily: 'inherit', textAlign: 'right',
                          borderRadius: 6, border: `1.5px solid ${T.border}`, background: '#FFFFFF', color: T.textWh,
                        }}
                      />
                    </div>
                  </div>
                  {badRange(row) && (
                    <div style={{ fontSize: 10.5, color: T.danger }}>Lower Range can't be greater than Upper Range.</div>
                  )}
                </div>
              ))}
              <button onClick={addRow} style={{
                alignSelf: 'flex-start', padding: '8px 16px', fontSize: 12, fontWeight: 600, cursor: 'pointer',
                fontFamily: 'inherit', background: T.cardBg, border: `1.5px solid ${T.border}`,
                color: T.accent, borderRadius: 6,
              }}>+ Add Row</button>
            </div>
          )}

          {error && <div style={{ fontSize: 11.5, color: T.danger }}>{error}</div>}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4, paddingTop: 14, borderTop: `1px solid ${T.border}`, gap: 10 }}>
            {onBack && (
              <button onClick={onBack} style={{
                padding: '9px 18px', fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
                background: T.cardBg, border: `1.5px solid ${T.border}`, color: T.textLt, borderRadius: 6,
              }}>← Back</button>
            )}
            <button onClick={save} disabled={saving || loading} style={{
              padding: '10px 26px', fontSize: 12.5, fontWeight: 700, cursor: saving ? 'default' : 'pointer',
              fontFamily: 'inherit', borderRadius: 6, border: 'none', color: '#FFFFFF',
              background: saving ? T.textDim : T.accent,
            }}>{saving ? 'Saving…' : '💾 Save Configuration'}</button>
          </div>
        </div>
      </div>

      <Toast toast={toast} />
    </div>
  );
}
