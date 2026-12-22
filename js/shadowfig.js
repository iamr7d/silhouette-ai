// Video to puppet, style A: your own shadow becomes the figure. The person's outline at a calm frame of the video is
// cut as a leather figure, punched as a Tholpavakoothu figure is (rows of small holes inset along its edge, and a
// pattern inside), and jointed where the person's shoulder, elbow and neck are. Pure (no page), tested in
// test/test_shadowfig.mjs.
//
// Points are in pixels of the mask; a mask is { w, h, d } with d in 0..1 (or 0/1).

import { LM } from "./retarget.js";

const hyp = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

// ── Which frame becomes the figure ──────────────────────
// The best rest frame shows the followed arm held away from the body, so it can be cut whole: the upper arm well
// away from the torso line and the forearm not folded back onto it. Frames missing the upper body are skipped.
export function restScore(p, side) {
  const s = side === "L" ? "l" : "r";
  const sh = p[LM[`${s}Shoulder`]];
  const el = p[LM[`${s}Elbow`]];
  const wr = p[LM[`${s}Wrist`]];
  const need = [LM.lShoulder, LM.rShoulder, LM.lHip, LM.rHip, LM.nose];
  if (!sh || !el || !wr || need.some((j) => !p[j])) return -1;
  const neck = mid(p[LM.lShoulder], p[LM.rShoulder]);
  const hip = mid(p[LM.lHip], p[LM.rHip]);
  const down = [hip[0] - neck[0], hip[1] - neck[1]];
  const ua = [el[0] - sh[0], el[1] - sh[1]];
  const fa = [wr[0] - el[0], wr[1] - el[1]];
  const cos = (a, b) => (a[0] * b[0] + a[1] * b[1]) / ((Math.hypot(...a) * Math.hypot(...b)) || 1);
  const away = Math.sqrt(Math.max(0, 1 - cos(ua, down) ** 2)); // 1 when the upper arm stands out square from the body
  const straight = (1 + cos(ua, fa)) / 2; // 1 when the elbow is straight
  return away * (0.6 + 0.4 * straight);
}

// The arm must also be still there: a fast arm is blurred in the outline, and any lag between the body points and the
// outline would put the joints off the arm. Stillness = 1 / (1 + wrist speed in torso lengths per second / 2).
export function pickRestFrame(frames, side) {
  const s = side === "L" ? "l" : "r";
  const wr = LM[`${s}Wrist`];
  let best = -1;
  let at = 0;
  let held = 0;
  frames.forEach((f, i) => {
    const held0 = restScore(f.pts, side);
    if (held0 <= 0) return;
    const a = frames[Math.max(0, i - 1)];
    const b = frames[Math.min(frames.length - 1, i + 1)];
    const dt = b.t - a.t;
    let still = 1;
    if (dt > 0 && a.pts[wr] && b.pts[wr]) {
      const torso = hyp(mid(f.pts[LM.lShoulder], f.pts[LM.rShoulder]), mid(f.pts[LM.lHip], f.pts[LM.rHip])) || 1;
      still = 1 / (1 + hyp(a.pts[wr], b.pts[wr]) / dt / torso / 2);
    }
    const score = held0 * still;
    if (score > best + 1e-9) { best = score; at = i; held = held0; }
  });
  return { index: at, score: best, held };
}

// ── The outline ─────────────────────────────────────────
// The person: mask above 0.5, only the largest connected shape, small holes inside filled.
export function cleanMask(m) {
  const { w, h } = m;
  const on = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) on[i] = m.d[i] > 0.5 ? 1 : 0;
  const label = new Int32Array(w * h);
  let best = 0;
  let bestSize = 0;
  let next = 1;
  const stack = [];
  for (let i = 0; i < w * h; i++) {
    if (!on[i] || label[i]) continue;
    let size = 0;
    label[i] = next;
    stack.push(i);
    while (stack.length) {
      const j = stack.pop();
      size++;
      const x = j % w;
      const y = (j / w) | 0;
      for (const k of [x > 0 ? j - 1 : -1, x < w - 1 ? j + 1 : -1, y > 0 ? j - w : -1, y < h - 1 ? j + w : -1]) {
        if (k >= 0 && on[k] && !label[k]) { label[k] = next; stack.push(k); }
      }
    }
    if (size > bestSize) { bestSize = size; best = next; }
    next++;
  }
  const d = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) d[i] = label[i] === best && best ? 1 : 0;
  // fill holes: whatever outside cannot be reached from the border is inside
  const seen = new Uint8Array(w * h);
  for (let x = 0; x < w; x++) for (const y of [0, h - 1]) if (!d[y * w + x] && !seen[y * w + x]) { seen[y * w + x] = 1; stack.push(y * w + x); }
  for (let y = 0; y < h; y++) for (const x of [0, w - 1]) if (!d[y * w + x] && !seen[y * w + x]) { seen[y * w + x] = 1; stack.push(y * w + x); }
  while (stack.length) {
    const j = stack.pop();
    const x = j % w;
    const y = (j / w) | 0;
    for (const k of [x > 0 ? j - 1 : -1, x < w - 1 ? j + 1 : -1, y > 0 ? j - w : -1, y < h - 1 ? j + w : -1]) {
      if (k >= 0 && !d[k] && !seen[k]) { seen[k] = 1; stack.push(k); }
    }
  }
  for (let i = 0; i < w * h; i++) if (!d[i] && !seen[i]) d[i] = 1;
  return { w, h, d, size: bestSize };
}

