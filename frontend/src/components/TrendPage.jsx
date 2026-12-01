// Trend — now backed by a real historian (see Trend Config, sidebar:
// CONFIGS > Trend Config, config/trend.js) instead of the earlier
// frontend-only in-memory mock this page started as. Each tab is one
// configured, "Deployed" trend kind (Current/Temperature/PH/... — whatever
// Trend Config lists as enabled); its data comes from
// GET /api/trend/<id>/range (a windowed, optimised read — see
// db_client.py's query_trend_range for exactly how it stays fast against a
// 100k+ row table) and, while Live is on, an incremental tail read from
// GET /api/trend/<id>/latest every LIVE_POLL_MS (5s). Layout started out
// modeled on notes/trend1.png + notes/image (5).png (the real Movicon
// "Temperature Trend"/"Current Trend" screens) but was then simplified on
// request for a more attractive/readable look: the chart itself now claims
// as much vertical space as the page can give it (flex:1 + a non-scrolling
// page body, see the content wrapper below), its lines are bolder, and the
// legend dropped its Value/Min/Max/Average columns entirely — it's now just
// a compact row of colored show/hide chips, one per parameter name; hover
// the chart for live values instead (the crosshair tooltip already showed
// them). COLORS stay this app's own theme (T below), not those screenshots'
// own palette, same convention as every other page here.
//
// "Crash proof against 100k+ rows": every fetch here always carries a
// bounded time window (never "give me everything"); the backend caps what
// it returns to `maxPoints` regardless of how much history the window
// spans; a stale/slow response can never clobber a newer one (reqIdRef
// below); a transient poll failure is swallowed rather than surfacing an
// error banner on every tick (the chart just keeps showing its last good
// data); and malformed/missing data never throws mid-render — every derived
// value (stats, chart paths, hover) tolerates an empty points array.

import { useEffect, useRef, useState } from 'react';
import { friendlyMessage } from '../config/trend';

const T = {
  pageBg: '#F0F2F6', panelBg: '#FFFFFF', cardBg: '#F4F5FA', cardHdr: '#E8EBF4',
  border: '#C4C8D4', accent: '#1565C0', textWh: '#1A2035', textLt: '#3A4F6A',
  textDim: '#8090A8', grid: '#D8DCE6', warn: '#E65100', danger: '#C62828',
};
const FONT = "'Segoe UI', system-ui, monospace";
const SERIES_COLORS = ['#1565C0', '#2E7D32', '#E65100', '#8E24AA', '#00838F', '#C62828', '#6D4C41', '#AD1457'];

const DURATIONS = [
  { label: '5 min', ms: 5 * 60 * 1000 },
  { label: '15 min', ms: 15 * 60 * 1000 },
  { label: '1 hour', ms: 60 * 60 * 1000 },
  { label: '6 hours', ms: 6 * 60 * 60 * 1000 },
  { label: '24 hours', ms: 24 * 60 * 60 * 1000 },
  { label: '7 days', ms: 7 * 24 * 60 * 60 * 1000 },
];
// Sampling interval — "show a point every N" — rather than a plain point
// count. The backend has no literal interval knob (query_trend_range buckets
// the window into `maxPoints` NTILE groups, see db_client.py); an interval
// is just that bucket's own width, so it's derived here as
// ceil(durationMs / intervalMs), clamped to the same [50, 5000] range
// main.py's /range endpoint already clamps maxPoints to — no backend change
// needed for this.
const INTERVALS = [
  { label: '1 sec', ms: 1000 },
  { label: '2 sec', ms: 2000 },
  { label: '5 sec', ms: 5000 },
  { label: '10 sec', ms: 10000 },
  { label: '30 sec', ms: 30000 },
  { label: '1 min', ms: 60 * 1000 },
  { label: '5 min', ms: 5 * 60 * 1000 },
  { label: '15 min', ms: 15 * 60 * 1000 },
];
const maxPointsFor = (durationMs, intervalMs) => Math.max(50, Math.min(5000, Math.ceil(durationMs / intervalMs)));
const LIVE_POLL_MS = 5000;

// Zoom — stretches/shrinks the visible window continuously (mouse wheel over
// the chart, or the +/- buttons), independent of the Range dropdown's fixed
// presets; DURATIONS above stays as quick-jump shortcuts, durationMs itself
// is otherwise free-floating between these two bounds.
const MIN_DURATION_MS = 10 * 1000; // 10 sec — still enough room to read individual points
const MAX_DURATION_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const clampDuration = ms => Math.max(MIN_DURATION_MS, Math.min(MAX_DURATION_MS, ms));

