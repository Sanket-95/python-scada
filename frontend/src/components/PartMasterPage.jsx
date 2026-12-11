// Part Master — layout/alignment/sizing matches notes/Partmaster.JPG (a real
// HMI screen capture) field-for-field: a label block beside each value box,
// Refresh/Search along the top next to Select Part Number, Add New/Update/
// Delete grouped bottom-left, Next Load on its own bottom-right. COLORS do
// NOT copy that screenshot's own pink/green/navy/red palette, though —
// this app's standard theme (T below) throughout, same palette as
// DbConnectionTestPage.jsx / NextLoadEntryPage.jsx.
//
// Full CRUD against [dbo].[PartMaster] (same savedDbConfig.json connection
// as the Part Number column, nothing new to configure):
//   - Select Part Number dropdown — exact pick, loads that row directly.
//   - A separate free-text Search box next to it — Search runs a PartNumber
//     LIKE '%text%' query (db_client.py's search_part_master). One match
//     loads directly; several matches narrow the dropdown to just those
//     (pick one from it); none shows an error.
//   - Refresh re-pulls the Select Part Number dropdown AND, if a part is
//     currently loaded, re-fetches its row too — so an externally deleted
//     record ("not there" anymore) is caught and the form clears with an
//     error, rather than going on showing stale data.
//   - Every field except Part Number itself is editable in place. Update
//     sends the edited values via PUT after a window.confirm (PartNumber
//     itself is never renamed in place — see db_client.py's
//     _PART_MASTER_EDITABLE_COLUMNS comment).
//   - Add New opens a popup with a blank entry form (Part Number included,
//     since it's the new row's own key); that popup's own Save button does
//     the INSERT (POST), not the main form — there's no "Save" button in
//     the main form itself for that reason.
//   - Delete removes the currently loaded row after a window.confirm
//     warning.
//   - A small self-built toast (bottom-right, auto-dismisses) confirms
//     success/failure for Update/Add/Delete — this app has no toast
//     library, and one wasn't worth adding for this.

import { useEffect, useState } from 'react';
import PartMasterImportModal from './PartMasterImportModal';
import { DEFAULT_PART_MASTER_FIELDS, toPayload, friendlyMessage } from '../config/partMaster';
import { downloadSampleExcelTemplate } from '../utils/excelSample';

const T = {
  pageBg: '#F0F2F6', panelBg: '#FFFFFF', cardBg: '#F4F5FA', cardHdr: '#E8EBF4',
  border: '#C4C8D4', accent: '#1565C0', ok: '#2E7D32', danger: '#C62828',
  textWh: '#1A2035', textLt: '#3A4F6A', textDim: '#8090A8',
};
const FONT = "'Segoe UI', system-ui, monospace";

function LabelChip({ children, width = 160, required }) {
  return (
    <div style={{
      width, flexShrink: 0, padding: '7px 10px', borderRadius: 6,
      background: required ? '#E3F2FD' : T.cardHdr,
      color: required ? T.accent : T.textLt,
      fontWeight: 700, fontSize: 11.5, textAlign: 'center',
      border: `1.5px solid ${required ? T.accent : T.border}`,
    }}>{children}</div>
  );
}

function FieldRow({ label, required, children }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
      <LabelChip required={required}>{label}</LabelChip>
      {children}
    </div>
  );
}

function DisplayField({ value }) {
  return (
    <div style={{
      flex: 1, padding: '7px 10px', borderRadius: 6, background: T.cardBg,
      color: T.textLt, fontSize: 12, textAlign: 'center',
      border: `1.5px solid ${T.border}`, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
    }}>{value ?? ' '}</div>
  );
}

function EditableField({ value, onChange, type, unit }) {
  return (
    <div style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 8 }}>
      <input
        type={type === 'number' ? 'number' : 'text'}
        step={type === 'number' ? 'any' : undefined}
        value={value ?? ''}
        onChange={e => onChange(e.target.value)}
        style={{
          flex: 1, padding: '7px 10px', borderRadius: 6, background: '#FFFFFF',
          color: T.textWh, fontSize: 12, border: `1.5px solid ${T.border}`, fontFamily: 'inherit',
        }}
      />
      {unit && <span style={{ fontSize: 10.5, color: T.textDim, flexShrink: 0 }}>{unit}</span>}
    </div>
  );
}