// Distance from each inside pixel to the nearest outside one (chamfer 3-4, in pixels).
export function distanceInside(m) {
  const { w, h, d } = m;
  const INF = 1e9;
  const D = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) D[i] = d[i] ? INF : 0;
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : D[y * w + x]);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!D[i]) continue;
      D[i] = Math.min(D[i], at(x - 1, y) + 3, at(x, y - 1) + 3, at(x - 1, y - 1) + 4, at(x + 1, y - 1) + 4);
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (!D[i]) continue;
      D[i] = Math.min(D[i], at(x + 1, y) + 3, at(x, y + 1) + 3, at(x + 1, y + 1) + 4, at(x - 1, y + 1) + 4);
    }
  }
  for (let i = 0; i < w * h; i++) D[i] /= 3;
  return D;
}

// The box round the shape, with a margin, as [x0, y0, x1, y1].
export function boxOf(m, margin = 0.04) {
  let x0 = m.w;
  let y0 = m.h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < m.h; y++) {
    for (let x = 0; x < m.w; x++) {
      if (!m.d[y * m.w + x]) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  const pad = Math.round(margin * Math.max(x1 - x0, y1 - y0));
  return [Math.max(0, x0 - pad), Math.max(0, y0 - pad), Math.min(m.w, x1 + 1 + pad), Math.min(m.h, y1 + 1 + pad)];
}

// ── Punching ────────────────────────────────────────────
// Holes as [x, y, r] in mask pixels, scaled to the figure's height (sizes as tools/punch_puppets.py, set for 900 px):
// two rows inset along the edge, and a diamond lattice of smaller holes well inside.
export function punchHoles(m, D, figureHeightPx) {
  const k = figureHeightPx / 900;
  const holes = [];
  const grid = new Map();
  const cell = 5.2 * k;
  const free = (x, y, gap) => {
    const cx = Math.floor(x / cell);
    const cy = Math.floor(y / cell);
    const reach = Math.ceil(gap / cell);
    for (let i = -reach; i <= reach; i++) {
      for (let j = -reach; j <= reach; j++) {
        for (const [qx, qy] of grid.get(`${cx + i},${cy + j}`) || []) if ((qx - x) ** 2 + (qy - y) ** 2 < gap * gap) return false;
      }
    }
    return true;
  };
  const take = (x, y, r, gap) => {
    if (!free(x, y, gap)) return;
    const key = `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push([x, y]);
    holes.push([x, y, r]);
  };
  const { w, h } = m;
  // edge rows: pixels at the inset distance, taken with even spacing
  for (const [inset, gap] of [[6.5 * k, 7.5 * k], [13 * k, 9 * k]]) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const v = D[y * w + x];
        if (Math.abs(v - inset) < 0.5) take(x + 0.5, y + 0.5, 1.8 * k, gap);
      }
    }
  }
  // inside: a diamond lattice where the leather is wide enough
  const step = 14 * k;
  for (let row = 0, y = step / 2; y < h; y += step * 0.866, row++) {
    for (let x = (row % 2 ? step / 2 : 0) + step / 2; x < w; x += step) {
      const v = D[Math.floor(y) * w + Math.floor(x)];
      if (v >= 20 * k) take(x, y, 1.5 * k, 8 * k);
    }
  }
  return holes;
}

// ── Joints ──────────────────────────────────────────────
// A strip along a bone from a to b (in %), `half` wide on each side, starting at the joint (so the cut runs through
// it, and the body keeps leather round the joint) and running `over` past the end.
function stripPct(a, b, half, over) {
  const len = hyp(a, b) || 1;
  const d = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  const n = [-d[1], d[0]];
  const e = [b[0] + d[0] * over, b[1] + d[1] * over];
  const P = (p, s) => [p[0] + n[0] * s, p[1] + n[1] * s];
  return [P(a, half), P(e, half * 1.05), P(e, -half * 1.05), P(a, -half)];
}

// The figure's parts from the rest frame's body points (pixels of the mask) inside the crop box: the followed arm's
// upper arm and forearm, and the head. Outlines, pivots and bone ends are in % of the crop, in the studio's rig
// format, with the fields retarget's pose mode uses. `makeId` gives each part its id.
export function jointsFor(p, side, box, makeId) {
  const [x0, y0, x1, y1] = box;
  const W = x1 - x0;
  const H = y1 - y0;
  const pct = (q) => [((q[0] - x0) / W) * 100, ((q[1] - y0) / H) * 100];
  const s = side === "L" ? "l" : "r";
  const sh = pct(p[LM[`${s}Shoulder`]]);
  const el = pct(p[LM[`${s}Elbow`]]);
  const wr = pct(p[LM[`${s}Wrist`]]);
  const nose = pct(p[LM.nose]);
  const neck = pct(mid(p[LM.lShoulder], p[LM.rShoulder]));
  const aspect = W / H;
  // widths in % of the crop height, turned into x and y % (a % of width is longer than a % of height when W < H)
  const torso = hyp(p[LM.lShoulder], p[LM.lHip]) / H * 100;
  const upHalf = 0.17 * torso;
  const foreHalf = 0.15 * torso;
  const sq = (poly) => poly.map(([x, y]) => [x, y]); // already in % of each axis
  // strips are built in a square space (x scaled by aspect), then brought back
  const toSq = ([x, y]) => [x * aspect, y];
  const fromSq = ([x, y]) => [x / aspect, y];
  const strip = (a, b, half, over) => stripPct(toSq(a), toSq(b), half, over).map(fromSq);
  const headPivot = [neck[0] + (nose[0] - neck[0]) * 0.3, neck[1] + (nose[1] - neck[1]) * 0.3];
  const headR = hyp(toSq(headPivot), toSq(nose)) * 1.15;
  const headC = toSq([(headPivot[0] + nose[0] * 2) / 3, (headPivot[1] + nose[1] * 2) / 3]);
  const head = Array.from({ length: 20 }, (_, i) => {
    const a = (i / 20) * 2 * Math.PI;
    return fromSq([headC[0] + Math.cos(a) * headR, headC[1] + Math.sin(a) * headR]);
  });
  const clampPoly = (poly) => poly.map(([x, y]) => [Math.min(100, Math.max(0, x)), Math.min(100, Math.max(0, y))]);
  const upper = {
    id: makeId(), name: "Upper arm", cut: true, poly: clampPoly(sq(strip(sh, el, upHalf, upHalf * 0.6))), pivot: sh, parent: null, stick: false,
    props: { rotation: { base: [0], keys: [] } }, bone: "upperArm", boneTo: el, aspect, other: false, relative: false, limit: null,
  };
  const fore = {
    id: makeId(), name: "Forearm", cut: true, poly: clampPoly(sq(strip(el, wr, foreHalf, foreHalf * 2.2))), pivot: el, parent: upper.id, stick: true,
    props: { rotation: { base: [0], keys: [] } }, bone: "forearm", boneTo: wr, aspect, other: false, relative: false, limit: null,
  };
  const headPart = {
    id: makeId(), name: "Head", cut: true, poly: clampPoly(head), pivot: headPivot, parent: null, stick: false,
    props: { rotation: { base: [0], keys: [] } }, bone: "head", boneTo: nose, aspect, other: false, relative: true, limit: 25,
  };
  return { parts: [upper, fore, headPart], hand: wr };
}

// Everything for the figure image: the crop box, the leather (1 inside) and its holes, in crop pixels.
export function shadowFigure(mask, pts, side) {
  const clean = cleanMask(mask);
  const box = boxOf(clean);
  const [x0, y0, x1, y1] = box;
  const w = x1 - x0;
  const h = y1 - y0;
  const crop = { w, h, d: new Uint8Array(w * h) };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) crop.d[y * w + x] = clean.d[(y + y0) * clean.w + x + x0];
  const D = distanceInside(crop);
  const holes = punchHoles(crop, D, h);
  return { box, crop, holes, joints: (makeId) => jointsFor(pts, side, box, makeId) };
}