// "Nice" time-axis tick steps for a wide-zoomed-out window, ascending — used
// as the fallback once zoomed out far enough that the sampling interval
// itself would pack in too many ticks to read (see niceTickStep below).
const TIME_TICK_STEPS = [
  1000, 2000, 5000, 10000, 15000, 30000,
  60000, 2 * 60000, 5 * 60000, 10 * 60000, 15 * 60000, 30 * 60000,
  3600000, 2 * 3600000, 3 * 3600000, 6 * 3600000, 12 * 3600000,
  86400000, 2 * 86400000, 5 * 86400000, 7 * 86400000, 14 * 86400000, 30 * 86400000,
];
// Axis ticks must land on the data's own sampling grid — "every 5 sec" means
// tick marks at :00/:05/:10/:15, not arbitrary 1-second marks that fall
// between two real samples (reported: with a 5 sec interval, the axis was
// showing 1-second-apart labels like 11:05/11:06/11:07/11:08 instead of
// 11:00/11:05/11:10/11:15). `base` is never finer than the selected
// interval; the "1, 2, 5 × 10^n" progression (the standard "nice number"
// sequence most charting libraries use) tries round MULTIPLES of that
// interval first, so ticks stay exactly on real sample boundaries for as
// long as the window is small enough to afford that many; only once zoomed
// out far enough that even a 1000x interval would be too dense does this
// fall through to the plain clock-based TIME_TICK_STEPS (1 min/1 hr/1 day/
// ...), which matter more than exact interval-alignment at that scale.
function niceTickStep(spanMs, intervalMs, targetTicks = 6) {
  const base = Math.max(1000, intervalMs);
  const candidates = [...new Set([
    ...[1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].map(m => base * m),
    ...TIME_TICK_STEPS,
  ])].filter(s => s >= base).sort((a, b) => a - b);
  for (const step of candidates) {
    if (spanMs / step <= targetTicks) return step;
  }
  return candidates[candidates.length - 1];
}

