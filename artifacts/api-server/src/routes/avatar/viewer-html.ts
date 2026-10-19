/**
 * Viewer page HTML generation.
 * Only imports adaptive-quality.ts (pure TS, no server deps) so the
 * driving-directions test suite can import this module directly without
 * pulling in Express, WebSocket, or any other server dependency.
 */
import {
  QUALITY,
  SLOW_TRIGGER,
  FAST_TRIGGER,
  THROTTLE_GATE_SOURCE,
  CHROMA_KEY_SOURCE,
  STEP_DOWN_SOURCE,
} from "./adaptive-quality.js";
import { QUALITY_LABELS } from "./quality-badge.js";

const IDLE_LOOP_URL =
  "https://files2.heygen.ai/avatar/v3/fe78bf59639d4eb2ade0cde74cee984b_55790/preview_talk_1.webp";

/** Safely embed a server-side value as a JS literal in an inline script. */
export function safe(v: string): string {
  return JSON.stringify(v)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/'/g, "\\u0027");
}

// ---------------------------------------------------------------------------
// Single source of truth for chroma-panel constants.
// Both the viewer HTML and the test suite import from here, so a rename of an
// element ID, storage key, or default value is caught automatically by tests.
// ---------------------------------------------------------------------------

/** Default slider values shown when localStorage has no saved calibration. */
export const CHROMA_DEFAULTS = {
  /** Threshold range-input value (0–200). */
  thresh: 90,
  /** Ratio range-input raw value (100–250); displayed as raw/100. */
  ratioRaw: 135,
  /** Human-readable ratio string shown in the label span. */
  ratioLabel: "1.35",
} as const;

/** DOM element IDs used by the chroma panel markup and init script. */
export const CHROMA_IDS = {
  btn: "chroma-btn",
  panel: "chroma-panel",
  threshInput: "thresh",
  threshLabel: "thresh-val",
  ratioInput: "ratio",
  ratioLabel: "ratio-val",
} as const;

/** localStorage key names used by the chroma IIFE. */
export const CHROMA_KEYS = {
  thresh: (avatarId: string) =>
    avatarId ? `chroma-thresh-${avatarId}` : "chroma-thresh",
  ratio: (avatarId: string) =>
    avatarId ? `chroma-ratio-${avatarId}` : "chroma-ratio",
} as const;

// ---------------------------------------------------------------------------
// Full viewer page
// ---------------------------------------------------------------------------