// A real-looking push button (beveled face, border, drop shadow, press-down
// state) — same approach as NextLoadEntryPage.jsx's PanelButton, in this
// app's own accent blue so every button across both pages reads as one
// consistent control-panel style.
function PanelButton({ label, onClick, small, primary, disabled }) {
  const [pressed, setPressed] = useState(false);
  const topColor = primary ? '#2E7BC4' : '#4A6A8A';
  const midColor = primary ? '#1565C0' : '#3A5570';
  const botColor = primary ? '#0B3D80' : '#243850';
  const borderColor = primary ? '#082C5E' : '#152436';
  const face = disabled
    ? 'linear-gradient(180deg, #9AA7B3 0%, #7C8793 100%)'
    : pressed
      ? `linear-gradient(180deg, ${midColor} 0%, ${botColor} 100%)`
      : `linear-gradient(180deg, ${topColor} 0%, ${midColor} 48%, ${botColor} 52%, ${botColor} 100%)`;
  const shadow = pressed
    ? `inset 0 1px 0 rgba(255,255,255,0.2), inset 0 2px 5px rgba(0,0,0,0.5), 0 1px 0 ${borderColor}`
    : `inset 0 1px 0 rgba(255,255,255,0.4), inset 0 -2px 4px rgba(0,0,0,0.3), 0 3px 0 ${borderColor}, 0 5px 8px rgba(0,0,0,0.25)`;
  return (
    <button
      onClick={disabled ? undefined : onClick}
      disabled={disabled}
      onMouseDown={() => !disabled && setPressed(true)}
      onMouseUp={() => setPressed(false)}
      onMouseLeave={() => setPressed(false)}
      style={{
        padding: small ? '7px 16px' : '12px 28px',
        fontFamily: FONT, fontSize: small ? 11 : 14, fontWeight: 800, letterSpacing: 0.6,
        textTransform: 'uppercase', color: disabled ? '#D8DEE4' : '#EAF4FF',
        textShadow: '0 1px 1px rgba(0,0,0,0.35)',
        background: face, border: `1px solid ${borderColor}`, borderRadius: 7,
        boxShadow: shadow, transform: pressed ? 'translateY(2px)' : 'none',
        cursor: disabled ? 'default' : 'pointer', transition: 'transform 0.05s, box-shadow 0.05s',
      }}
    >{label}</button>
  );
}

// Minimal self-built toast — bottom-right, auto-dismisses after 3s. No
// toast library in this app; not worth adding one for this.
function Toast({ toast }) {
  if (!toast) return null;
  const ok = toast.kind !== 'error';
  return (
    <div style={{
      position: 'fixed', right: 24, bottom: 24, zIndex: 300,
      background: ok ? T.ok : T.danger, color: '#FFFFFF', fontFamily: FONT,
      fontSize: 13, fontWeight: 700, padding: '12px 20px', borderRadius: 8,
      boxShadow: '0 6px 20px rgba(0,0,0,0.3)', maxWidth: 360,
    }}>{(ok ? '✔ ' : '✖ ') + toast.message}</div>
  );
}

function useToast() {
  const [toast, setToast] = useState(null);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(t);
  }, [toast]);
  return [toast, (message, kind = 'success') => setToast({ message, kind })];
}

const emptyRow = fields => Object.fromEntries(fields.map(f => [f.id, '']));

async function readJsonOrThrow(res) {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.detail || res.statusText);
  return body;
}

