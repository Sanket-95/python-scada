// Part Master Config — sidebar: CONFIGS > Part Master Config. Lets a user
// add or remove Part Master fields, and remap each one's underlying
// [dbo].[PartMaster] database column, without touching code. Default
// sample structure shown on first open is DEFAULT_PART_MASTER_FIELDS
// (config/partMaster.js) — the same column names this feature originally
// shipped with — fully editable from there.
//
// Workflow this feeds (main.py/db_client.py): Select Part Number (the key
// field's own mapped column) picks a row; every OTHER configured field's
// mapped column is then fetched for that same row. If one field's mapped
// column doesn't actually exist in the real table (a typo, or a column
// that got renamed on the DB side), that ONE field just comes back empty —
// every other field still loads/saves normally — and PartMasterPage.jsx
// shows a warning naming exactly which field/column, instead of the whole
// page breaking. This page is only the mapping editor; that resilience
// itself lives in db_client.py's _select_with_fallback and the matching
// insert/update helpers.
//
// Saved into userCfg.partMasterFields (GET/POST /api/part-master-config,
// main.py) — a new FIELD inside the already-exe-seeded savedUserConfig.json,
// so no exe_builder.py/MASTER_CONFIG_FILES change was needed for this to
// survive into a generated exe (only a brand-new persisted FILE would need
// one — see CLAUDE.md's standing rule on that).

import { useEffect, useState } from 'react';
import { DEFAULT_PART_MASTER_FIELDS } from '../config/partMaster';

const T = {
  pageBg: '#F0F2F6', panelBg: '#FFFFFF', cardBg: '#F4F5FA', cardHdr: '#E8EBF4',
  border: '#C4C8D4', accent: '#1565C0', ok: '#2E7D32', danger: '#C62828',
  textWh: '#1A2035', textLt: '#3A4F6A', textDim: '#8090A8',
};
const FONT = "'Segoe UI', system-ui, monospace";