export function renderViewerHtml(opts: {
  url: string;
  token: string;
  avatarId: string;
}): string {
  const { url, token, avatarId } = opts;
  const { thresh, ratioRaw, ratioLabel } = CHROMA_DEFAULTS;
  const ids = CHROMA_IDS;

  return `<!doctype html>
<html><head><meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  html,body{margin:0;padding:0;background:#000;height:100%;overflow:hidden}
  video{width:100%;height:100%;object-fit:cover;display:block}
  canvas{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block;
    opacity:0;transition:opacity .5s ease}
  #idle{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;
    transition:opacity .5s ease}
  #status{position:absolute;inset:0;display:none;align-items:center;justify-content:center;
    color:#666;font:12px monospace;text-align:center;padding:8px}
  #${ids.btn}{position:absolute;top:8px;right:8px;z-index:10;background:rgba(0,0,0,.55);
    border:1px solid rgba(255,255,255,.18);color:#ccc;font:13px/1 monospace;
    border-radius:6px;padding:4px 7px;cursor:pointer;user-select:none;touch-action:manipulation}
  #${ids.panel}{position:absolute;top:34px;right:8px;z-index:10;background:rgba(0,0,0,.72);
    border:1px solid rgba(255,255,255,.18);border-radius:8px;padding:10px 12px;
    color:#ddd;font:11px/1.6 monospace;min-width:170px;display:none}
  #${ids.panel} label{display:flex;flex-direction:column;gap:2px;margin-bottom:8px}
  #${ids.panel} label:last-child{margin-bottom:0}
  #${ids.panel} span{display:flex;justify-content:space-between}
  #${ids.panel} input[type=range]{width:100%;accent-color:#4c8;cursor:pointer}
  #quality-badge{position:absolute;bottom:8px;left:8px;z-index:10;
    background:rgba(0,0,0,.55);border:1px solid rgba(255,180,0,.35);
    color:rgba(255,180,0,.85);font:10px/1 monospace;border-radius:4px;
    padding:3px 6px;letter-spacing:.04em;pointer-events:none;
    opacity:0;transition:opacity .4s ease}
  #quality-badge.visible{opacity:1}
</style></head>
<body>
<img id="idle" src="${IDLE_LOOP_URL}" alt="">
<div id="status">summoning your abuser...</div>
<div id="quality-badge">▼ low quality</div>
<button id="${ids.btn}" title="Green-screen settings">⚙ key</button>
<div id="${ids.panel}">
  <label>
    <span><span>Threshold</span><span id="${ids.threshLabel}">${thresh}</span></span>
    <input id="${ids.threshInput}" type="range" min="0" max="200" value="${thresh}">
  </label>
  <label>
    <span><span>Ratio</span><span id="${ids.ratioLabel}">${ratioLabel}</span></span>
    <input id="${ids.ratioInput}" type="range" min="100" max="250" value="${ratioRaw}">
  </label>
</div>
<script src="https://cdn.jsdelivr.net/npm/livekit-client@2/dist/livekit-client.umd.min.js"></script>
<script>
// Chroma-key controls — collapsible panel with per-avatar localStorage persistence.
(function () {
  const avatarId = ${safe(avatarId)};
  // Keys are namespaced by avatar ID so each face remembers her own calibration.
  // Fall back to the global key (no suffix) when no avatarId is present, so the
  // viewer still works if opened directly without a session.
  const tKey = avatarId ? ('chroma-thresh-' + avatarId) : 'chroma-thresh';
  const rKey = avatarId ? ('chroma-ratio-' + avatarId) : 'chroma-ratio';

  const btn   = document.getElementById('${ids.btn}');
  const panel = document.getElementById('${ids.panel}');
  const tIn   = document.getElementById('${ids.threshInput}');
  const tVal  = document.getElementById('${ids.threshLabel}');
  const rIn   = document.getElementById('${ids.ratioInput}');
  const rVal  = document.getElementById('${ids.ratioLabel}');

  // Load saved calibration for this avatar (or keep the HTML defaults).
  try {
    const savedT = localStorage.getItem(tKey);
    const savedR = localStorage.getItem(rKey);
    if (savedT !== null) { tIn.value = savedT; tVal.textContent = savedT; }
    if (savedR !== null) { rIn.value = savedR; rVal.textContent = (Number(savedR) / 100).toFixed(2); }
  } catch (_) { /* localStorage blocked (e.g. private mode) — silently continue */ }

  btn.addEventListener('click', () => {
    panel.style.display = panel.style.display === 'block' ? 'none' : 'block';
  });
  tIn.addEventListener('input', () => {
    tVal.textContent = tIn.value;
    try { localStorage.setItem(tKey, tIn.value); } catch (_) {}
  });
  rIn.addEventListener('input', () => {
    rVal.textContent = (rIn.value / 100).toFixed(2);
    try { localStorage.setItem(rKey, rIn.value); } catch (_) {}
  });
})();

(async () => {
  const status = document.getElementById('status');
  // The avatar is streamed over a green screen; key it out and let the
  // page's black background show through so she blends into the app.
  let stopped = false;
  // Single active keyed-render instance; remounting (track resubscribe on
  // reconnect) tears down the previous video/canvas/RAF loop first.
  let current = null;
  function mountKeyed(videoEl) {
    if (current) {
      current.dead = true;
      current.video.remove();
      current.canvas.remove();
    }
    videoEl.muted = true;
    videoEl.playsInline = true;
    videoEl.style.display = 'none';
    document.body.appendChild(videoEl);
    const canvas = document.createElement('canvas');
    document.body.appendChild(canvas);
    const inst = { dead: false, shown: false, video: videoEl, canvas };
    current = inst;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    // ⚠ Injected from adaptive-quality.ts — do not hard-code these values here.
    const QUALITY = ${JSON.stringify(QUALITY)};
    let qLevel = 0;
    let dynMaxW = QUALITY[0].maxW;
    let dynFrameMs = QUALITY[0].frameMs;
    const qualityBadge = document.getElementById('quality-badge');
    // Explicitly reset badge to tier 0 on every fresh mount so a stale
    // .visible class from a previous stream never bleeds through.
    if (qualityBadge) qualityBadge.classList.remove('visible');
    // ⚠ Injected from quality-badge.ts — do not hard-code these strings here.
    const QUALITY_LABELS = ${JSON.stringify(QUALITY_LABELS)};
    function setQLevel(n) {
      qLevel = n;
      dynMaxW = QUALITY[n].maxW;
      dynFrameMs = QUALITY[n].frameMs;
      if (qualityBadge) {
        if (n > 0) {
          qualityBadge.textContent = QUALITY_LABELS[n] || ('tier ' + n);
          qualityBadge.classList.add('visible');
        } else {
          qualityBadge.classList.remove('visible');
        }
      }
    }
    // ⚠ Injected from adaptive-quality.ts — do not hard-code these values here.
    const SLOW_TRIGGER = ${SLOW_TRIGGER};
    const FAST_TRIGGER = ${FAST_TRIGGER};
    // ⚠ Inlined verbatim from STEP_DOWN_SOURCE in adaptive-quality.ts.
    // Do NOT edit this block manually — change STEP_DOWN_SOURCE instead
    // so the unit tests that eval the canonical string stay in sync.
    ${STEP_DOWN_SOURCE}
    // ⚠ Inlined verbatim from THROTTLE_GATE_SOURCE in adaptive-quality.ts.
    // Do NOT edit this block manually — change THROTTLE_GATE_SOURCE instead
    // so the unit tests that eval the canonical string stay in sync.
    ${THROTTLE_GATE_SOURCE}
    // ⚠ Inlined verbatim from CHROMA_KEY_SOURCE in adaptive-quality.ts.
    // Do NOT edit this block manually — change CHROMA_KEY_SOURCE instead
    // so the unit tests that eval the canonical string stay in sync.
    ${CHROMA_KEY_SOURCE}
    function draw(now) {
      if (stopped || inst.dead) return;
      if (!throttleShouldDraw(now)) { requestAnimationFrame(draw); return; }

      if (videoEl.videoWidth > 0) {
        const t0 = performance.now();
        const scale = Math.min(1, dynMaxW / videoEl.videoWidth);
        const w = Math.round(videoEl.videoWidth * scale);
        const h = Math.round(videoEl.videoHeight * scale);
        if (canvas.width !== w) { canvas.width = w; canvas.height = h; }
        ctx.drawImage(videoEl, 0, 0, w, h);
        if (!inst.shown) {
          inst.shown = true;
          // first real frame: crossfade idle loop -> live feed
          canvas.style.opacity = '1';
          const idle = document.getElementById('idle');
          if (idle) { idle.style.opacity = '0'; setTimeout(() => idle.remove(), 600); }
        }
        const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const d = frame.data;
        // Read live slider values; fall back to defaults if controls absent.
        const threshEl = document.getElementById('${ids.threshInput}');
        const ratioEl  = document.getElementById('${ids.ratioInput}');
        const gThresh = threshEl ? Number(threshEl.value) : ${thresh};
        const gRatio  = ratioEl  ? Number(ratioEl.value) / 100 : ${thresh / 100};
        chromaKeyFrame(d, gThresh, gRatio);
        ctx.putImageData(frame, 0, 0);
        // Measure actual pixel-work time and adapt quality tier accordingly.
        const elapsed = performance.now() - t0;
        adaptOnFrame(elapsed);
      }
      requestAnimationFrame(draw);
    }
    videoEl.play().catch(() => {});
    requestAnimationFrame(draw);
  }
  try {
    // adaptiveStream would pause video for the hidden <video> element we
    // sample from (the user sees the chroma-keyed <canvas> instead).
    const room = new LivekitClient.Room({ adaptiveStream: false });
    room.on(LivekitClient.RoomEvent.TrackSubscribed, (track) => {
      const el = track.attach();
      if (track.kind === 'video') {
        mountKeyed(el);
        status.style.display = 'none';
      } else {
        el.muted = false;
        document.body.appendChild(el);
        el.play().catch(() => {});
      }
    });
    room.on(LivekitClient.RoomEvent.TrackUnsubscribed, (track) => {
      if (track.kind === 'video' && current) {
        current.dead = true;
        current.video.remove();
        current.canvas.remove();
        current = null;
        const qb = document.getElementById('quality-badge');
        if (qb) qb.classList.remove('visible');
      }
      track.detach().forEach((el) => el.remove());
    });
    room.on(LivekitClient.RoomEvent.Disconnected, () => {
      stopped = true; // halt the keying loop
      const qb = document.getElementById('quality-badge');
      if (qb) qb.classList.remove('visible');
      status.style.display = 'flex';
      status.textContent = 'she left. probably your fault.';
    });
    await room.connect(${safe(url)}, ${safe(token)});
  } catch (e) {
    status.style.display = 'flex';
    status.textContent = 'avatar failed: ' + e.message;
  }
})();
</script>
</body></html>`;
}
