import { useEffect, useRef, useState } from 'react';
import { defaultPlcConfig, savePlcConfig, savePlcConfigToServer } from '../config/plcConfig';
import { defaultDbConfig, saveDbConfig, saveDbConfigToServer } from '../config/dbConfig';
import { loadHeaderConfig, saveHeaderConfig, saveHeaderConfigToFile } from '../config/headerConfig';
import { parseMasterConfigFile, importMasterConfigBundle } from '../config/masterConfig';

// Served straight from frontend/public/ — Vite copies public/ files to the
// built output as-is (never bundled/inlined into the JS), so this stays a
// real, separate, editable image file both in the project and in a built
// exe, at this same root-relative path either way — on request ("keep
// image on folder itself"), after the first version (imported from
// src/assets/, which Vite inlined as a data-URI since it was small) left no
// visible file to point at.
const startBg = '/start-screen-bg.svg';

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
//
// Visuals redesigned against notes/Protovec SCADA Theme Showcase.png's
// light theme variant (on request — "modify whole app UI ... professional
// production level"), scoped to just this screen + a header/footer shell,
// not a rewrite of every page: every handler above is untouched, this pass
// only changed JSX/styling. The background is a hand-built local SVG
// (src/assets/start-screen-bg.svg, imported like every other image asset
// in this app, e.g. barral.png) rather than a downloaded photo — it ships
// inside the exe the same way either would, with no licensing question and
// no network dependency at build or run time. No notification bell/user
// avatar from the showcase: this app has no notifications or account
// system behind either, and a decorative control that does nothing would
// be worse than no control at all.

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

const CARD_COLORS = {
  blue: '#1565C0', amber: '#E65100', slate: '#546E7A',
};

function Card({ icon, color = 'blue', badge, title, desc, onClick, primary }) {
  const [hover, setHover] = useState(false);
  return (
    <button
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        flex: '1 1 210px', minWidth: 210, maxWidth: 240, textAlign: 'left', cursor: 'pointer',
        background: primary ? `linear-gradient(160deg, ${T.accent}, #0D47A1)` : T.panelBg,
        border: `1.5px solid ${primary ? T.accent : T.border}`, borderRadius: 12,
        padding: '18px 18px 16px', fontFamily: 'inherit', display: 'flex', flexDirection: 'column', gap: 10,
        position: 'relative', transition: 'transform 0.12s, box-shadow 0.12s',
        transform: hover ? 'translateY(-3px)' : 'none',
        boxShadow: primary
          ? `0 8px 24px ${T.accent}4D`
          : hover ? '0 8px 20px rgba(21,101,192,0.16)' : '0 1px 4px rgba(21,41,66,0.06)',
      }}
    >
      {badge && (
        <span style={{
          position: 'absolute', top: -9, left: 16, background: '#FFB300', color: '#3A2900',
          fontSize: 9, fontWeight: 800, letterSpacing: 1, padding: '2.5px 8px', borderRadius: 20,
          boxShadow: '0 2px 6px rgba(0,0,0,0.2)',
        }}>{badge}</span>
      )}
      <div style={{
        width: 42, height: 42, borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'center',
        fontSize: 19, flexShrink: 0,
        background: primary ? 'rgba(255,255,255,0.18)' : `${CARD_COLORS[color]}1A`,
        color: primary ? '#FFFFFF' : CARD_COLORS[color],
      }}>{icon}</div>
      <div style={{ fontSize: 14, fontWeight: 700, color: primary ? '#FFFFFF' : T.textWh }}>{title}</div>
      <div style={{ fontSize: 11.5, lineHeight: 1.45, color: primary ? 'rgba(255,255,255,0.88)' : T.textDim }}>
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

  // Purely decorative footer clock — local time only, no backend/health
  // claim behind it (unlike the main app shell's own PLC COMM indicator).
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setClock(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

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
      width: '100vw', height: '100vh', fontFamily: FONT,
      display: 'flex', flexDirection: 'column', overflow: 'hidden',
      background: `url(${startBg}) center/cover no-repeat, ${T.pageBg}`,
    }}>
      {/* Header — logo mark + brand, matches the showcase's top bar. No bell/
          avatar: nothing in this app backs either with real behavior. */}
      <div style={{
        flexShrink: 0, background: 'linear-gradient(90deg,#0D47A1,#1565C0,#1976D2)',
        padding: '12px 28px', display: 'flex', alignItems: 'center', gap: 12,
        boxShadow: '0 2px 10px rgba(13,71,161,0.25)',
      }}>
        <div style={{
          width: 32, height: 32, borderRadius: 8, background: 'rgba(255,255,255,0.16)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontSize: 15, fontWeight: 900, color: '#FFFFFF', flexShrink: 0,
        }}>P</div>
        <div style={{ fontSize: 14, fontWeight: 800, color: '#FFFFFF', letterSpacing: 1 }}>Protovec</div>
        <div style={{ width: 1, height: 16, background: 'rgba(255,255,255,0.35)' }} />
        <div style={{ fontSize: 12.5, color: 'rgba(255,255,255,0.85)' }}>SCADA Project Launcher</div>
      </div>

      {/* Content */}
      <div style={{ flex: 1, overflowY: 'auto', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <div style={{ width: '100%', maxWidth: mode === 'choice' ? 980 : 560 }}>
          <div style={{ textAlign: 'center', marginBottom: 24 }}>
            <div style={{ fontSize: 11, color: T.accent, letterSpacing: 3, fontWeight: 700 }}>PROTOVEC SCADA</div>
            <div style={{ fontSize: 21, fontWeight: 700, color: T.textWh, marginTop: 5 }}>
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
            <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', justifyContent: 'center' }}>
              <Card
                primary icon="▶" title="Continue with Current Project"
                desc="Open this project exactly as it was left — tanks, wagons, PLC/DB connection, everything."
                onClick={onContinue}
              />
              <Card
                icon="🆕" color="blue" badge="NEW" title="New Project"
                desc="Start a different plant project — quick setup for its name, PLC and database connection. Tanks/wagons/stations are configured afterward, the normal way."
                onClick={() => setMode('new')}
              />
              <Card
                icon="📂" color="amber" title="Import Existing Project"
                desc="Restore a previously exported project backup (Master Config file) — brings back everything, right where you left off."
                onClick={() => importInputRef.current?.click()}
              />
              <Card
                icon="⚙" color="slate" title="Edit / Add Screens"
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
              background: T.panelBg, border: `1px solid ${T.border}`, borderRadius: 12,
              padding: 26, display: 'flex', flexDirection: 'column', gap: 16,
              boxShadow: '0 10px 30px rgba(21,41,66,0.1)',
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

      {/* Footer — purely decorative, same spirit as the showcase's status bar. */}
      <div style={{
        flexShrink: 0, background: '#1A2035', padding: '8px 28px',
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        fontSize: 10.5, color: 'rgba(255,255,255,0.55)',
      }}>
        <div>© {clock.getFullYear()} <strong style={{ color: 'rgba(255,255,255,0.8)' }}>Protovec</strong>. All rights reserved.</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <span>{clock.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</span>
          <span>{clock.toLocaleTimeString('en-GB', { hour12: false })}</span>
        </div>
      </div>
    </div>
  );
}
