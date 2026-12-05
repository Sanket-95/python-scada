import { useState } from 'react';
import { getWagonsByLine, getDipTrays, TAG_DATA_TYPES } from '../config/tagConfig';

// ── MIMIC CONFIG > Dip Tray Config ──────────────────────────────────────────
// Fully opt-in (on request): the 3D view only renders a dip tray for a
// wagon listed here — every other wagon shows none at all. Each tray's own
// "Tray Slide configuration" is a real live PLC bit (address + selectable
// data type, same TAG_DATA_TYPES list as every other tag in this app):
// high/true slides it RIGHT (under the gantry), 0/false slides it LEFT.
// Leaving the address blank falls back to the existing simulated rule
// (carrying load + traveling → RIGHT) exactly as it worked before this
// page existed — see WagonScada3D.jsx's Wagon3D for both halves.
//
// Same visual shell/theme as WagonTagsPage.jsx (this page's closest
// sibling under MIMIC CONFIG), same "+ Add Row" / per-row fields / ×
// remove mechanics as NextLoadConfigPage.jsx.

const T = {
  pageBg:    '#F0F2F6',
  panelBg:   '#FFFFFF',
  cardBg:    '#F4F5FA',
  cardHdr:   '#E8EBF4',
  inputBg:   '#FFFFFF',
  inputText: '#1A2035',
  border:    '#C4C8D4',
  accent:    '#1565C0',
  ok:        '#2E7D32',
  danger:    '#C62828',
  textWhite: '#1A2035',
  textLt:    '#3A4F6A',
  textDim:   '#8090A8',
};
const WAGON_COL = '#FF8C42'; // same amber as WagonTagsPage.jsx

function genId() {
  return 'dt_' + Math.random().toString(36).slice(2, 10);
}

function textInputStyle() {
  return {
    width: '100%', boxSizing: 'border-box',
    background: T.inputBg, color: T.inputText,
    border: `1.5px solid ${T.border}`, borderRadius: 4,
    padding: '6px 8px', fontSize: 12, fontFamily: 'monospace', outline: 'none',
  };
}

