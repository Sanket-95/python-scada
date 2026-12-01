// Data Logger Config — sidebar: CONFIGS > Data Logger Config. Config surface
// for the GET/PUT wagon-event data logger described in GET_PUT_DATALOGGING.md
// (the actual engine lives in backend-fastapi/datalogger.py): the 3 tables
// it writes to — LoadData / LoadPartDetails / LoadDipTime (DEFAULT_
// DATALOGGER_TABLES, config/dataLogger.js) — plus the Load/Unload station
// numbers that tell a "new load starts" event apart from a "load finishes"
// one (every other station number is a plain process-station dip). Table
// names (and optional database, same "blank = use the Database Connection
// Test page's own connection" meaning as Trend Config's own Database field)
// are editable per plant, same reason as every other DB-backed feature in
// this app: a different plant's DB won't use these exact table names.
//
// Each row's small "ⓘ" button opens a modal showing (and letting you edit)
// that table's `createTableSql` — a plain reference CREATE TABLE statement
// for an admin to run manually in SSMS if the table doesn't exist yet. This
// app never executes DDL itself; the field is pure documentation, saved
// alongside everything else by the one page-level Save button below.
//
// Saved into userCfg.dataLoggerConfig (GET/POST /api/datalogger-config,
// main.py) — a new FIELD inside the already-exe-seeded savedUserConfig.json,
// same as trendConfig/partMasterFields, so no exe_builder.py/
// MASTER_CONFIG_FILES change was needed for this to survive into a
// generated exe.

import { useEffect, useState } from 'react';
import { DEFAULT_DATALOGGER_TABLES, DEFAULT_LOAD_STATION, DEFAULT_UNLOAD_STATION } from '../config/dataLogger';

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

// Same minimal self-built toast as TrendConfigPage.jsx/PartMasterConfigPage.jsx.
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

// The "ⓘ" reference-SQL modal — same fixed-overlay shape as
// StationParamsImportModal.jsx's own upload modal.
function SchemaModal({ table, onChange, onClose }) {
  if (!table) return null;
  return (
    <div style={{
      position: 'fixed', inset: 0, background: 'rgba(10,20,34,0.55)', zIndex: 200,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
    }}>
      <div style={{
        background: T.panelBg, borderRadius: 10, width: 700, maxWidth: '92vw',
        maxHeight: '88vh', overflow: 'hidden', display: 'flex', flexDirection: 'column',
        fontFamily: FONT, boxShadow: '0 12px 40px rgba(0,0,0,0.35)',
      }}>
        <div style={{
          background: T.cardHdr, borderBottom: `3px solid ${T.accent}`,
          padding: '14px 24px', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        }}>
          <div>
            <div style={{ fontSize: 11, color: T.accent, letterSpacing: 2, fontWeight: 700 }}>REFERENCE SCHEMA</div>
            <div style={{ fontSize: 16, fontWeight: 700, color: T.textWh, marginTop: 2 }}>{table.label} — CREATE TABLE</div>
          </div>
          <button onClick={onClose} style={{
            background: 'transparent', border: 'none', fontSize: 18, color: T.textDim, cursor: 'pointer',
          }}>✕</button>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ fontSize: 12.5, color: T.textLt, lineHeight: 1.6 }}>
            Paste this table's <strong>CREATE TABLE</strong> statement here for reference — purely documentation,
            kept alongside this project's config so an admin setting up a new plant's database knows exactly what
            to create. This app never runs it; if {table.tableName || table.label} doesn't exist yet, run this
            statement yourself in SSMS (or your tool of choice).
          </div>
          <textarea
            value={table.createTableSql}
            onChange={e => onChange(e.target.value)}
            placeholder={`-- Paste the CREATE TABLE statement for ${table.tableName || table.label} here`}
            spellCheck={false}
            style={{
              width: '100%', minHeight: 280, resize: 'vertical', padding: '12px 14px',
              borderRadius: 6, background: T.cardBg, color: T.textWh, fontSize: 12.5,
              border: `1.5px solid ${T.border}`, fontFamily: "'Consolas', 'Courier New', monospace",
              lineHeight: 1.5, boxSizing: 'border-box',
            }}
          />
        </div>

        <div style={{ padding: '14px 24px', borderTop: `1px solid ${T.border}`, display: 'flex', justifyContent: 'flex-end' }}>
          <button onClick={onClose} style={{
            padding: '9px 20px', fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
            background: T.accent, border: 'none', color: '#FFFFFF', borderRadius: 6,
          }}>Close</button>
        </div>
      </div>
    </div>
  );
}

