import { useRef, useState } from 'react';
import { defaultPlcConfig, savePlcConfig, savePlcConfigToServer } from '../config/plcConfig';
import { defaultDbConfig, saveDbConfig, saveDbConfigToServer } from '../config/dbConfig';
import { loadHeaderConfig, saveHeaderConfig, saveHeaderConfigToFile } from '../config/headerConfig';
import { parseMasterConfigFile, importMasterConfigBundle } from '../config/masterConfig';

// The very first thing the dev app shows on every open (not persisted
// anywhere, so it reappears on every fresh load/refresh — see
// WagonScada3D.jsx's `started` state). Dev-only: a generated exe skips
// straight past this to today's behavior (same `isFrozen` gate App Builder
// itself uses), since switching between plant projects is a local/dev
// workflow, not something an end client needs.
//
// Deliberately thin: "New Project" only collects the few fields that
// can't be configured any other way before the normal app exists (name,
// PLC connection, DB connection) — tanks/wagons/stations/etc are configured
// afterward the normal way, via the sidebar, exactly as today. "Import"
// reuses the exact same Master Config logic as App Builder's own Export/
// Import panel (config/masterConfig.js) — one implementation, not two.
//
// Both "New Project" and "Import" write config, then reload the page so
// WagonScada3D's own (mount-only) config-loading effect actually picks up
// what was just written — a plain `onContinue()` would leave the OLD
// config sitting in that component's state. The matching one-shot
// sessionStorage flag (WagonScada3D.jsx's SKIP_START_ONCE_KEY) is what
// stops that reload from just landing back on this same screen.

const T = {
  pageBg: '#F0F2F6', panelBg: '#FFFFFF', cardBg: '#F4F5FA', cardHdr: '#E8EBF4',
  border: '#C4C8D4', accent: '#1565C0', ok: '#2E7D32', warn: '#E65100', danger: '#C62828',
  textWh: '#1A2035', textLt: '#3A4F6A', textDim: '#8090A8',
};
const FONT = "'Segoe UI', system-ui, monospace";

// Must match WagonScada3D.jsx's own SKIP_START_ONCE_KEY exactly.
const SKIP_START_ONCE_KEY = 'scada_skip_start_once';
function reloadSkippingStartScreen() {
  try { sessionStorage.setItem(SKIP_START_ONCE_KEY, '1'); } catch {}
  window.location.reload();
}

const BRANDS = [
  { id: 'siemens', label: 'SIEMENS', defaultPort: 102 },
  { id: 'omron', label: 'OMRON', defaultPort: null },
  { id: 'mitsubishi', label: 'MITSUBISHI', defaultPort: 5002 },
];

function Card({ title, desc, onClick, primary }) {
  return (
    <button onClick={onClick} style={{
      flex: '1 1 200px', minWidth: 200, maxWidth: 230, textAlign: 'left', cursor: 'pointer',
      background: primary ? T.accent : T.panelBg, color: primary ? '#FFFFFF' : T.textWh,
      border: `1.5px solid ${primary ? T.accent : T.border}`, borderRadius: 10,
      padding: 18, fontFamily: 'inherit', display: 'flex', flexDirection: 'column', gap: 8,
      boxShadow: primary ? `0 0 16px ${T.accent}55` : 'none',
    }}>
      <div style={{ fontSize: 14, fontWeight: 700 }}>{title}</div>
      <div style={{ fontSize: 11.5, lineHeight: 1.4, color: primary ? 'rgba(255,255,255,0.88)' : T.textDim }}>
        {desc}
      </div>
    </button>
  );
}

function Field({ label, children }) {
  return (
    <div>
      <div style={{ fontSize: 10.5, color: T.textDim, marginBottom: 5, letterSpacing: 0.5 }}>{label}</div>
      {children}
    </div>
  );
}

function textInputStyle() {
  return {
    width: '100%', boxSizing: 'border-box', background: '#FFFFFF', color: T.textWh,
    border: `1.5px solid ${T.border}`, borderRadius: 6,
    padding: '8px 10px', fontSize: 13, fontFamily: 'inherit', outline: 'none',
  };
}