export default function DipTrayConfigPage({ userCfg, onSave, onBack }) {
  const [rows, setRows] = useState(() => JSON.parse(JSON.stringify(getDipTrays(userCfg))));
  const [error, setError] = useState('');

  const lineGroups = getWagonsByLine(userCfg);
  const allWagons = lineGroups.flatMap(({ line, wagons }) =>
    wagons.map(w => ({ id: w.id, label: `W${w.id} (${line.label})` })));

  const addRow = () => setRows(prev => [...prev, {
    id: genId(), wagonId: '', slideTag: { name: '', address: '', type: 'bool' },
  }]);
  const removeRow = id => setRows(prev => prev.filter(r => r.id !== id));
  const updateRow = (id, patch) => setRows(prev => prev.map(r => (r.id === id ? { ...r, ...patch } : r)));
  const updateSlideTag = (id, field, value) => setRows(prev => prev.map(r => (
    r.id === id ? { ...r, slideTag: { ...r.slideTag, [field]: value } } : r
  )));

  const wagonTaken = (wagonId, rowId) => rows.some(r => r.id !== rowId && r.wagonId === wagonId);

  const save = () => {
    if (rows.some(r => !r.wagonId)) {
      setError('Every row needs a wagon selected.');
      return;
    }
    const seen = new Set();
    for (const r of rows) {
      if (seen.has(r.wagonId)) {
        setError(`W${r.wagonId} is assigned to more than one dip tray — a wagon can only have one.`);
        return;
      }
      seen.add(r.wagonId);
    }
    setError('');
    onSave(rows);
  };

  return (
    <div style={{
      width: '100%', height: '100%', overflowY: 'auto',
      background: T.pageBg,
      display: 'flex', flexDirection: 'column',
      fontFamily: "'Segoe UI', system-ui, monospace",
    }}>
      {/* ── Header ── */}
      <div style={{
        background: T.cardHdr, borderBottom: `3px solid ${WAGON_COL}`,
        padding: '14px 28px', flexShrink: 0,
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        boxShadow: '0 2px 12px rgba(0,0,0,0.08)',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div style={{
            background: WAGON_COL, color: '#1A0800',
            fontWeight: 900, fontSize: 18, padding: '6px 12px',
            borderRadius: 4, letterSpacing: 1,
          }}>🧴</div>
          <div>
            <div style={{ fontSize: 11, color: WAGON_COL, letterSpacing: 3, fontWeight: 600 }}>
              DIP TRAY CONFIGURATION
            </div>
            <div style={{ fontSize: 18, fontWeight: 700, color: T.textWhite, marginTop: 2 }}>
              Choose which wagons have a dip tray, and its slide tag
            </div>
          </div>
        </div>
      </div>

      {/* ── Body ── */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '20px 28px', display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ fontSize: 12, color: T.textLt, lineHeight: 1.6 }}>
          Only a wagon listed below gets a dip tray rendered in the 3D view at all — every other wagon shows none.
          Each row's <strong style={{ color: T.textWhite }}>Tray Slide configuration</strong> is optional: when a
          real address is set, that tag drives the tray directly (high/true = RIGHT, 0/false = LEFT); left blank,
          the tray falls back to the normal rule (carrying a load and traveling → RIGHT, otherwise LEFT).
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {rows.map(row => {
            const taken = wagonTaken(row.wagonId, row.id);
            return (
              <div key={row.id} style={{
                display: 'flex', flexDirection: 'column', gap: 8,
                background: T.cardBg, border: `1.5px solid ${taken ? T.danger : T.border}`, borderRadius: 8,
                padding: '12px 14px',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 200 }}>
                    <span style={{ fontSize: 9.5, color: T.textDim, letterSpacing: 0.5 }}>WAGON</span>
                    <select
                      value={row.wagonId}
                      onChange={e => updateRow(row.id, { wagonId: e.target.value })}
                      style={textInputStyle()}
                    >
                      <option value="">— pick a wagon —</option>
                      {allWagons.map(w => <option key={w.id} value={w.id}>{w.label}</option>)}
                    </select>
                  </div>
                  <button onClick={() => removeRow(row.id)} title="Remove dip tray" style={{
                    marginLeft: 'auto', width: 26, height: 26, borderRadius: '50%',
                    border: `1.5px solid ${T.border}`, background: T.panelBg, color: T.danger,
                    fontSize: 13, fontWeight: 700, cursor: 'pointer',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'inherit',
                  }}>×</button>
                </div>

                <div style={{ fontSize: 9.5, color: WAGON_COL, letterSpacing: 1, fontWeight: 700, marginTop: 2 }}>
                  TRAY SLIDE CONFIGURATION
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3, flex: '2 1 180px' }}>
                    <span style={{ fontSize: 9.5, color: T.textDim, letterSpacing: 0.5 }}>PLC ADDRESS</span>
                    <input
                      value={row.slideTag.address}
                      onChange={e => updateSlideTag(row.id, 'address', e.target.value)}
                      placeholder="not configured — uses the normal rule"
                      style={textInputStyle()}
                    />
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3, flex: '1 1 160px' }}>
                    <span style={{ fontSize: 9.5, color: T.textDim, letterSpacing: 0.5 }}>DATA TYPE</span>
                    <select
                      value={row.slideTag.type}
                      onChange={e => updateSlideTag(row.id, 'type', e.target.value)}
                      style={textInputStyle()}
                    >
                      {TAG_DATA_TYPES.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
                    </select>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3, flex: '2 1 160px' }}>
                    <span style={{ fontSize: 9.5, color: T.textDim, letterSpacing: 0.5 }}>TAG NAME</span>
                    <input
                      value={row.slideTag.name}
                      onChange={e => updateSlideTag(row.id, 'name', e.target.value)}
                      placeholder={row.wagonId ? `e.g. W${row.wagonId}_TRAY_SLIDE` : 'e.g. W1_TRAY_SLIDE'}
                      style={textInputStyle()}
                    />
                  </div>
                </div>
                {taken && (
                  <div style={{ fontSize: 10.5, color: T.danger }}>
                    This wagon is already assigned to another dip tray above.
                  </div>
                )}
              </div>
            );
          })}
          <button onClick={addRow} style={{
            alignSelf: 'flex-start', padding: '8px 16px', fontSize: 12, fontWeight: 600, cursor: 'pointer',
            fontFamily: 'inherit', background: T.cardBg, border: `1.5px solid ${T.border}`,
            color: WAGON_COL, borderRadius: 6,
          }}>+ Add Dip Tray</button>
        </div>

        {error && <div style={{ fontSize: 11.5, color: T.danger }}>{error}</div>}

        <div style={{
          background: '#FFF8F0', border: `1px solid ${WAGON_COL}55`,
          borderRadius: 6, padding: '10px 16px',
          fontSize: 11, color: '#7A5030', lineHeight: 1.7,
        }}>
          <strong style={{ color: WAGON_COL }}>Tray Slide tag:</strong> read live every PLC poll, same as every other
          wagon bit tag in this app — high/true slides the tray RIGHT (under the gantry), 0/false slides it LEFT.
          Leaving the address blank is a normal, supported choice, not an error — the tray then just follows the
          wagon's own carrying/traveling state automatically.
        </div>
      </div>

      {/* ── Footer ── */}
      <div style={{
        background: T.panelBg, borderTop: `2px solid ${T.border}`,
        padding: '8px 28px', flexShrink: 0,
        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        boxShadow: '0 -2px 10px rgba(0,0,0,0.08)',
      }}>
        <button onClick={onBack} style={{
          padding: '10px 24px', fontSize: 13, fontWeight: 600,
          background: T.cardBg, border: `1.5px solid ${T.border}`,
          color: T.textLt, cursor: 'pointer', borderRadius: 6, fontFamily: 'inherit',
        }}>← Back to Config</button>

        <button onClick={save} style={{
          padding: '10px 32px', fontSize: 13, fontWeight: 700,
          background: WAGON_COL, border: 'none', color: '#1A0800',
          cursor: 'pointer', borderRadius: 6, fontFamily: 'inherit',
          boxShadow: `0 0 18px ${WAGON_COL}55`,
        }}>✔ Save Dip Tray Config</button>
      </div>
    </div>
  );
}