export default function DataLoggerConfigPage({ onBack }) {
  const [tables, setTables] = useState(DEFAULT_DATALOGGER_TABLES);
  const [loadStation, setLoadStation] = useState(DEFAULT_LOAD_STATION);
  const [unloadStation, setUnloadStation] = useState(DEFAULT_UNLOAD_STATION);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [infoOpenId, setInfoOpenId] = useState(null);
  const [toast, showToast] = useToast();

  useEffect(() => {
    fetch('/api/datalogger-config')
      .then(readJsonOrThrow)
      .then(d => {
        if (Array.isArray(d.tables) && d.tables.length) setTables(d.tables);
        if (Number.isFinite(d.loadStation)) setLoadStation(d.loadStation);
        if (Number.isFinite(d.unloadStation)) setUnloadStation(d.unloadStation);
      })
      .catch(e => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  const updateTable = (id, patch) => setTables(prev => prev.map(t => (t.id === id ? { ...t, ...patch } : t)));
  const resetToDefault = () => {
    if (!window.confirm('Reset every table back to its default name and clear any reference SQL entered here? (Not yet-saved changes only — nothing in the database itself is touched.)')) return;
    setTables(DEFAULT_DATALOGGER_TABLES);
    setLoadStation(DEFAULT_LOAD_STATION);
    setUnloadStation(DEFAULT_UNLOAD_STATION);
  };

  const save = () => {
    setSaving(true);
    setError('');
    fetch('/api/datalogger-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tables, loadStation: Number(loadStation), unloadStation: Number(unloadStation) }),
    })
      .then(readJsonOrThrow)
      .then(d => {
        setTables(d.tables);
        setLoadStation(d.loadStation);
        setUnloadStation(d.unloadStation);
        showToast('Data Logger configuration saved.', 'success');
      })
      .catch(e => { setError(e.message); showToast(e.message, 'error'); })
      .finally(() => setSaving(false));
  };

  const infoTable = tables.find(t => t.id === infoOpenId) || null;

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
        <div style={{ fontSize: 16, fontWeight: 700, color: T.textWh }}>Data Logger Config</div>
      </div>

      <div style={{ flex: 1, overflowY: 'auto', padding: 20, display: 'flex', alignItems: 'flex-start', justifyContent: 'center' }}>
        <div style={{
          background: T.panelBg, border: `1px solid ${T.border}`, borderRadius: 10,
          padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: 16,
          width: '100%', maxWidth: 900,
        }}>
          <div style={{ fontSize: 12, color: T.textLt, lineHeight: 1.6 }}>
            These are the tables the wagon GET/PUT data logger will write to. Each row's{' '}
            <strong style={{ color: T.textWh }}>Table Name</strong> is editable — a different plant's database may
            not use these exact names. <strong style={{ color: T.textWh }}>Database</strong> is only needed when
            that table lives in a different database than the one set on the Database Connection Test page —
            leave it blank otherwise. Leaving a Table Name blank means that table is skipped entirely. Click a
            row's <strong style={{ color: T.textWh }}>ⓘ</strong> button to view or paste its reference{' '}
            <code>CREATE TABLE</code> statement — documentation only, never run by this app.
          </div>

          <div style={{
            display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap',
            background: T.cardBg, border: `1.5px solid ${T.border}`, borderRadius: 8, padding: '10px 14px',
          }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, fontWeight: 600, color: T.textWh }}>
              Load Station #
              <input type="number" value={loadStation} onChange={e => setLoadStation(e.target.value)} style={{
                width: 70, padding: '6px 8px', borderRadius: 6, background: '#FFFFFF',
                color: T.textWh, fontSize: 12, border: `1.5px solid ${T.border}`, fontFamily: 'inherit',
              }} />
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, fontWeight: 600, color: T.textWh }}>
              Unload Station #
              <input type="number" value={unloadStation} onChange={e => setUnloadStation(e.target.value)} style={{
                width: 70, padding: '6px 8px', borderRadius: 6, background: '#FFFFFF',
                color: T.textWh, fontSize: 12, border: `1.5px solid ${T.border}`, fontFamily: 'inherit',
              }} />
            </label>
            <div style={{ fontSize: 11, color: T.textDim, lineHeight: 1.5 }}>
              A wagon GET here means a new load is starting; a PUT at Unload Station means a load is finished.
              Every other station number is a plain process-station dip (in on PUT, out on GET).
            </div>
          </div>

          {loading ? (
            <div style={{ fontSize: 12, color: T.textDim }}>Loading…</div>
          ) : (
            <>
              {tables.map(t => (
                <div key={t.id} style={{
                  border: `1.5px solid ${T.border}`, borderRadius: 8, background: T.cardBg,
                  padding: 14, display: 'flex', flexDirection: 'column', gap: 8,
                }}>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 700, color: T.textWh }}>{t.label}</div>
                    <div style={{ fontSize: 11.5, color: T.textLt }}>{t.description}</div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <TextCell value={t.database} onChange={v => updateTable(t.id, { database: v })} placeholder="Database (optional)" width={170} />
                    <TextCell value={t.tableName} onChange={v => updateTable(t.id, { tableName: v })} placeholder={`Table name (e.g. ${t.label})`} width={220} />
                    <button onClick={() => setInfoOpenId(t.id)} title="View / edit reference CREATE TABLE statement" style={{
                      width: 28, height: 28, borderRadius: '50%', border: `1.5px solid ${T.border}`,
                      background: T.panelBg, color: T.accent, fontSize: 13, fontWeight: 700, cursor: 'pointer',
                      display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'inherit',
                    }}>ⓘ</button>
                  </div>
                </div>
              ))}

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

      <SchemaModal
        table={infoTable}
        onChange={v => updateTable(infoOpenId, { createTableSql: v })}
        onClose={() => setInfoOpenId(null)}
      />
      <Toast toast={toast} />
    </div>
  );
}
