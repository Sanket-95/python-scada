// Part Master's bulk Excel import — on request, adding records one at a
// time via PartMasterPage.jsx's "Add New" popup is too slow for a whole
// list of parts. Column mapping is MANUAL here (pick which Excel column
// goes to which PartMaster field from a dropdown), unlike
// StationParamsImportModal.jsx's auto-detected-header-name approach — on
// request, since PartMaster's own field set may grow later (see FIELDS in
// config/partMaster.js) and a fixed header-name list would need updating
// every time that happens, where a manual mapping UI driven by that same
// FIELDS list just works as soon as a new field is added there.
//
// toPayload/friendlyMessage come from config/partMaster.js, NOT from
// PartMasterPage.jsx directly, even though that's also where they're used —
// PartMasterPage.jsx imports THIS file (to render the modal), so importing
// back from it would be a circular import. That actually broke once
// already: MAPPABLE below used to build off a FIELDS constant at
// module-eval time, and the circularity meant FIELDS hadn't finished
// initializing yet when this module first ran — "Uncaught ReferenceError:
// Cannot access 'FIELDS' before initialization." The field set is no longer
// a module-level constant at all now — it's passed in as the `fields` prop
// (PartMasterPage.jsx fetches it from /api/part-master-config, the mapping
// PartMasterConfigPage.jsx edits), which sidesteps that whole class of bug;
// still import only toPayload/friendlyMessage from config/partMaster.js
// here, never from PartMasterPage.jsx, to keep it that way.
//
// Each mapped data row is inserted independently via POST /api/part-master/
// bulk (db_client.py's insert_part_master_bulk) — one bad row (a required
// field left unmapped/blank, a PartNumber already in the table, ...)
// doesn't abort the rest of the file. The result step shows exactly which
// rows failed and why (friendly messages only, same as everywhere else on
// this page — never raw SQL), then the page's own toast reports the final
// inserted count once this modal closes.

import { useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { toPayload, friendlyMessage } from '../config/partMaster';

const T = {
  pageBg: '#F0F2F6', panelBg: '#FFFFFF', cardBg: '#F4F5FA', cardHdr: '#E8EBF4',
  border: '#C4C8D4', accent: '#1565C0', ok: '#2E7D32', warn: '#E65100', danger: '#C62828',
  textWh: '#1A2035', textLt: '#3A4F6A', textDim: '#8090A8',
};
const FONT = "'Segoe UI', system-ui, monospace";

// Builds the mapping UI's field list from whatever's currently configured
// on Part Master Config — the key field (Part Number) always first and
// always required, every other field exactly as configured (none required;
// PartMaster's real NOT NULL constraints are the actual authority on that,
// surfaced as a friendly per-row error after the fact rather than guessed
// at here).
function mappableFields(fields) {
  const keyField = fields.find(f => f.isKey) || fields[0];
  return [
    { id: keyField.id, label: keyField.label, required: true },
    ...fields.filter(f => f !== keyField).map(f => ({ id: f.id, label: f.label })),
  ];
}

function buildRows(mappable, dataRows, mapping) {
  return dataRows
    .map(r => {
      const row = {};
      mappable.forEach(f => {
        const col = mapping[f.id];
        row[f.id] = col == null || col === '' ? '' : r[col];
      });
      return row;
    })
    .filter(row => String(row.PartNumber ?? '').trim() !== ''); // no Part Number at all — not a row
}

export default function PartMasterImportModal({ fields, onClose, onDone }) {
  const MAPPABLE = mappableFields(fields);
  const [step, setStep] = useState('upload'); // 'upload' | 'mapping' | 'result'
  const [fileName, setFileName] = useState('');
  const [headers, setHeaders] = useState([]);
  const [dataRows, setDataRows] = useState([]); // array of {header: value} objects
  const [mapping, setMapping] = useState({}); // {fieldId: header}
  const [error, setError] = useState('');
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState(null); // {inserted, failed}
  const fileInputRef = useRef(null);

  const handleFile = async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setError('');
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const grid = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: '' });
      if (grid.length < 2) {
        setError('That sheet has no data rows (just a header, or nothing at all).');
        return;
      }
      const [headerRow, ...rows] = grid;
      const cleanHeaders = headerRow.map(h => String(h ?? '').trim()).filter(Boolean);
      const objRows = rows
        .filter(r => r.some(c => String(c ?? '').trim() !== ''))
        .map(r => Object.fromEntries(cleanHeaders.map((h, i) => [h, r[i]])));

      setHeaders(cleanHeaders);
      setDataRows(objRows);
      // Best-effort default mapping: a header whose text matches a field's
      // own label or id (case/space-insensitive) is pre-selected — still
      // fully editable below, this just saves re-picking the obvious ones.
      const norm = s => String(s).trim().toLowerCase().replace(/\s+/g, '');
      const guessed = {};
      MAPPABLE.forEach(f => {
        const hit = cleanHeaders.find(h => norm(h) === norm(f.label) || norm(h) === norm(f.id));
        if (hit) guessed[f.id] = hit;
      });
      setMapping(guessed);
      setStep('mapping');
    } catch (err) {
      setError(`Could not read that file: ${err.message}`);
    }
  };

  const runImport = () => {
    const rows = buildRows(MAPPABLE, dataRows, mapping).map(r => toPayload(fields, r, String(r.PartNumber).trim()));
    if (rows.length === 0) {
      setError('No rows have a Part Number mapped — nothing to import.');
      return;
    }
    setImporting(true);
    setError('');
    fetch('/api/part-master/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rows }),
    })
      .then(async res => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.detail || res.statusText);
        return body;
      })
      .then(d => { setResult(d); setStep('result'); })
      .catch(e => setError(e.message))
      .finally(() => setImporting(false));
  };

  const finish = () => {
    onDone(result?.inserted ?? 0);
    onClose();
  };

  const mappedRowCount = step === 'mapping' ? buildRows(MAPPABLE, dataRows, mapping).length : 0;

  return (
    <div style={{
      position: 'fixed', inset: 0, background: 'rgba(10,20,34,0.55)', zIndex: 200,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
    }}>
      <div style={{
        background: T.panelBg, borderRadius: 10, width: 640, maxWidth: '92vw',
        maxHeight: '88vh', overflow: 'hidden', display: 'flex', flexDirection: 'column',
        fontFamily: FONT, boxShadow: '0 12px 40px rgba(0,0,0,0.35)',
      }}>
        <div style={{
          background: T.cardHdr, borderBottom: `3px solid ${T.accent}`,
          padding: '14px 24px', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        }}>
          <div>
            <div style={{ fontSize: 11, color: T.accent, letterSpacing: 2, fontWeight: 700 }}>IMPORT PART MASTER</div>
            <div style={{ fontSize: 16, fontWeight: 700, color: T.textWh, marginTop: 2 }}>Upload Excel — map columns manually</div>
          </div>
          <button onClick={onClose} style={{
            background: 'transparent', border: 'none', fontSize: 18, color: T.textDim, cursor: 'pointer',
          }}>✕</button>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: 14 }}>

          {step === 'upload' && (
            <>
              <div style={{ fontSize: 12.5, color: T.textLt, lineHeight: 1.6 }}>
                Upload an .xlsx/.xls/.csv file with one row per part. The next step lets you pick, for
                each Part Master field, which column in your file it comes from — nothing is guessed
                from fixed header names, so this works no matter how your sheet is laid out.
              </div>
              {error && (
                <div style={{ background: '#FDECEA', border: `1px solid ${T.danger}55`, borderRadius: 6, padding: '8px 12px', fontSize: 12, color: T.danger, lineHeight: 1.6 }}>
                  {error}
                </div>
              )}
              <button onClick={() => fileInputRef.current?.click()} style={{
                padding: '14px', fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
                background: T.cardBg, border: `2px dashed ${T.border}`, color: T.accent, borderRadius: 8,
              }}>📤 Choose Excel file…</button>
              <input ref={fileInputRef} type="file" accept=".xlsx,.xls,.csv" onChange={handleFile} style={{ display: 'none' }} />
            </>
          )}

          {step === 'mapping' && (
            <>
              <div style={{ fontSize: 12, color: T.textDim }}>
                <strong style={{ color: T.ok }}>{fileName}</strong> — {dataRows.length} data row(s) found.
              </div>
              <div style={{ fontSize: 12, color: T.textLt, lineHeight: 1.6 }}>
                Pick the column for each field. Only <strong style={{ color: T.textWh }}>{MAPPABLE[0].label}</strong> must
                be mapped — leave any other field as "— not mapped —" to skip it (PartMaster's own required
                columns, if any, are enforced by the database itself; a row missing one of those will fail
                with a clear reason in the result below, not a raw database error).
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {MAPPABLE.map(f => (
                  <div key={f.id} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <div style={{
                      width: 170, flexShrink: 0, padding: '7px 10px', borderRadius: 6,
                      background: f.required ? '#E3F2FD' : T.cardHdr,
                      color: f.required ? T.accent : T.textLt,
                      fontWeight: 700, fontSize: 11.5, textAlign: 'center',
                      border: `1.5px solid ${f.required ? T.accent : T.border}`,
                    }}>{f.label}{f.required && ' *'}</div>
                    <select
                      value={mapping[f.id] || ''}
                      onChange={e => setMapping(prev => ({ ...prev, [f.id]: e.target.value || undefined }))}
                      style={{
                        flex: 1, padding: '7px 10px', borderRadius: 6, background: '#FFFFFF',
                        color: T.textWh, fontSize: 12, border: `1.5px solid ${T.border}`, fontFamily: 'inherit',
                      }}
                    >
                      <option value="">— not mapped —</option>
                      {headers.map(h => <option key={h} value={h}>{h}</option>)}
                    </select>
                  </div>
                ))}
              </div>

              {error && (
                <div style={{ background: '#FDECEA', border: `1px solid ${T.danger}55`, borderRadius: 6, padding: '8px 12px', fontSize: 12, color: T.danger, lineHeight: 1.6 }}>
                  {error}
                </div>
              )}

              <div style={{ fontSize: 12.5, color: T.textLt }}>
                Ready to import <strong style={{ color: T.accent }}>{mappedRowCount}</strong> row(s)
                with a Part Number mapped (out of {dataRows.length} total).
              </div>

              <div style={{ display: 'flex', gap: 10, marginTop: 4 }}>
                <button onClick={() => setStep('upload')} style={{
                  padding: '9px 18px', fontSize: 12.5, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
                  background: T.cardBg, border: `1.5px solid ${T.border}`, color: T.textLt, borderRadius: 6,
                }}>← Choose different file</button>
                <button
                  onClick={runImport}
                  disabled={!mapping.PartNumber || mappedRowCount === 0 || importing}
                  style={{
                    padding: '9px 24px', fontSize: 12.5, fontWeight: 700,
                    cursor: (!mapping.PartNumber || mappedRowCount === 0 || importing) ? 'default' : 'pointer',
                    fontFamily: 'inherit', borderRadius: 6, border: 'none', color: '#FFFFFF',
                    background: (!mapping.PartNumber || mappedRowCount === 0 || importing) ? T.textDim : T.accent,
                  }}
                >{importing ? 'Importing…' : `Import ${mappedRowCount} Row(s)`}</button>
              </div>
            </>
          )}

          {step === 'result' && result && (
            <>
              <div style={{
                background: result.failed.length === 0 ? '#E8F5E9' : '#FFF3E0',
                border: `1px solid ${(result.failed.length === 0 ? T.ok : T.warn)}55`,
                borderRadius: 6, padding: '12px 16px', fontSize: 13, color: T.textWh,
              }}>
                <strong style={{ color: result.failed.length === 0 ? T.ok : T.warn }}>{result.inserted}</strong> record(s)
                inserted successfully.
                {result.failed.length > 0 && <> <strong style={{ color: T.warn }}>{result.failed.length}</strong> row(s) failed.</>}
              </div>

              {result.failed.length > 0 && (
                <div style={{ fontSize: 12, color: T.textLt, lineHeight: 1.7, maxHeight: 220, overflowY: 'auto' }}>
                  {result.failed.map(f => (
                    <div key={f.row} style={{ borderBottom: `1px solid ${T.border}55`, padding: '4px 0' }}>
                      Row {f.row + 1} ({f.partNumber || '—'}): <span style={{ color: T.danger }}>{friendlyMessage(f.error, fields)}</span>
                    </div>
                  ))}
                </div>
              )}

              {result.warnings?.length > 0 && (
                <div style={{ fontSize: 11.5, color: '#A84B00', background: '#FFF3E0', border: '1px solid #E6510055', borderRadius: 6, padding: '8px 12px', lineHeight: 1.6 }}>
                  ⚠ Some inserted rows are missing a field whose configured database column wasn't found: {result.warnings.map(w => {
                    const f = fields.find(x => x.id === w.field);
                    return f ? `"${f.label}" (${w.column})` : w.column;
                  }).join(', ')}. Fix this on the Part Master Config page.
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 4 }}>
                <button onClick={finish} style={{
                  padding: '9px 24px', fontSize: 12.5, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
                  borderRadius: 6, border: 'none', color: '#FFFFFF', background: T.accent,
                }}>Done</button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
