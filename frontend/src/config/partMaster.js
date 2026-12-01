// Shared Part Master logic — DEFAULT_PART_MASTER_FIELDS, toPayload,
// friendlyMessage — used by PartMasterPage.jsx (main form + Add New popup),
// PartMasterImportModal.jsx (bulk Excel import's column-mapping UI), and
// PartMasterConfigPage.jsx (the field<->DB-column mapping form).
//
// This lives in its own module specifically so PartMasterPage.jsx and
// PartMasterImportModal.jsx can import from here WITHOUT importing each
// other. They used to (this file's exports lived in PartMasterPage.jsx,
// imported by PartMasterImportModal.jsx, which PartMasterPage.jsx also
// imports to render the modal) — a circular import.
// PartMasterImportModal.jsx uses field data at module-eval time, so the
// circularity hit it before PartMasterPage.jsx's own module body had
// finished running and initialized it: "Uncaught ReferenceError: Cannot
// access 'FIELDS' before initialization." Keep any future shared Part
// Master logic here, not inside either component file, to avoid
// reintroducing that cycle.
//
// The field SET itself is no longer fixed here — on request, a client's
// real [dbo].[PartMaster] table may use different column names, and new
// fields may need to be added later. PartMasterConfigPage.jsx is the one
// place that edits the live mapping (GET/POST /api/part-master-config,
// saved into userCfg.partMasterFields); PartMasterPage.jsx fetches it once
// on mount and threads it down as a plain `fields` prop everywhere below.
// Each field is {id, label, dbColumn, type: 'text'|'number', unit, isKey}.
// ONLY DEFAULT_PART_MASTER_FIELDS stays a module-level constant here, as the
// value shown before that fetch resolves and as the Config page's own
// "Reset to Default" button — it must stay in sync with db_client.py's
// own DEFAULT_PART_MASTER_FIELDS (same convention as every other
// frontend/backend naming pair in this app, e.g. station_param_tag_name).
export const DEFAULT_PART_MASTER_FIELDS = [
  { id: 'PartNumber', label: 'Part Number', dbColumn: 'PartNumber', type: 'text', isKey: true },
  { id: 'PartName', label: 'Part Name', dbColumn: 'PartName', type: 'text' },
  { id: 'CustomerName', label: 'Client Name', dbColumn: 'CustomerName', type: 'text' },
  { id: 'PartDescription', label: 'Description', dbColumn: 'PartDescription', type: 'text' },
  { id: 'SurfaceAreaPerPart', label: 'Area Per Part', dbColumn: 'SurfaceAreaPerPart', type: 'number', unit: 'sq ft' },
  { id: 'WeightPerPart', label: 'Weight Per Part', dbColumn: 'WeightPerPart', type: 'number', unit: 'kg' },
  { id: 'AnodicCleaningCD', label: 'Anodic Cleaning CD', dbColumn: 'AnodicCleaningCD', type: 'number' },
  { id: 'AlkalineZincCD', label: 'Alkaline ZnNi CD', dbColumn: 'AlkalineZincCD', type: 'number' },
];

// Builds the POST/PUT body: PartNumber as given (the key field's own
// value), every OTHER configured field (by its id, not its dbColumn — the
// backend maps id -> dbColumn itself) coerced to Number when its type is
// 'number' (or null when blank — the backend's optional columns store NULL
// for an empty field, never the string '').
export function toPayload(fields, row, partNumber) {
  const payload = { PartNumber: partNumber };
  fields.filter(f => !f.isKey).forEach(f => {
    const v = row[f.id];
    payload[f.id] = f.type === 'number'
      ? (v === '' || v === null || v === undefined ? null : Number(v))
      : (v ?? '');
  });
  return payload;
}

// Required-ness for every field besides Part Number lives as a NOT NULL
// constraint in the real table, not a client-side check — a blank one must
// never surface as raw SQL Server error text. The backend
// (main.py's _part_master_error_detail) turns a NOT NULL violation into
// "required:<dbColumn>", and a field mapped to a column that doesn't exist
// at all into "mapping:<dbColumn>" — both name the actual DATABASE column
// (what SQL Server's own error names), so this looks that column up against
// the CURRENT field list to show the field's own friendly label instead of
// its raw column name wherever it can.
export function friendlyMessage(message, fields = []) {
  if (!message) return message;
  if (message.startsWith('required:')) {
    const col = message.slice('required:'.length);
    const f = fields.find(x => x.dbColumn === col);
    return `${f ? f.label : col} is required.`;
  }
  if (message.startsWith('mapping:')) {
    const col = message.slice('mapping:'.length);
    const f = fields.find(x => x.dbColumn === col);
    return f
      ? `Database column "${col}" (mapped to "${f.label}") was not found — fix this on the Part Master Config page.`
      : `Database column "${col}" was not found — check the mapping on the Part Master Config page.`;
  }
  return message;
}
