// Trend Config — sidebar: CONFIGS > Trend Config. Chooses which Trend
// "kinds" (Current/Temperature/PH/...) are deployed, and maps each one to
// its real historian table (e.g. [dbo].[TrendCurrentData]) + time column +
// the set of numeric parameter columns to chart — without touching code.
// Default sample structure shown on first open is DEFAULT_TREND_CONFIG
// (config/trend.js), built from the two real queries supplied when this
// page was requested (TrendCurrentData / TrendTempData) — fully editable
// from here, same "sample default, not a fixed schema" shape as
// PartMasterConfigPage.jsx.
//
// A trend only shows up as a tab on the Trend page (TrendPage.jsx) once its
// own "Deployed" checkbox is on here AND it has a table + at least one
// parameter — same "+Add Parameter"-style gating the Column Config page's
// param-kind columns already use elsewhere in this app (never add a
// chartable series anywhere except through its own config screen first).
//
// Saved into userCfg.trendConfig (GET/POST /api/trend-config, main.py) — a
// new FIELD inside the already-exe-seeded savedUserConfig.json, same as
// partMasterFields, so no exe_builder.py/MASTER_CONFIG_FILES change was
// needed for this to survive into a generated exe.

import { useEffect, useState } from 'react';
import { DEFAULT_TREND_CONFIG, genTrendId, genTrendParamId } from '../config/trend';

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

// Same minimal self-built toast as PartMasterConfigPage.jsx — not shared,
// each page keeps its own presentational bits local, same convention as
// everywhere else in this app.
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

function TextCell({ value, onChange, placeholder, width }) {
  return (
    <input
      value={value}
      onChange={e => onChange(e.target.value)}
      placeholder={placeholder}
      style={{
        width, padding: '7px 10px', borderRadius: 6, background: '#FFFFFF',
        color: T.textWh, fontSize: 12, border: `1.5px solid ${T.border}`, fontFamily: 'inherit',
      }}
    />
  );
}