function fmtTime(ms) {
  const d = new Date(ms);
  const p = n => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
function fmtAxisTime(ms, durationMs) {
  const d = new Date(ms);
  const p = n => String(n).padStart(2, '0');
  const time = `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  return durationMs > 24 * 60 * 60 * 1000 ? `${p(d.getMonth() + 1)}/${p(d.getDate())} ${time}` : time;
}
function fmtDuration(ms) {
  if (ms < 60 * 1000) return `${Math.round(ms / 1000)} sec`;
  if (ms < 60 * 60 * 1000) return `${Math.round(ms / (60 * 1000))} min`;
  if (ms < 24 * 60 * 60 * 1000) return `${(ms / (60 * 60 * 1000)).toFixed(1).replace(/\.0$/, '')} hr`;
  return `${(ms / (24 * 60 * 60 * 1000)).toFixed(1).replace(/\.0$/, '')} d`;
}

// Chart geometry — plain inline SVG, no charting library (same convention as
// every other self-built UI piece in this app). Module-level (not state-
// dependent) so the wheel-zoom handler below can use it without needing to
// be defined inside the component in render order.
const CW = 1000, CH = 340, CML = 56, CMR = 14, CMT = 14, CMB = 30;
const CPLOTW = CW - CML - CMR, CPLOTH = CH - CMT - CMB;

async function fetchJson(url) {
  const res = await fetch(url);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.detail || res.statusText);
  return body;
}

// Every point's own `t` arrives from the backend as a NAIVE string (Python's
// plain datetime.isoformat() on a tz-less value straight from the historian
// — no 'Z', no offset), which `new Date(...)` parses as the BROWSER's own
// local time per spec. That's intentional and correct for READING a point's
// time back. But building a start/end bound to SEND BACK to the backend
// must NOT use `.toISOString()` — that method always re-encodes to UTC with
// a trailing 'Z', and SQL Server's implicit string->datetime2 conversion
// (datetime2 has no timezone concept at all) just drops that 'Z' and takes
// the digits literally, with no offset re-applied. Reported: the back
// arrow/zoom-to-a-past-window jumped by exactly the local UTC offset (here,
// IST's +5:30 — compare a row's own TimeCol vs LocalCol in the historian,
// they differ by precisely that) because a real "around noon" moment got
// serialized to its UTC-equivalent string ("...T06:32...Z") and then
// compared, 'Z' stripped, against LocalCol's naive "06:32" values — a
// genuinely different, earlier point in the same day, not the one actually
// wanted. This formats the SAME epoch using the browser's own LOCAL getters
// instead (no 'Z'), exactly reversing how the point's `t` was parsed in, so
// what goes back to SQL Server is numerically identical to what came out of
// it — only `loadTail` (no date arithmetic at all) was ever immune to this.
function toLocalSqlIso(ms) {
  const d = new Date(ms);
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

export default function TrendPage({ onBack }) {
  const containerRef = useRef(null);
  const svgRef = useRef(null);
  const pointsRef = useRef([]);
  const reqIdRef = useRef(0);
  const pollingRef = useRef(false);
  // The historian's own latest known row — updated every time real data
  // confirms it (bounds fetch, live poll), never guessed from the browser's
  // wall clock. Zoom/pan clamp against this so the window's right edge can
  // never drift past it into "future" territory that no data will ever
  // fill (see capEnd below — this is what fixes ticks/labels showing dates
  // ahead of the historian's actual latest row).
  const latestRef = useRef(null);
  const pendingZoomRef = useRef(null); // {durationMs, end} — coalesces rapid wheel ticks
  const zoomDebounceRef = useRef(null);

  const [trends, setTrends] = useState([]);
  const [configLoading, setConfigLoading] = useState(true);
  const [configError, setConfigError] = useState('');
  const [activeId, setActiveId] = useState('');

  // Default is deliberately SHORT (5 min, not the old 1 hour) — on request:
  // the default view should show "hardly 5 min" of recent data, cheap and
  // obviously current; zooming out or stepping back is what pulls in more
  // history, one bounded fetch per action (see zoomToSpan/shiftBy), never
  // a wide window fetched eagerly on first load.
  const [durationMs, setDurationMs] = useState(DURATIONS[0].ms); // 5 min
  const [intervalMs, setIntervalMs] = useState(INTERVALS[2].ms); // 5 sec
  const [live, setLive] = useState(true);
  const [windowEnd, setWindowEnd] = useState(null); // ms epoch

  const [points, setPoints] = useState([]);
  const [columns, setColumns] = useState([]);
  const [warnings, setWarnings] = useState([]);
  const [downsampled, setDownsampled] = useState(false);
  const [totalRows, setTotalRows] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [hidden, setHidden] = useState({});
  const [hoverIdx, setHoverIdx] = useState(null);
  const [fullscreen, setFullscreen] = useState(false);

  // ── Which trends are deployed at all (Trend Config) ──────────────────────
  useEffect(() => {
    fetchJson('/api/trend-config')
      .then(d => {
        const enabled = (d.trends || []).filter(t => t.enabled && t.table && (t.parameters || []).length);
        setTrends(enabled);
        if (enabled.length) setActiveId(enabled[0].id);
      })
      .catch(e => setConfigError(e.message))
      .finally(() => setConfigLoading(false));
  }, []);

  const activeTrend = trends.find(t => t.id === activeId) || null;
  const paramList = activeTrend?.parameters || [];

  useEffect(() => { pointsRef.current = points; }, [points]);

  // ── Load one windowed read: start = end - durationMs, end = windowEndMs ──
  const loadWindow = (endMs, duration, points_) => {
    if (!activeTrend) return;
    const myReq = ++reqIdRef.current;
    const start = toLocalSqlIso(endMs - duration);
    const end = toLocalSqlIso(endMs);
    setLoading(true);
    fetchJson(`/api/trend/${activeTrend.id}/range?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}&maxPoints=${points_}`)
      .then(d => {
        if (myReq !== reqIdRef.current) return; // a newer request already landed
        setPoints(d.points || []);
        setColumns(d.columns || []);
        setWarnings(d.warnings || []);
        setDownsampled(!!d.downsampled);
        setTotalRows(d.totalRows || 0);
        setWindowEnd(endMs);
        setError('');
      })
      .catch(e => { if (myReq === reqIdRef.current) setError(friendlyMessage(e.message, activeTrend)); })
      .finally(() => { if (myReq === reqIdRef.current) setLoading(false); });
  };

  // ── "Give me current data" read: literally the last N rows (ORDER BY
  // [time_col] DESC on the server, reversed back to chronological order) —
  // used for both the initial/tab-switch load and Jump-to-live. Replaced a
  // bounds-then-range round trip (find "latest" with one query, then fetch
  // the window around it with a second) after that two-step shape kept
  // showing a stale default window even once the "find latest" query was
  // confirmed correct on its own — splitting "what's latest" and "fetch
  // around it" into two separate requests left room for them to disagree.
  // A single tail read can't drift from itself: whatever it returns IS the
  // most recent data, and its own last point's timestamp becomes windowEnd
  // /latestRef directly, with no separately-computed window possible. ────
  const loadTail = points_ => {
    if (!activeTrend) return;
    const myReq = ++reqIdRef.current;
    setLoading(true);
    fetchJson(`/api/trend/${activeTrend.id}/tail?limit=${points_}`)
      .then(d => {
        if (myReq !== reqIdRef.current) return; // a newer request already landed
        const pts = d.points || [];
        setPoints(pts);
        setColumns(d.columns || []);
        setWarnings(d.warnings || []);
        setDownsampled(false);
        setTotalRows(pts.length);
        const lastT = pts.length ? new Date(pts[pts.length - 1].t).getTime() : Date.now();
        latestRef.current = lastT;
        setWindowEnd(lastT);
        setError('');
      })
      .catch(e => { if (myReq === reqIdRef.current) setError(friendlyMessage(e.message, activeTrend)); })
      .finally(() => { if (myReq === reqIdRef.current) setLoading(false); });
  };

  // ── Tab switch: jump straight to the historian's own latest rows ────────
  useEffect(() => {
    if (!activeTrend) return;
    // Drop any zoom still debouncing for the trend being switched away from
    // — otherwise it fires 150ms later against the WRONG tab's closure.
    if (zoomDebounceRef.current) { clearTimeout(zoomDebounceRef.current); zoomDebounceRef.current = null; }
    pendingZoomRef.current = null;
    latestRef.current = null;
    setHidden({});
    setPoints([]);
    setError('');
    setLive(true);
    loadTail(maxPointsFor(durationMs, intervalMs));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTrend?.id]);

  // ── Live tail polling ─────────────────────────────────────────────────────
  useEffect(() => {
    if (!live || !activeTrend) return;
    const iv = setInterval(async () => {
      if (pollingRef.current) return;
      pollingRef.current = true;
      try {
        const last = pointsRef.current[pointsRef.current.length - 1];
        const since = last ? last.t : toLocalSqlIso(Date.now() - durationMs);
        const d = await fetchJson(`/api/trend/${activeTrend.id}/latest?since=${encodeURIComponent(since)}&limit=${maxPointsFor(durationMs, intervalMs)}`);
        if (d.points && d.points.length) {
          const merged = [...pointsRef.current, ...d.points];
          const lastT = new Date(merged[merged.length - 1].t).getTime();
          latestRef.current = lastT;
          const cutoff = lastT - durationMs;
          const trimmed = merged.filter(p => new Date(p.t).getTime() >= cutoff);
          pointsRef.current = trimmed;
          setPoints(trimmed);
          setWindowEnd(lastT);
          if (d.columns?.length) setColumns(d.columns);
          if (d.warnings?.length) setWarnings(d.warnings);
        }
      } catch {
        // A transient poll failure shouldn't thrash the UI with an error
        // banner every 3s — the chart just keeps showing its last good data.
      } finally {
        pollingRef.current = false;
      }
    }, LIVE_POLL_MS);
    return () => clearInterval(iv);
  }, [live, activeTrend?.id, durationMs, intervalMs]);

  // ── Navigation controls ───────────────────────────────────────────────────
  const capEnd = ms => (latestRef.current != null ? Math.min(ms, latestRef.current) : ms);
  const jumpToLive = () => {
    if (!activeTrend) return;
    setLive(true);
    loadTail(maxPointsFor(durationMs, intervalMs));
  };
  const shiftBy = deltaMs => {
    if (!activeTrend || windowEnd == null) return;
    setLive(false);
    loadWindow(capEnd(windowEnd + deltaMs), durationMs, maxPointsFor(durationMs, intervalMs));
  };
  // While live, re-anchor to the current tail on a Range/Interval change
  // instead of reusing the last windowEnd — that value is only ever as
  // fresh as the last tail/poll, so replaying it through loadWindow could
  // show a few seconds-to-minutes-stale "current" view instead of genuinely
  // current data. Once paused, windowEnd is an explicit, deliberate point
  // in the past, so loadWindow against it is exactly what's wanted instead.
  const changeDuration = ms => {
    setDurationMs(ms);
    if (live) loadTail(maxPointsFor(ms, intervalMs));
    else if (windowEnd != null) loadWindow(windowEnd, ms, maxPointsFor(ms, intervalMs));
  };
  const changeInterval = ms => {
    setIntervalMs(ms);
    if (live) loadTail(maxPointsFor(durationMs, ms));
    else if (windowEnd != null) loadWindow(windowEnd, durationMs, maxPointsFor(durationMs, ms));
  };

  // ── Zoom — stretches/shrinks the window around a pivot time, keeping that
  // instant stationary on screen (center for the +/- buttons, cursor
  // position for the wheel) rather than just resizing from the right edge
  // like the Range dropdown's presets do.
  //
  // Two things fixed here after being reported ("showing future dates on
  // timeline"): (1) expanding symmetrically around a center pivot while
  // near the live edge pushed the window's right edge PAST the historian's
  // actual latest row, into a stretch of time no data will ever fill — the
  // axis then dutifully drew exact tick labels for it, which is exactly
  // what looked like "future dates". `capEnd` (above) now clamps every
  // computed end to `latestRef.current`, sliding the whole window backward
  // instead of letting it overshoot — zooming out this way reveals MORE
  // HISTORY, never empty future, matching "shrink timeline → call more
  // data" from the request. (2) a mouse wheel fires many events per scroll
  // gesture; firing one `/range` fetch per tick would hammer the backend
  // and visibly lag the chart. `pendingZoomRef` accumulates the in-progress
  // zoom target (so rapid ticks still compound correctly — each one zooms
  // further from where the PREVIOUS tick was heading, not from the last
  // value actually committed to state) while `zoomDebounceRef` delays the
  // real commit (state + the one `loadWindow` fetch) until 150ms after
  // scrolling settles — "not all data in one call per action". ───────────
  const commitZoom = () => {
    const z = pendingZoomRef.current;
    if (!z) return;
    pendingZoomRef.current = null;
    setLive(false);
    setDurationMs(z.durationMs);
    loadWindow(z.end, z.durationMs, maxPointsFor(z.durationMs, intervalMs));
  };
  const zoomToSpan = (newDurationMs, pivotTime, pivotFrac) => {
    if (windowEnd == null) return;
    const clamped = clampDuration(newDurationMs);
    const end = capEnd(pivotTime + (1 - pivotFrac) * clamped);
    pendingZoomRef.current = { durationMs: clamped, end };
    if (zoomDebounceRef.current) clearTimeout(zoomDebounceRef.current);
    zoomDebounceRef.current = setTimeout(commitZoom, 150);
  };
  const zoomByFactor = factor => {
    const curEnd = pendingZoomRef.current?.end ?? windowEnd;
    const curDuration = pendingZoomRef.current?.durationMs ?? durationMs;
    if (curEnd == null) return;
    const start = curEnd - curDuration;
    const center = (start + curEnd) / 2;
    zoomToSpan(curDuration * factor, center, 0.5);
  };
  const zoomIn = () => zoomByFactor(1 / 1.5);
  const zoomOut = () => zoomByFactor(1.5);

  const toggleHidden = pid => setHidden(prev => ({ ...prev, [pid]: !prev[pid] }));

  // ── Fullscreen ─────────────────────────────────────────────────────────────
  const toggleFullscreen = () => {
    const el = containerRef.current;
    if (!el) return;
    if (!document.fullscreenElement) el.requestFullscreen?.().catch(() => {});
    else document.exitFullscreen?.().catch(() => {});
  };
  useEffect(() => {
    const onChange = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  // ── Mouse-wheel zoom on the chart itself — zooms around the time under
  // the cursor, not just the window center (the +/- buttons do that). Added
  // as a native, non-passive listener (kept fresh via onWheelRef, updated
  // every render) rather than a plain React onWheel prop, because React
  // attaches wheel listeners as passive by default — e.preventDefault()
  // inside a passive listener is silently ignored (with a console warning),
  // which would let the page itself scroll/zoom instead of the chart. ─────
  const onWheelRef = useRef(() => {});
  useEffect(() => {
    onWheelRef.current = e => {
      e.preventDefault();
      if (windowEnd == null) return;
      const rect = svgRef.current?.getBoundingClientRect();
      if (!rect) return;
      const xSvg = ((e.clientX - rect.left) / rect.width) * CW;
      const pivotFrac = Math.max(0, Math.min(1, (xSvg - CML) / CPLOTW));
      // Base this tick off whatever zoom is already pending, not the last
      // COMMITTED state — otherwise several wheel ticks inside one debounce
      // window would each compute from the same stale durationMs and the
      // scroll gesture would only ever appear to apply one zoom step.
      const curEnd = pendingZoomRef.current?.end ?? windowEnd;
      const curDuration = pendingZoomRef.current?.durationMs ?? durationMs;
      const start = curEnd - curDuration;
      const pivotTime = start + pivotFrac * curDuration;
      const factor = e.deltaY < 0 ? 1 / 1.25 : 1.25; // scroll up = zoom in
      zoomToSpan(curDuration * factor, pivotTime, pivotFrac);
    };
  });
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const handler = e => onWheelRef.current(e);
    svg.addEventListener('wheel', handler, { passive: false });
    return () => {
      svg.removeEventListener('wheel', handler);
      if (zoomDebounceRef.current) clearTimeout(zoomDebounceRef.current);
    };
  }, []);

  const W = CW, H = CH, ML = CML, MR = CMR, MT = CMT, MB = CMB;
  const plotW = CPLOTW, plotH = CPLOTH;

  const visibleParams = paramList.filter(p => !hidden[p.id]);
  const visibleValues = [];
  points.forEach(pt => visibleParams.forEach(p => {
    const v = pt[p.id];
    if (v != null && Number.isFinite(Number(v))) visibleValues.push(Number(v));
  }));
  let yMin = visibleValues.length ? Math.min(0, Math.min(...visibleValues)) : 0;
  let yMax = visibleValues.length ? Math.max(...visibleValues) : 100;
  if (yMax <= yMin) yMax = yMin + 10;
  yMax += (yMax - yMin) * 0.12;

  const pointMs = pt => new Date(pt.t).getTime();

  // x is mapped by real TIME, not point index — this is what makes zoom
  // actually "stretch" the timeline correctly (a gap in the data shows as a
  // gap on screen, and the axis ticks below land on exact clock times)
  // instead of the old even-index spacing, which silently assumed every
  // point was an equal time-step apart.
  const windowStartMs = windowEnd != null ? windowEnd - durationMs : null;
  const spanMs = Math.max(1, durationMs);
  const xOfTime = t => ML + (windowStartMs != null ? ((t - windowStartMs) / spanMs) * plotW : plotW / 2);
  const xOf = i => xOfTime(pointMs(points[i]));
  const yOf = v => MT + plotH - ((v - yMin) / (yMax - yMin)) * plotH;
  const gridLines = Array.from({ length: 5 }, (_, i) => yMin + ((yMax - yMin) * i) / 4);

  // Time-axis ticks — a "nice" step (niceTickStep) picked from the current
  // zoom level, so zooming in always reveals finer, exact-time marks instead
  // of the fixed 3-label start/mid/end this chart used to always show.
  const timeTicks = [];
  if (windowStartMs != null) {
    const step = niceTickStep(spanMs, intervalMs);
    const windowEndMs = windowStartMs + spanMs;
    let t = Math.ceil(windowStartMs / step) * step;
    for (; t <= windowEndMs; t += step) timeTicks.push(t);
  }

  const onMove = e => {
    const svg = svgRef.current;
    if (!svg || points.length === 0 || windowStartMs == null) return;
    const rect = svg.getBoundingClientRect();
    const xFrac = (e.clientX - rect.left) / rect.width;
    const xSvg = xFrac * W;
    if (xSvg < ML || xSvg > W - MR) { setHoverIdx(null); return; }
    const targetT = windowStartMs + ((xSvg - ML) / plotW) * spanMs;
    // Points are time-ordered (backend ORDER BY time_col) — binary search
    // for the nearest one instead of the old index-proportion guess, which
    // only worked when points happened to be evenly time-spaced.
    let lo = 0, hi = points.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pointMs(points[mid]) < targetT) lo = mid + 1; else hi = mid;
    }
    if (lo > 0 && Math.abs(pointMs(points[lo - 1]) - targetT) <= Math.abs(pointMs(points[lo]) - targetT)) lo -= 1;
    setHoverIdx(lo);
  };

  const hoverPoint = hoverIdx != null ? points[hoverIdx] : null;
  const tooltipLeft = hoverIdx != null && xOf(hoverIdx) > W * 0.62;

  return (
    <div ref={containerRef} style={{
      width: '100%', height: '100%', overflow: 'hidden', background: T.pageBg,
      display: 'flex', flexDirection: 'column', fontFamily: FONT,
    }}>
      <div style={{ flex: 1, minHeight: 0, overflow: 'hidden', padding: 10, display: 'flex', justifyContent: 'center' }}>
        <div style={{ width: '100%', maxWidth: 1400, height: '100%', minHeight: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>

          {configLoading ? (
            <div style={{ padding: 24, textAlign: 'center', color: T.textLt, fontSize: 13 }}>Loading trend configuration…</div>
          ) : configError ? (
            <div style={{ background: T.panelBg, border: `1px solid ${T.danger}`, borderRadius: 10, padding: 24, textAlign: 'center', color: T.danger, fontSize: 13 }}>{configError}</div>
          ) : trends.length === 0 ? (
            <div style={{
              background: T.panelBg, border: `1px solid ${T.border}`, borderRadius: 10,
              padding: 24, textAlign: 'center', color: T.textLt, fontSize: 13,
            }}>
              No trend is deployed yet. Go to Trend Config, mark one (e.g. "Current" or "Temperature") as
              Deployed, and make sure it has a table and at least one parameter.
            </div>
          ) : (
            <>
              {/* Range / interval controls — also carries the page title and
                  the (icon-only) Fullscreen toggle now, on request, so the
                  separate header bar this used to sit under could be
                  dropped entirely and its space given back to the chart. */}
              <div style={{
                background: T.panelBg, border: `1px solid ${T.border}`, borderRadius: 10, flexShrink: 0,
                padding: '6px 12px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 12,
              }}>
                <div style={{ fontSize: 13.5, fontWeight: 700, color: T.textWh, flexShrink: 0 }}>Trend</div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, color: T.textLt, fontWeight: 600 }}>
                  Range:
                  <select value={durationMs} onChange={e => changeDuration(Number(e.target.value))} style={{
                    padding: '5px 8px', borderRadius: 6, border: `1.5px solid ${T.border}`, fontFamily: 'inherit', fontSize: 12,
                  }}>
                    {DURATIONS.map(d => <option key={d.ms} value={d.ms}>{d.label}</option>)}
                  </select>
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, color: T.textLt, fontWeight: 600 }}>
                  Interval:
                  <select value={intervalMs} onChange={e => changeInterval(Number(e.target.value))} style={{
                    padding: '5px 8px', borderRadius: 6, border: `1.5px solid ${T.border}`, fontFamily: 'inherit', fontSize: 12,
                  }} title="How often to show a data point">
                    {INTERVALS.map(iv => <option key={iv.ms} value={iv.ms}>every {iv.label}</option>)}
                  </select>
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 4, color: T.textLt, fontWeight: 600 }}>
                  Zoom:
                  <button onClick={zoomOut} title="Zoom out (or scroll down on the chart)" style={zoomBtnStyle}>−</button>
                  <span style={{ color: T.textDim, fontWeight: 600, minWidth: 48, textAlign: 'center' }}>{fmtDuration(durationMs)}</span>
                  <button onClick={zoomIn} title="Zoom in (or scroll up on the chart)" style={zoomBtnStyle}>+</button>
                </label>
                <div style={{ color: T.textDim, fontSize: 11.5 }}>
                  {windowEnd != null && points.length > 0
                    ? `${fmtAxisTime(pointMs(points[0]), durationMs)} → ${fmtAxisTime(pointMs(points[points.length - 1]), durationMs)}`
                    : '—'}
                  {downsampled && ` · averaged from ${totalRows.toLocaleString()} rows (requested interval too fine for this range)`}
                </div>
                <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
                  {loading && <span style={{ color: T.textDim, fontSize: 11.5 }}>Loading…</span>}
                  <span style={{
                    display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, fontWeight: 700,
                    color: live ? '#2E7D32' : T.textDim,
                  }}>
                    <span style={{
                      width: 7, height: 7, borderRadius: '50%',
                      background: live ? '#2E7D32' : T.textDim,
                      boxShadow: live ? '0 0 5px #2E7D32' : 'none',
                    }} />
                    {live ? 'LIVE' : 'PAUSED'}
                  </span>
                  <button onClick={toggleFullscreen} title={fullscreen ? 'Exit fullscreen' : 'Fullscreen'} style={{
                    padding: '4px 7px', fontSize: 13, lineHeight: 1, cursor: 'pointer', fontFamily: 'inherit',
                    background: T.cardBg, border: `1.5px solid ${T.border}`, color: T.textLt, borderRadius: 5,
                  }}>{fullscreen ? '⤡' : '⤢'}</button>
                </div>
              </div>

              {error && (
                <div style={{ background: '#FFF3E0', border: `1px solid ${T.warn}`, borderRadius: 8, padding: '8px 12px', fontSize: 11.5, color: T.warn, flexShrink: 0 }}>⚠ {error}</div>
              )}
              {warnings.length > 0 && (
                <div style={{ background: '#FFF3E0', border: `1px solid ${T.warn}`, borderRadius: 8, padding: '8px 12px', fontSize: 11.5, color: T.warn, flexShrink: 0 }}>
                  ⚠ {warnings.length} parameter column{warnings.length > 1 ? 's' : ''} not found in the database — fix on Trend Config: {warnings.map(w => w.column).join(', ')}
                </div>
              )}

              {/* Chart — flex:1 so it always claims whatever vertical space
                  everything else on this page doesn't need (the "max area"
                  ask); preserveAspectRatio="none" lets it stretch to fill
                  that space exactly rather than letterboxing to the
                  viewBox's own aspect ratio. */}
              <div style={{
                background: T.panelBg, border: `1px solid ${T.border}`, borderRadius: 10, padding: 10,
                position: 'relative', flex: 1, minHeight: 0, display: 'flex',
              }}>
                <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none"
                  style={{ width: '100%', height: '100%', display: 'block', cursor: points.length ? 'crosshair' : 'default' }}
                  onMouseMove={onMove} onMouseLeave={() => setHoverIdx(null)}>
                  {gridLines.map((v, i) => (
                    <g key={i}>
                      <line x1={ML} x2={W - MR} y1={yOf(v)} y2={yOf(v)} stroke={T.grid} strokeWidth={1} />
                      <text x={ML - 8} y={yOf(v) + 4} textAnchor="end" fontSize={12} fill={T.textDim}>{v.toFixed(1)}</text>
                    </g>
                  ))}
                  {timeTicks.map(t => {
                    const x = xOfTime(t);
                    const anchor = x < ML + 30 ? 'start' : x > W - MR - 30 ? 'end' : 'middle';
                    return (
                      <g key={t}>
                        <line x1={x} x2={x} y1={MT} y2={MT + plotH} stroke={T.grid} strokeWidth={1} strokeDasharray="2,3" />
                        <text x={x} y={H - 8} textAnchor={anchor} fontSize={11} fill={T.textDim}>{fmtAxisTime(t, durationMs)}</text>
                      </g>
                    );
                  })}
                  {visibleParams.map((p, idx) => {
                    const color = SERIES_COLORS[paramList.indexOf(p) % SERIES_COLORS.length];
                    let d = '';
                    let drawing = false;
                    points.forEach((pt, i) => {
                      const raw = pt[p.id];
                      const v = raw == null ? null : Number(raw);
                      if (v == null || !Number.isFinite(v)) { drawing = false; return; }
                      d += `${drawing ? 'L' : 'M'}${xOf(i).toFixed(1)},${yOf(v).toFixed(1)} `;
                      drawing = true;
                    });
                    return d ? <path key={p.id} d={d} fill="none" stroke={color} strokeWidth={2.75} strokeLinejoin="round" strokeLinecap="round" /> : null;
                  })}
                  {points.length === 0 && !loading && !error && (
                    <text x={W / 2} y={H / 2} textAnchor="middle" fontSize={13} fill={T.textDim}>
                      No rows found for "{activeTrend?.label}" in this time range
                    </text>
                  )}
                  {hoverPoint && (
                    <g>
                      <line x1={xOf(hoverIdx)} x2={xOf(hoverIdx)} y1={MT} y2={MT + plotH} stroke={T.textDim} strokeWidth={1} strokeDasharray="3,3" />
                      {visibleParams.map(p => {
                        const raw = hoverPoint[p.id];
                        const v = raw == null ? null : Number(raw);
                        if (v == null || !Number.isFinite(v)) return null;
                        const color = SERIES_COLORS[paramList.indexOf(p) % SERIES_COLORS.length];
                        return <circle key={p.id} cx={xOf(hoverIdx)} cy={yOf(v)} r={4} fill={color} stroke="#FFFFFF" strokeWidth={1.2} />;
                      })}
                      {(() => {
                        const visible = visibleParams.filter(p => hoverPoint[p.id] != null && Number.isFinite(Number(hoverPoint[p.id])));
                        const boxW = 210, boxH = 24 + visible.length * 16;
                        const bx = tooltipLeft ? xOf(hoverIdx) - boxW - 10 : xOf(hoverIdx) + 10;
                        const by = MT + 4;
                        return (
                          <g>
                            <rect x={bx} y={by} width={boxW} height={boxH} rx={6} fill="rgba(26,32,53,0.92)" />
                            <text x={bx + 10} y={by + 17} fontSize={12} fill="#FFFFFF" fontWeight={700}>{fmtAxisTime(pointMs(hoverPoint), durationMs)}</text>
                            {visible.map((p, i) => (
                              <text key={p.id} x={bx + 10} y={by + 34 + i * 16} fontSize={11.5} fill={SERIES_COLORS[paramList.indexOf(p) % SERIES_COLORS.length]}>
                                {p.label}: {Number(hoverPoint[p.id]).toFixed(2)}
                              </text>
                            ))}
                          </g>
                        );
                      })()}
                    </g>
                  )}
                </svg>
              </div>

              {/* Legend — names only (on request: Value/Min/Max/Average
                  dropped, hover the chart for live values instead) as a
                  compact wrap of colored toggle chips rather than a table,
                  so it costs minimal vertical space and leaves the rest for
                  the chart above. */}
              <div style={{
                background: T.panelBg, border: `1px solid ${T.border}`, borderRadius: 10, flexShrink: 0,
                padding: '8px 12px', display: 'flex', flexWrap: 'wrap', gap: 8, maxHeight: 92, overflowY: 'auto',
              }}>
                {paramList.map((p, idx) => {
                  const color = SERIES_COLORS[idx % SERIES_COLORS.length];
                  const isHidden = !!hidden[p.id];
                  return (
                    <label key={p.id} title={isHidden ? 'Click to show' : 'Click to hide'} style={{
                      display: 'flex', alignItems: 'center', gap: 6, padding: '5px 10px', borderRadius: 16,
                      cursor: 'pointer', userSelect: 'none', fontSize: 12, fontWeight: 600,
                      background: isHidden ? T.cardBg : `${color}18`,
                      border: `1.5px solid ${isHidden ? T.border : color}`,
                      color: isHidden ? T.textDim : T.textWh,
                    }}>
                      <input type="checkbox" checked={!isHidden} onChange={() => toggleHidden(p.id)} style={{ display: 'none' }} />
                      <span style={{ width: 10, height: 10, borderRadius: '50%', background: isHidden ? T.textDim : color, flexShrink: 0 }} />
                      {p.label}
                    </label>
                  );
                })}
                {paramList.length === 0 && (
                  <div style={{ fontSize: 12, color: T.textDim }}>No parameters configured for this trend.</div>
                )}
              </div>

              <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                <button onClick={() => shiftBy(-durationMs)} title="Back one full window" style={navBtnStyle()}>«</button>
                <button onClick={() => shiftBy(-durationMs / 2)} title="Step back" style={navBtnStyle()}>‹</button>
                <button onClick={() => setLive(l => !l)} title={live ? 'Pause' : 'Resume live'} style={navBtnStyle(true)}>{live ? '❚❚' : '▶'}</button>
                <button onClick={() => shiftBy(durationMs / 2)} disabled={live} title="Step forward" style={navBtnStyle(false, live)}>›</button>
                <button onClick={jumpToLive} title="Jump to latest" style={navBtnStyle()}>»</button>
                <button onClick={() => window.print()} title="Opens the browser's print dialog — choose 'Save as PDF' there" style={{
                  flex: 1.3, padding: '5px 0', fontSize: 11, fontWeight: 700, borderRadius: 5,
                  border: `1.5px solid ${T.border}`, fontFamily: 'inherit', background: T.cardBg, color: T.textLt, cursor: 'pointer',
                }}>⬇ PDF</button>
              </div>

              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', flexShrink: 0 }}>
                {trends.map(t => (
                  <button key={t.id} onClick={() => setActiveId(t.id)} style={{
                    flex: '1 0 auto', minWidth: 90, padding: '5px 0', fontSize: 11, fontWeight: 700, borderRadius: 5,
                    border: 'none', fontFamily: 'inherit', cursor: 'pointer',
                    background: t.id === activeId ? T.accent : T.cardHdr,
                    color: t.id === activeId ? '#FFFFFF' : T.textLt,
                  }}>{t.label}</button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      <div style={{
        background: T.panelBg, borderTop: `2px solid ${T.border}`,
        padding: '4px 20px', flexShrink: 0,
        display: 'flex', justifyContent: 'flex-end',
        boxShadow: '0 -2px 10px rgba(0,0,0,0.08)',
      }}>
        {onBack && (
          <button onClick={onBack} style={{
            padding: '4px 12px', fontSize: 10.5, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
            background: T.cardBg, border: `1.5px solid ${T.border}`, color: T.textLt, borderRadius: 5, marginRight: 'auto',
          }}>← Back</button>
        )}
      </div>
    </div>
  );
}

const zoomBtnStyle = {
  width: 22, height: 22, padding: 0, fontSize: 14, fontWeight: 700, borderRadius: 5, lineHeight: 1,
  border: `1.5px solid ${T.border}`, fontFamily: 'inherit', background: T.cardBg, color: T.textLt, cursor: 'pointer',
};

function navBtnStyle(isCenter = false, disabled = false) {
  return {
    flex: 1, padding: '5px 0', fontSize: 11, fontWeight: 700, borderRadius: 5,
    border: `1.5px solid ${T.border}`, fontFamily: 'inherit',
    background: isCenter ? T.accent : T.cardBg,
    color: disabled ? T.textDim : (isCenter ? '#FFFFFF' : T.textLt),
    cursor: disabled ? 'default' : 'pointer',
    opacity: disabled ? 0.5 : 1,
  };
}
