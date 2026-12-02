// Master Config export/import — shared by AppBuilderPage.jsx (the
// "PROJECT CONFIG BACKUP" panel) and ProjectStartPage.jsx (the new
// "Import Existing Project" launcher card), so there is exactly one
// implementation of this logic instead of two that could drift apart.
// See backend-fastapi/main.py's GET/POST /api/master-config/export|import —
// this is a thin client for that exact contract, nothing more.
//
// Each function throws on failure with a short, caller-displayable message;
// callers own their own UI (confirm dialogs, status messages), not this file.

export async function downloadMasterConfig(clientName) {
  const res = await fetch('/api/master-config/export');
  if (!res.ok) throw new Error('Export failed — is the backend running?');
  const bundle = await res.json();
  const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const stamp = new Date().toISOString().slice(0, 10);
  const safeName = (clientName || 'project').trim().replace(/[^a-z0-9_-]+/gi, '_') || 'project';
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName}-master-config-${stamp}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export async function parseMasterConfigFile(file) {
  let bundle;
  try {
    bundle = JSON.parse(await file.text());
  } catch {
    throw new Error('That file is not valid JSON.');
  }
  if (!bundle || typeof bundle.files !== 'object') {
    throw new Error('That file is not a master config export (missing "files").');
  }
  return bundle;
}

export async function importMasterConfigBundle(bundle) {
  const res = await fetch('/api/master-config/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(bundle),
  });
  if (!res.ok) throw new Error('Import failed — is the backend running?');
}