export default function TrendConfigPage({ onBack }) {
  const [trends, setTrends] = useState(DEFAULT_TREND_CONFIG);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [toast, showToast] = useToast();

  useEffect(() => {
    fetch('/api/trend-config')
      .then(readJsonOrThrow)
      .then(d => { if (Array.isArray(d.trends) && d.trends.length) setTrends(d.trends); })
      .catch(e => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  const updateTrend = (id, patch) => setTrends(prev => prev.map(t => (t.id === id ? { ...t, ...patch } : t)));
  const removeTrend = id => setTrends(prev => prev.filter(t => t.id !== id));
  const addTrend = () => setTrends(prev => [...prev, {
    id: genTrendId(), label: '', enabled: false, database: '', table: '', timeColumn: 'LocalCol', parameters: [],
  }]);
  const resetToDefault = () => {
    if (!window.confirm('Reset every trend back to the default structure? This discards any custom trends or mapping changes made here (not yet-saved changes only — nothing in the database itself is touched).')) return;
    setTrends(DEFAULT_TREND_CONFIG);
  };

  const addParam = tid => setTrends(prev => prev.map(t => (t.id === tid
    ? { ...t, parameters: [...t.parameters, { id: genTrendParamId(), label: '', dbColumn: '' }] }
    : t)));
  const updateParam = (tid, pid, patch) => setTrends(prev => prev.map(t => (t.id === tid
    ? { ...t, parameters: t.parameters.map(p => (p.id === pid ? { ...p, ...patch } : p)) }
    : t)));
  const removeParam = (tid, pid) => setTrends(prev => prev.map(t => (t.id === tid
    ? { ...t, parameters: t.parameters.filter(p => p.id !== pid) }
    : t)));

  const save = () => {
    setSaving(true);
    setError('');
    fetch('/api/trend-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trends }),
    })
      .then(readJsonOrThrow)
      .then(d => { setTrends(d.trends); showToast('Trend configuration saved.', 'success'); })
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
        <div style={{ fontSize: 16, fontWeight: 700, color: T.textWh }}>Trend Config</div>
      </div>

      <div style={{ flex: 1, overflowY: 'auto', padding: 20, display: 'flex', alignItems: 'flex-start', justifyContent: 'center' }}>
        <div style={{
          background: T.panelBg, border: `1px solid ${T.border}`, borderRadius: 10,
          padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: 16,
          width: '100%', maxWidth: 980,
        }}>
          <div style={{ fontSize: 12, color: T.textLt, lineHeight: 1.6 }}>
            Each row below is one Trend "kind" shown as its own tab on the Trend page. Mark a trend{' '}
            <strong style={{ color: T.textWh }}>Deployed</strong> to make it appear there — it needs a{' '}
            <strong style={{ color: T.textWh }}>Table</strong> and at least one parameter first.{' '}
            <strong style={{ color: T.textWh }}>Database</strong> is only needed when that table lives in a
            different database than the one set on the Database Connection Test page (e.g. a historian DB on the
            same SQL Server instance) — leave it blank otherwise. Time Column is the datetime column every
            parameter is charted against (defaults to <code>LocalCol</code>, matching the sample historian tables
            this feature shipped against).
          </div>

          {loading ? (
            <div style={{ fontSize: 12, color: T.textDim }}>Loading…</div>
          ) : (
            <>
              {trends.map(t => (
                <div key={t.id} style={{
                  border: `1.5px solid ${T.border}`, borderRadius: 8, background: T.cardBg,
                  padding: 14, display: 'flex', flexDirection: 'column', gap: 10,
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, fontWeight: 700, color: t.enabled ? T.ok : T.textDim }}>
                      <input type="checkbox" checked={!!t.enabled} onChange={e => updateTrend(t.id, { enabled: e.target.checked })} />
                      Deployed
                    </label>
                    <TextCell value={t.label} onChange={v => updateTrend(t.id, { label: v })} placeholder="Tab label (e.g. Current)" width={180} />
                    <TextCell value={t.database} onChange={v => updateTrend(t.id, { database: v })} placeholder="Database (optional)" width={170} />
                    <TextCell value={t.table} onChange={v => updateTrend(t.id, { table: v })} placeholder="Table (e.g. TrendCurrentData)" width={220} />
                    <TextCell value={t.timeColumn} onChange={v => updateTrend(t.id, { timeColumn: v })} placeholder="Time column" width={120} />
                    <button onClick={() => removeTrend(t.id)} title="Remove this trend" style={{
                      marginLeft: 'auto', background: 'transparent', border: 'none', color: T.danger, fontSize: 16, cursor: 'pointer',
                    }}>✕</button>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingLeft: 4 }}>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 32px', gap: 8, fontSize: 10, color: T.textDim, fontWeight: 700, letterSpacing: 0.5 }}>
                      <div>PARAMETER LABEL</div><div>DATABASE COLUMN</div><div />
                    </div>
                    {t.parameters.map(p => (
                      <div key={p.id} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 32px', gap: 8, alignItems: 'center' }}>
                        <TextCell value={p.label} onChange={v => updateParam(t.id, p.id, { label: v })} placeholder="e.g. Anodic Cleaning Act Current" />
                        <TextCell value={p.dbColumn} onChange={v => updateParam(t.id, p.id, { dbColumn: v })} placeholder="e.g. ANODIC_CLEANING_ActCurrent" />
                        <button onClick={() => removeParam(t.id, p.id)} title="Remove parameter" style={{
                          background: 'transparent', border: 'none', color: T.danger, fontSize: 14, cursor: 'pointer', justifySelf: 'center',
                        }}>✕</button>
                      </div>
                    ))}
                    {t.parameters.length === 0 && (
                      <div style={{ fontSize: 11, color: T.textDim }}>No parameters yet.</div>
                    )}
                    <div>
                      <button onClick={() => addParam(t.id)} style={{
                        padding: '5px 12px', fontSize: 11, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
                        background: T.panelBg, border: `1.5px dashed ${T.border}`, color: T.accent, borderRadius: 5,
                      }}>+ Add Parameter</button>
                    </div>
                  </div>
                </div>
              ))}

              <div>
                <button onClick={addTrend} style={{
                  padding: '8px 16px', fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
                  background: T.cardBg, border: `1.5px dashed ${T.border}`, color: T.accent, borderRadius: 6,
                }}>+ Add Trend</button>
              </div>

              {error && <div style={{ fontSize: 11.5, color: T.danger }}>{error}</div>}

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4, paddingTop: 14, borderTop: `1px solid ${T.border}`, gap: 10 }}>
                <div style={{ display: 'flex', gap: 10 }}>
                  {onBack && (
                    <button onClick={onBack} style={{
                      padding: '9px 18px', fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
                      background: T.cardBg, border: `1.5px solid ${T.border}`, color: T.textLt, borderRadius: 6,
                    }}>← Back</button>
                  )}
                  <button onClick={resetToDefault} style={{
                    padding: '9px 18px', fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
                    background: T.cardBg, border: `1.5px solid ${T.border}`, color: T.textLt, borderRadius: 6,
                  }}>↺ Reset to Default</button>
                </div>
                <button onClick={save} disabled={saving} style={{
                  padding: '10px 26px', fontSize: 12.5, fontWeight: 700, cursor: saving ? 'default' : 'pointer',
                  fontFamily: 'inherit', borderRadius: 6, border: 'none', color: '#FFFFFF',
                  background: saving ? T.textDim : T.accent,
                }}>{saving ? 'Saving…' : '💾 Save Configuration'}</button>
              </div>
            </>
          )}
        </div>
      </div>
      <Toast toast={toast} />
    </div>
  );
}