// Add New — a popup with its own blank form and its own Save button (the
// INSERT), separate from the main form which only ever reads/updates/
// deletes a selected row. `fields` is the current Part Master Config
// mapping (PartMasterConfigPage.jsx) — the key field (Part Number) always
// rendered first and required, every other field exactly as configured.
function AddNewModal({ fields, onClose, onSaved, onError }) {
  const keyField = fields.find(f => f.isKey) || fields[0];
  const valueFields = fields.filter(f => f !== keyField);
  const [row, setRow] = useState(() => emptyRow(fields));
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const set = (key, value) => setRow(prev => ({ ...prev, [key]: value }));

  const save = () => {
    const partNumber = String(row[keyField.id] || '').trim();
    if (!partNumber) { setErr(`${keyField.label} is required.`); return; }
    setSaving(true);
    setErr('');
    fetch('/api/part-master', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(toPayload(fields, row, partNumber)),
    })
      .then(readJsonOrThrow)
      .then(d => onSaved(partNumber, d.warnings || []))
      .catch(e => { const msg = friendlyMessage(e.message, fields); setErr(msg); onError?.(msg); })
      .finally(() => setSaving(false));
  };

  return (
    <div style={{
      position: 'fixed', inset: 0, background: 'rgba(10,20,34,0.55)', zIndex: 200,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
    }}>
      <div style={{
        background: T.panelBg, borderRadius: 10, width: 480, maxWidth: '92vw',
        maxHeight: '88vh', overflowY: 'auto', fontFamily: FONT,
        boxShadow: '0 12px 40px rgba(0,0,0,0.35)',
      }}>
        <div style={{
          background: T.cardHdr, borderBottom: `3px solid ${T.accent}`,
          padding: '14px 24px', fontSize: 15, fontWeight: 700, color: T.textWh,
        }}>Add New Part</div>

        <div style={{ padding: '18px 24px' }}>
          <FieldRow label={keyField.label} required>
            <EditableField value={row[keyField.id]} onChange={v => set(keyField.id, v)} type="text" />
          </FieldRow>
          {valueFields.map(f => (
            <FieldRow key={f.id} label={f.label}>
              <EditableField value={row[f.id]} onChange={v => set(f.id, v)} type={f.type} unit={f.unit} />
            </FieldRow>
          ))}
          {err && <div style={{ fontSize: 11.5, color: T.danger, marginTop: 4 }}>{err}</div>}
        </div>

        <div style={{
          borderTop: `1px solid ${T.border}`, padding: '12px 24px',
          display: 'flex', justifyContent: 'flex-end', gap: 10,
        }}>
          <button onClick={onClose} style={{
            padding: '8px 18px', fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
            background: T.cardBg, border: `1.5px solid ${T.border}`, color: T.textLt, borderRadius: 6,
          }}>Cancel</button>
          <PanelButton label={saving ? 'Saving…' : 'Save'} small primary onClick={save} disabled={saving} />
        </div>
      </div>
    </div>
  );
}

// A column-mapping warning banner — distinct from `error` (red, blocking):
// orange, non-blocking. Shown whenever a configured field's dbColumn wasn't
// found on the server (db_client.py drops that one column and keeps going,
// see _select_with_fallback) — every OTHER field still loaded/saved fine,
// this just names which one(s) to fix on Part Master Config.
function WarningBanner({ warnings, fields, onFix }) {
  if (!warnings || warnings.length === 0) return null;
  return (
    <div style={{
      background: '#FFF3E0', border: '1px solid #E6510055', borderRadius: 6,
      padding: '8px 12px', fontSize: 11.5, color: '#A84B00', marginBottom: 10, lineHeight: 1.6,
    }}>
      ⚠ {warnings.length} field{warnings.length === 1 ? '' : 's'} couldn't be read/saved — its configured
      database column wasn't found: {warnings.map(w => {
        const f = fields.find(x => x.id === w.field);
        return f ? `"${f.label}" (${w.column})` : w.column;
      }).join(', ')}.
      {onFix && <> <button onClick={onFix} style={{
        background: 'none', border: 'none', color: '#A84B00', textDecoration: 'underline',
        cursor: 'pointer', fontSize: 11.5, fontFamily: 'inherit', padding: 0,
      }}>Fix mapping →</button></>}
    </div>
  );
}

