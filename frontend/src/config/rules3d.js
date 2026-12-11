// 3D rendering RULES (tuning values), not the rendering itself. The actual
// react-three-fiber components (Tank3D/Wagon3D/Barrel3D/Rack3D/RotatingGroup
// in WagonScada3D.jsx) stay normal, public JS using @react-three/fiber —
// that can never be hidden from a browser's dev tools, wherever it comes
// from. What CAN stay private is the handful of tuned business values below
// (wagon move speed multiplier, PH scale, which axis a load type spins on,
// the one highlighted rack clip row/speed) — only generic, UNTUNED fallback
// defaults are baked in here; the real tuned values are fetched at runtime
// from sanket_librarys/protovec_3d_rules/rules.json (never committed — see
// root .gitignore), via the backend's GET /api/private-3d-rules.
//
// A teammate's clone (or a built exe) without that private file just stays
// on these defaults forever — the app still builds and runs, it's just not
// tuned the way ours is. No build-time dependency on the private file at
// all (plain runtime fetch(), nothing for Vite/Rollup to resolve), so a
// missing file can never break the build the way a missing npm package
// import would.
const DEFAULT_RULES = {
  wagonMoveSpeedMul: 1,
  paramScale: {},
  spinClipRow: -1, // -1 = no clip singled out
  spinClipSpeed: 0.8,
  rotationAxisForLoadType: { default: 'y' },
  rotationSpeedForLoadType: { default: 0.8 },
};

// Mutated in place once loadRules3d() resolves — components read straight
// off this object, so they naturally pick up the real values on their next
// render (this app already re-renders constantly off the live tag stream,
// so in practice that's near-instant).
export const rules3d = { ...DEFAULT_RULES };

let loadPromise = null;

export function loadRules3d() {
  if (loadPromise) return loadPromise;
  loadPromise = fetch('/api/private-3d-rules')
    .then(res => (res.ok ? res.json() : null))
    .then(data => {
      if (data) Object.assign(rules3d, data);
    })
    .catch(() => { /* stays on DEFAULT_RULES — no private rules on this machine */ });
  return loadPromise;
}

export function axisForLoadType(loadType) {
  return rules3d.rotationAxisForLoadType[loadType] ?? rules3d.rotationAxisForLoadType.default;
}

export function speedForLoadType(loadType, isTraveling) {
  if (loadType === 'rack' || isTraveling) return rules3d.rotationSpeedForLoadType.rack ?? 0;
  return rules3d.rotationSpeedForLoadType[loadType] ?? rules3d.rotationSpeedForLoadType.default;
}

export function paramScaleFor(label) {
  return rules3d.paramScale[label] ?? 1;
}