function ghostBtn() {
  return {
    padding: '8px 16px', fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
    background: T.cardBg, border: `1.5px solid ${T.border}`, color: T.textLt, borderRadius: 6,
  };
}

function primaryBtn() {
  return {
    padding: '8px 18px', fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
    background: T.accent, border: 'none', color: '#FFFFFF', borderRadius: 6,
  };
}

export default function ProjectStartPage({ onContinue, onEditScreens }) {
  const [mode, setMode] = useState('choice'); // 'choice' | 'new'
  const [msg, setMsg] = useState(null); // null | { ok, text }
  const importInputRef = useRef(null);

  const [proj, setProj] = useState({
    name: '', brand: 'siemens', ip: '', port: 102,
    dbServer: '', dbPort: '', dbDatabase: '', dbUsername: '', dbPassword: '',
  });
  const update = patch => setProj(p => ({ ...p, ...patch }));
  const selectBrand = brand => {
    const meta = BRANDS.find(b => b.id === brand);
    update({ brand, port: meta.defaultPort ?? proj.port });
  };
  const brandMeta = BRANDS.find(b => b.id === proj.brand);

  const handleImportFile = async file => {
    setMsg(null);
    let bundle;
    try {
      bundle = await parseMasterConfigFile(file);
    } catch (err) {
      setMsg({ ok: false, text: err.message });
      return;
    }
    if (!window.confirm(
      'This replaces the CURRENT project\'s saved configuration (lines/tanks/wagons, tags, PLC/DB connection, branding, page selection) with the imported file. Continue?'
    )) return;
    try {
      await importMasterConfigBundle(bundle);
      setMsg({ ok: true, text: 'Imported — reloading…' });
      setTimeout(reloadSkippingStartScreen, 700);
    } catch (err) {
      setMsg({ ok: false, text: err.message || 'Import failed — is the backend running?' });
    }
  };

  const saveNewProject = () => {
    const plcCfg = { ...defaultPlcConfig(), brand: proj.brand, ip: proj.ip, port: proj.port };
    savePlcConfig(plcCfg);
    savePlcConfigToServer(plcCfg);

    const dbCfg = {
      ...defaultDbConfig(),
      server: proj.dbServer, port: proj.dbPort, database: proj.dbDatabase,
      username: proj.dbUsername, password: proj.dbPassword,
    };
    saveDbConfig(dbCfg);
    saveDbConfigToServer(dbCfg);

    const headerCfg = loadHeaderConfig();
    const nextHeaderCfg = { ...headerCfg, center: { ...headerCfg.center, name: proj.name } };
    saveHeaderConfig(nextHeaderCfg);
    saveHeaderConfigToFile(nextHeaderCfg);

    setMsg({ ok: true, text: 'Saved — reloading…' });
    setTimeout(reloadSkippingStartScreen, 700);
  };

  return (
    <div style={{
      width: '100vw', height: '100vh', background: T.pageBg, fontFamily: FONT,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      overflowY: 'auto', padding: 24, boxSizing: 'border-box',
    }}>
      <div style={{ width: '100%', maxWidth: mode === 'choice' ? 920 : 540 }}>
        <div style={{ textAlign: 'center', marginBottom: 22 }}>
          <div style={{ fontSize: 11, color: T.accent, letterSpacing: 3, fontWeight: 600 }}>PROTOVEC SCADA</div>
          <div style={{ fontSize: 19, fontWeight: 700, color: T.textWh, marginTop: 4 }}>
            {mode === 'choice' ? 'What would you like to do?' : 'New Project — Quick Setup'}
          </div>
        </div>

        {msg && (
          <div style={{
            textAlign: 'center', fontSize: 12, fontWeight: 700, marginBottom: 16,
            color: msg.ok ? T.ok : T.danger,
          }}>
            {msg.ok ? '✔' : '✖'} {msg.text}
          </div>
        )}

        {mode === 'choice' ? (
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', justifyContent: 'center' }}>
            <Card
              primary title="▶ Continue with Current Project"
              desc="Open this project exactly as it was left — tanks, wagons, PLC/DB connection, everything."
              onClick={onContinue}
            />
            <Card
              title="🆕 New Project"
              desc="Start a different plant project — quick setup for its name, PLC and database connection. Tanks/wagons/stations are configured afterward, the normal way."
              onClick={() => setMode('new')}
            />
            <Card
              title="📂 Import Existing Project"
              desc="Restore a previously exported project backup (Master Config file) — brings back everything, right where you left off."
              onClick={() => importInputRef.current?.click()}
            />
            <Card
              title="⚙ Edit / Add Screens"
              desc="Jump straight to App Builder to turn pages on or off for this project."
              onClick={onEditScreens}
            />
            <input
              ref={importInputRef} type="file" accept="application/json,.json" style={{ display: 'none' }}
              onChange={e => {
                const file = e.target.files?.[0];
                e.target.value = ''; // so picking the same file again still fires onChange
                if (file) handleImportFile(file);
              }}
            />
          </div>
        ) : (
          <div style={{
            background: T.panelBg, border: `1px solid ${T.border}`, borderRadius: 10,
            padding: 24, display: 'flex', flexDirection: 'column', gap: 16,
          }}>
            <Field label="PROJECT / CLIENT NAME">
              <input value={proj.name} onChange={e => update({ name: e.target.value })}
                placeholder="e.g. Acme Corp" style={textInputStyle()} />
            </Field>

            <div style={{ fontSize: 10.5, color: T.accent, letterSpacing: 1, fontWeight: 700, marginTop: 4 }}>
              PLC CONNECTION
            </div>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <div style={{ flex: '1 1 160px' }}>
                <Field label="BRAND">
                  <select value={proj.brand} onChange={e => selectBrand(e.target.value)} style={textInputStyle()}>
                    {BRANDS.map(b => <option key={b.id} value={b.id}>{b.label}</option>)}
                  </select>
                </Field>
              </div>
              <div style={{ flex: '2 1 200px' }}>
                <Field label="IP ADDRESS">
                  <input value={proj.ip} onChange={e => update({ ip: e.target.value })}
                    placeholder="e.g. 192.168.3.13" style={textInputStyle()} />
                </Field>
              </div>
              {brandMeta.defaultPort !== null && (
                <div style={{ flex: '1 1 100px' }}>
                  <Field label="PORT">
                    <input type="number" value={proj.port} onChange={e => update({ port: e.target.value })}
                      placeholder={String(brandMeta.defaultPort)} style={textInputStyle()} />
                  </Field>
                </div>
              )}
            </div>

            <div style={{ fontSize: 10.5, color: T.accent, letterSpacing: 1, fontWeight: 700, marginTop: 4 }}>
              DATABASE CONNECTION
            </div>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <div style={{ flex: '2 1 180px' }}>
                <Field label="SERVER">
                  <input value={proj.dbServer} onChange={e => update({ dbServer: e.target.value })}
                    placeholder="e.g. .\SQLEXPRESS" style={textInputStyle()} />
                </Field>
              </div>
              <div style={{ flex: '1 1 90px' }}>
                <Field label="PORT (optional)">
                  <input value={proj.dbPort} onChange={e => update({ dbPort: e.target.value })}
                    placeholder="auto" style={textInputStyle()} />
                </Field>
              </div>
              <div style={{ flex: '1 1 150px' }}>
                <Field label="DATABASE">
                  <input value={proj.dbDatabase} onChange={e => update({ dbDatabase: e.target.value })}
                    style={textInputStyle()} />
                </Field>
              </div>
              <div style={{ flex: '1 1 140px' }}>
                <Field label="USERNAME">
                  <input value={proj.dbUsername} onChange={e => update({ dbUsername: e.target.value })}
                    style={textInputStyle()} />
                </Field>
              </div>
              <div style={{ flex: '1 1 140px' }}>
                <Field label="PASSWORD">
                  <input type="password" value={proj.dbPassword} onChange={e => update({ dbPassword: e.target.value })}
                    style={textInputStyle()} />
                </Field>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 6 }}>
              <button onClick={() => setMode('choice')} style={ghostBtn()}>← Back</button>
              <button onClick={saveNewProject} style={primaryBtn()}>Save &amp; Continue →</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