export default function PartMasterPage({ onNavigateToNextLoadEntry, onNavigateToConfig }) {
  const [fields, setFields] = useState(DEFAULT_PART_MASTER_FIELDS);
  const keyField = fields.find(f => f.isKey) || fields[0];
  const valueFields = fields.filter(f => f !== keyField);
  const [partNumbers, setPartNumbers] = useState([]);
  const [selected, setSelected] = useState('');
  const [searchText, setSearchText] = useState('');
  const [row, setRow] = useState(null); // currently loaded record, editable in place
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [warnings, setWarnings] = useState([]);
  const [showAdd, setShowAdd] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [toast, showToast] = useToast();

  // The field<->DB-column mapping (PartMasterConfigPage.jsx) — fetched once
  // on mount; every field label/column/type shown below follows this.
  useEffect(() => {
    fetch('/api/part-master-config')
      .then(readJsonOrThrow)
      .then(d => { if (Array.isArray(d.fields) && d.fields.length) setFields(d.fields); })
      .catch(() => {}); // fall back to DEFAULT_PART_MASTER_FIELDS, already the initial state
  }, []);

  const loadPartNumbers = () => fetch('/api/part-master/part-numbers')
    .then(readJsonOrThrow)
    .then(d => setPartNumbers(d.partNumbers || []))
    .catch(e => setError(friendlyMessage(e.message, fields)));

  useEffect(() => { loadPartNumbers(); }, [fields]);

  const loadDetail = partNumber => {
    if (!partNumber) { setRow(null); setWarnings([]); return Promise.resolve(); }
    setLoading(true);
    setError('');
    return fetch(`/api/part-master/${encodeURIComponent(partNumber)}`)
      .then(readJsonOrThrow)
      .then(d => { setRow(d.data); setWarnings(d.warnings || []); setSelected(partNumber); })
      .catch(e => { setRow(null); setWarnings([]); setError(friendlyMessage(e.message, fields)); })
      .finally(() => setLoading(false));
  };

  const onSelectDropdown = e => loadDetail(e.target.value);

  const onSearch = () => {
    const q = searchText.trim();
    if (!q) return;
    setLoading(true);
    setError('');
    fetch(`/api/part-master/search?q=${encodeURIComponent(q)}`)
      .then(readJsonOrThrow)
      .then(d => {
        const results = d.results || [];
        setWarnings(d.warnings || []);
        if (results.length === 0) {
          setRow(null); setSelected('');
          setError(`No part number matching "${q}" found.`);
        } else if (results.length === 1) {
          setPartNumbers(prev => (prev.includes(results[0].PartNumber) ? prev : [...prev, results[0].PartNumber].sort()));
          setRow(results[0]); setSelected(results[0].PartNumber);
        } else {
          // Several matches — narrow the dropdown to just these rather than
          // building a separate results list; pick one from it to load it.
          setPartNumbers(results.map(r => r.PartNumber));
          setRow(null); setSelected('');
          setError(`${results.length} part numbers match "${q}" — pick one from the dropdown above.`);
        }
      })
      .catch(e => setError(friendlyMessage(e.message, fields)))
      .finally(() => setLoading(false));
  };

  const onRefresh = () => {
    loadPartNumbers();
    if (selected) loadDetail(selected);
  };

  const onUpdate = () => {
    if (!selected || !row) return;
    if (!window.confirm(`Are you sure you want to update part "${selected}"?`)) return;
    fetch(`/api/part-master/${encodeURIComponent(selected)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(toPayload(fields, row, selected)),
    })
      .then(readJsonOrThrow)
      .then(d => {
        const w = d.warnings || [];
        showToast(w.length ? `Part updated — ${w.length} field(s) couldn't be saved (bad mapping).` : 'Part updated successfully.', w.length ? 'error' : 'success');
        loadDetail(selected);
      })
      .catch(e => showToast(friendlyMessage(e.message, fields), 'error'));
  };

  const onDelete = () => {
    if (!selected) return;
    if (!window.confirm(`Are you sure you want to delete part "${selected}"? This cannot be undone.`)) return;
    fetch(`/api/part-master/${encodeURIComponent(selected)}`, { method: 'DELETE' })
      .then(readJsonOrThrow)
      .then(() => {
        showToast('Part deleted successfully.', 'success');
        setRow(null); setSelected(''); setWarnings([]);
        loadPartNumbers();
      })
      .catch(e => showToast(friendlyMessage(e.message, fields), 'error'));
  };

  const setField = (key, value) => setRow(prev => (prev ? { ...prev, [key]: value } : prev));

  return (
    <div style={{
      width: '100%', height: '100%', overflow: 'hidden', background: T.pageBg,
      display: 'flex', flexDirection: 'column', fontFamily: FONT,
    }}>
      <div style={{
        background: T.cardHdr, borderBottom: `3px solid ${T.accent}`,
        padding: '10px 28px', flexShrink: 0, position: 'relative',
        display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 14,
        boxShadow: '0 2px 12px rgba(0,0,0,0.08)',
      }}>
        <div style={{ fontSize: 16, fontWeight: 700, color: T.textWh }}>Part Master</div>
        {onNavigateToConfig && (
          <button onClick={onNavigateToConfig} title="Add/remove fields or remap their database columns" style={{
            position: 'absolute', right: 20, top: 10, background: 'transparent', border: `1.5px solid ${T.border}`,
            borderRadius: 6, padding: '5px 10px', fontSize: 10.5, fontWeight: 700, color: T.textLt,
            cursor: 'pointer', fontFamily: 'inherit',
          }}>⚙ Field Mapping</button>
        )}
      </div>

      <div style={{ flex: 1, overflowY: 'auto', padding: 20, display: 'flex', alignItems: 'flex-start', justifyContent: 'center' }}>
        <div style={{
          background: T.panelBg, border: `1px solid ${T.border}`, borderRadius: 10,
          padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: 4,
          width: '100%', maxWidth: 740,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
            <LabelChip required>Select Part Number</LabelChip>
            <select value={selected} onChange={onSelectDropdown} style={{
              flex: 1, padding: '7px 10px', borderRadius: 6, background: T.cardBg,
              color: T.textLt, fontSize: 12, border: `1.5px solid ${T.border}`, fontFamily: 'inherit',
            }}>
              <option value="">{loading ? 'Loading…' : '— select —'}</option>
              {partNumbers.map(pn => <option key={pn} value={pn}>{pn}</option>)}
            </select>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
            <LabelChip>Search</LabelChip>
            <input value={searchText} onChange={e => setSearchText(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && onSearch()}
              placeholder="part number contains…" style={{
                flex: 1, padding: '7px 10px', borderRadius: 6, background: '#FFFFFF',
                color: T.textWh, fontSize: 12, border: `1.5px solid ${T.border}`, fontFamily: 'inherit',
              }} />
            <PanelButton label="Search" small onClick={onSearch} />
            <PanelButton label="Refresh" small onClick={onRefresh} />
          </div>

          {error && <div style={{ fontSize: 11.5, color: T.danger, marginBottom: 10 }}>{error}</div>}
          <WarningBanner warnings={warnings} fields={fields} onFix={onNavigateToConfig} />

          <div>
            <FieldRow label={keyField.label}><DisplayField value={row?.PartNumber} /></FieldRow>
            {valueFields.map(f => (
              <FieldRow key={f.id} label={f.label}>
                {row
                  ? <EditableField value={row[f.id]} onChange={v => setField(f.id, v)} type={f.type} unit={f.unit} />
                  : <DisplayField value="" />}
              </FieldRow>
            ))}
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 16 }}>
            <div style={{ display: 'flex', gap: 12, padding: '8px 14px', border: `1.5px solid ${T.border}`, borderRadius: 8 }}>
              <PanelButton label="Add New" small onClick={() => setShowAdd(true)} />
              <PanelButton label="Import Excel" small onClick={() => setShowImport(true)} />
              <PanelButton
                label="Sample Format" small
                onClick={() => downloadSampleExcelTemplate(
                  'part-master-sample.xlsx',
                  [keyField.label, ...valueFields.map(f => f.label)],
                  [[`${keyField.label}-001`, ...valueFields.map(() => '')]],
                )}
              />
              <PanelButton label="Update" small onClick={onUpdate} disabled={!row} />
              <PanelButton label="Delete" small onClick={onDelete} disabled={!row} />
            </div>
            <PanelButton label="Next Load" primary onClick={onNavigateToNextLoadEntry} />
          </div>
        </div>
      </div>

      {showAdd && (
        <AddNewModal
          fields={fields}
          onClose={() => setShowAdd(false)}
          onSaved={(partNumber, addWarnings) => {
            setShowAdd(false);
            showToast(addWarnings?.length ? `Record added — ${addWarnings.length} field(s) couldn't be saved (bad mapping).` : 'Record added successfully.', addWarnings?.length ? 'error' : 'success');
            loadPartNumbers();
            loadDetail(partNumber);
          }}
        />
      )}
      {showImport && (
        <PartMasterImportModal
          fields={fields}
          onClose={() => setShowImport(false)}
          onDone={insertedCount => {
            showToast(`${insertedCount} record${insertedCount === 1 ? '' : 's'} inserted successfully in database.`, 'success');
            loadPartNumbers();
          }}
        />
      )}
      <Toast toast={toast} />
    </div>
  );
}