const genId = () => `field_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function readJsonOrThrow(res) {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.detail || res.statusText);
  return body;
}

// Same minimal self-built toast as PartMasterPage.jsx — not shared on
// purpose, each page's own presentational bits stay local to that file,
// same convention as everywhere else in this app.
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

export default function PartMasterConfigPage({ onBack }) {
  const [fields, setFields] = useState(DEFAULT_PART_MASTER_FIELDS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [toast, showToast] = useToast();

  useEffect(() => {
    fetch('/api/part-master-config')
      .then(readJsonOrThrow)
      .then(d => { if (Array.isArray(d.fields) && d.fields.length) setFields(d.fields); })
      .catch(e => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  const keyField = fields.find(f => f.isKey) || fields[0];
  const otherFields = fields.filter(f => f !== keyField);

  const updateKeyField = patch => setFields(prev => prev.map(f => (f === keyField ? { ...f, ...patch } : f)));
  const updateField = (id, patch) => setFields(prev => prev.map(f => (f.id === id ? { ...f, ...patch } : f)));
  const removeField = id => setFields(prev => prev.filter(f => f.id !== id));
  const addField = () => setFields(prev => [...prev, {
    id: genId(), label: '', dbColumn: '', type: 'text', unit: '', isKey: false,
  }]);
  const resetToDefault = () => {
    if (!window.confirm('Reset every field back to the default structure? This discards any custom fields or remapping you made here (not yet-saved changes only — nothing in the database itself is touched).')) return;
    setFields(DEFAULT_PART_MASTER_FIELDS);
  };

  const save = () => {
    setSaving(true);
    setError('');
    fetch('/api/part-master-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields }),
    })
      .then(readJsonOrThrow)
      .then(d => { setFields(d.fields); showToast('Part Master field mapping saved.', 'success'); })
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
        <div style={{ fontSize: 16, fontWeight: 700, color: T.textWh }}>Part Master Config</div>
      </div>

      <div style={{ flex: 1, overflowY: 'auto', padding: 20, display: 'flex', alignItems: 'flex-start', justifyContent: 'center' }}>
        <div style={{
          background: T.panelBg, border: `1px solid ${T.border}`, borderRadius: 10,
          padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: 10,
          width: '100%', maxWidth: 920,
        }}>
          <div style={{ fontSize: 12, color: T.textLt, lineHeight: 1.6 }}>
            Maps each Part Master field to its real database column. Select Part Number on the Part Master page
            looks up a row by the <strong style={{ color: T.textWh }}>Part Number</strong> row's column below;
            every other field is then read from its own mapped column. Add or remove fields as needed — if a
            mapped column turns out wrong, Part Master shows a warning naming it rather than failing the whole page.
          </div>

          {loading ? (
            <div style={{ fontSize: 12, color: T.textDim }}>Loading…</div>
          ) : (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: '150px 1fr 1fr 110px 110px 36px', gap: 10, alignItems: 'center', fontSize: 10.5, color: T.textDim, fontWeight: 700, letterSpacing: 0.5, padding: '0 2px' }}>
                <div>ROLE</div><div>FIELD NAME</div><div>DATABASE COLUMN</div><div>TYPE</div><div>UNIT</div><div />
              </div>

              {/* Part Number — fixed, non-removable key row */}
              <div style={{ display: 'grid', gridTemplateColumns: '150px 1fr 1fr 110px 110px 36px', gap: 10, alignItems: 'center' }}>
                <div style={{
                  padding: '7px 10px', borderRadius: 6, background: '#E3F2FD', color: T.accent,
                  fontWeight: 700, fontSize: 11, textAlign: 'center', border: `1.5px solid ${T.accent}`,
                }}>KEY 🔒</div>
                <TextCell value={keyField.label} onChange={v => updateKeyField({ label: v })} placeholder="Part Number" />
                <TextCell value={keyField.dbColumn} onChange={v => updateKeyField({ dbColumn: v })} placeholder="PartNumber" />
                <div style={{ fontSize: 11, color: T.textDim, textAlign: 'center' }}>text</div>
                <div />
                <div />
              </div>

              {otherFields.map(f => (
                <div key={f.id} style={{ display: 'grid', gridTemplateColumns: '150px 1fr 1fr 110px 110px 36px', gap: 10, alignItems: 'center' }}>
                  <div style={{
                    padding: '7px 10px', borderRadius: 6, background: T.cardHdr, color: T.textLt,
                    fontWeight: 700, fontSize: 11, textAlign: 'center', border: `1.5px solid ${T.border}`,
                  }}>FIELD</div>
                  <TextCell value={f.label} onChange={v => updateField(f.id, { label: v })} placeholder="Field name" />
                  <TextCell value={f.dbColumn} onChange={v => updateField(f.id, { dbColumn: v })} placeholder="Database column" />
                  <select value={f.type} onChange={e => updateField(f.id, { type: e.target.value })} style={{
                    padding: '7px 8px', borderRadius: 6, background: '#FFFFFF', color: T.textWh, fontSize: 11.5,
                    border: `1.5px solid ${T.border}`, fontFamily: 'inherit',
                  }}>
                    <option value="text">Text</option>
                    <option value="number">Number</option>
                  </select>
                  {f.type === 'number' ? (
                    <TextCell value={f.unit || ''} onChange={v => updateField(f.id, { unit: v })} placeholder="e.g. kg" />
                  ) : <div />}
                  <button onClick={() => removeField(f.id)} title="Remove field" style={{
                    background: 'transparent', border: 'none', color: T.danger, fontSize: 16,
                    cursor: 'pointer', justifySelf: 'center',
                  }}>✕</button>
                </div>
              ))}

              <div>
                <button onClick={addField} style={{
                  padding: '8px 16px', fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
                  background: T.cardBg, border: `1.5px dashed ${T.border}`, color: T.accent, borderRadius: 6,
                }}>+ Add Field</button>
              </div>

              {error && <div style={{ fontSize: 11.5, color: T.danger }}>{error}</div>}

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 10, paddingTop: 14, borderTop: `1px solid ${T.border}`, gap: 10 }}>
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
