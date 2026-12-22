// Video to puppet, the motion half: a person's body points from a video become keyframes for a jointed figure.
// Pure functions with no page or studio state, so they can be tested on their own (test/test_retarget.mjs).
//
// A track is what the pose step gives: { fps, w, h, frames: [{ t, pts: [[x, y, vis], ...33] }] }, with x and y in
// 0..1 of the video frame (MediaPipe Pose order). Angles here are in degrees on the screen, clockwise positive,
// which is how CSS rotate() turns a part.

export const LM = {
  nose: 0, lShoulder: 11, rShoulder: 12, lElbow: 13, rElbow: 14, lWrist: 15, rWrist: 16,
  lHip: 23, rHip: 24, lKnee: 25, rKnee: 26, lAnkle: 27, rAnkle: 28,
};

const deg = (r) => (r * 180) / Math.PI;
const clampN = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
// Screen angle of the direction a -> b (y grows downward, so clockwise is positive, as in CSS).
export const angleOf = (a, b) => deg(Math.atan2(b[1] - a[1], b[0] - a[0]));
// The difference b - a brought into -180..180.
export const wrapDeg = (d) => ((((d + 180) % 360) + 360) % 360) - 180;

// ── Cleaning ────────────────────────────────────────────
// Points in pixels of the video (so a square step is square), with poor points marked missing.
export function toPixels(track, minVis = 0.5) {
  return track.frames.map((f) => ({
    t: f.t,
    pts: f.pts.map(([x, y, v = 1]) => (v >= minVis ? [x * track.w, y * track.h] : null)),
  }));
}

// Short gaps (up to maxGap seconds) are filled by straight lines between the good points on either side.
export function fillGaps(frames, maxGap = 0.5) {
  const n = frames.length;
  if (!n) return frames;
  const count = frames[0].pts.length;
  for (let j = 0; j < count; j++) {
    let i = 0;
    while (i < n) {
      if (frames[i].pts[j]) { i++; continue; }
      let e = i;
      while (e < n && !frames[e].pts[j]) e++;
      const a = i - 1;
      if (a >= 0 && e < n && frames[e].t - frames[a].t <= maxGap) {
        const pa = frames[a].pts[j];
        const pb = frames[e].pts[j];
        for (let k = i; k < e; k++) {
          const u = (frames[k].t - frames[a].t) / (frames[e].t - frames[a].t);
          frames[k].pts[j] = [pa[0] + (pb[0] - pa[0]) * u, pa[1] + (pb[1] - pa[1]) * u];
        }
      }
      i = e;
    }
  }
  return frames;
}

// The One Euro filter (Casiez, Roussel and Vogel, CHI 2012): smooths jitter when a point is still and
// follows quickly when it moves.
export function oneEuro(values, times, { minCutoff = 1.2, beta = 0.01, dCutoff = 1 } = {}) {
  const alpha = (cut, dt) => 1 / (1 + 1 / (2 * Math.PI * cut * dt));
  const out = new Array(values.length);
  let x = null;
  let dx = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v == null) { out[i] = null; continue; }
    if (x == null) { x = v; out[i] = v; continue; }
    const dt = Math.max(1e-3, times[i] - times[i - 1]);
    const ad = alpha(dCutoff, dt);
    dx = ad * ((v - x) / dt) + (1 - ad) * dx;
    const a = alpha(minCutoff + beta * Math.abs(dx), dt);
    x = a * v + (1 - a) * x;
    out[i] = x;
  }
  return out;
}

export function smoothFrames(frames, opts) {
  if (!frames.length) return frames;
  const times = frames.map((f) => f.t);
  const count = frames[0].pts.length;
  for (let j = 0; j < count; j++) {
    for (let d = 0; d < 2; d++) {
      const s = oneEuro(frames.map((f) => (f.pts[j] ? f.pts[j][d] : null)), times, opts);
      frames.forEach((f, i) => { if (f.pts[j]) f.pts[j][d] = s[i]; });
    }
  }
  return frames;
}

export function cleanTrack(track, opts = {}) {
  return smoothFrames(fillGaps(toPixels(track, opts.minVis), opts.maxGap), opts.smooth);
}

// ── Reading the body ────────────────────────────────────
// Which way the person faces on screen: +1 to the right, -1 to the left, 0 square to the camera.
// From the nose against the middle of the shoulders, over all good frames.
export function facing(frames) {
  let sum = 0;
  let n = 0;
  for (const f of frames) {
    const { nose, lShoulder, rShoulder } = LM;
    const p = f.pts;
    if (!p[nose] || !p[lShoulder] || !p[rShoulder]) continue;
    const m = mid(p[lShoulder], p[rShoulder]);
    const width = Math.hypot(p[lShoulder][0] - p[rShoulder][0], p[lShoulder][1] - p[rShoulder][1]) || 1;
    sum += (p[nose][0] - m[0]) / width;
    n++;
  }
  const s = n ? sum / n : 0;
  return Math.abs(s) < 0.15 ? 0 : Math.sign(s);
}

// The body's size in pixels: shoulders to hips, which stays visible when the feet leave the frame.
export function torsoLength(p) {
  const { lShoulder, rShoulder, lHip, rHip } = LM;
  if (!p[lShoulder] || !p[rShoulder] || !p[lHip] || !p[rHip]) return null;
  const s = mid(p[lShoulder], p[rShoulder]);
  const h = mid(p[lHip], p[rHip]);
  return Math.hypot(s[0] - h[0], s[1] - h[1]);
}

// The bones a figure's parts can follow. `from` and `to` name points; a missing side falls back to the other.
export const BONES = {
  upperArmL: ["lShoulder", "lElbow"], forearmL: ["lElbow", "lWrist"], armL: ["lShoulder", "lWrist"],
  upperArmR: ["rShoulder", "rElbow"], forearmR: ["rElbow", "rWrist"], armR: ["rShoulder", "rWrist"],
  thighL: ["lHip", "lKnee"], shinL: ["lKnee", "lAnkle"], legL: ["lHip", "lAnkle"],
  thighR: ["rHip", "rKnee"], shinR: ["rKnee", "rAnkle"], legR: ["rHip", "rAnkle"],
  head: ["neck", "nose"], torso: ["hipMid", "neck"],
};

function point(p, name) {
  if (name === "neck") return p[LM.lShoulder] && p[LM.rShoulder] ? mid(p[LM.lShoulder], p[LM.rShoulder]) : null;
  if (name === "hipMid") return p[LM.lHip] && p[LM.rHip] ? mid(p[LM.lHip], p[LM.rHip]) : null;
  return p[LM[name]] || null;
}

export function boneAngle(p, bone) {
  const [a, b] = BONES[bone];
  const pa = point(p, a);
  const pb = point(p, b);
  return pa && pb ? angleOf(pa, pb) : null;
}

// How much an arm moves over the clip, to pick the more expressive one for a figure with a single arm.
export function motionRange(frames, bone) {
  const a = frames.map((f) => boneAngle(f.pts, bone)).filter((v) => v != null);
  if (a.length < 2) return 0;
  let lo = 0;
  let hi = 0;
  let acc = 0;
  for (let i = 1; i < a.length; i++) {
    acc += wrapDeg(a[i] - a[i - 1]);
    lo = Math.min(lo, acc);
    hi = Math.max(hi, acc);
  }
  return hi - lo;
}

// The rest frame: the first frame where the whole upper body is seen (the figure's parts are drawn at rest).
export function restIndex(frames) {
  const need = ["lShoulder", "rShoulder", "lHip", "rHip", "nose"].map((k) => LM[k]);
  const i = frames.findIndex((f) => need.every((j) => f.pts[j]));
  return i < 0 ? 0 : i;
}

// ── Curves ──────────────────────────────────────────────
// A bone's turn from its rest direction, unwrapped so it never jumps by 360, with missing frames left null.
export function relativeCurve(frames, bone, rest) {
  const a0 = boneAngle(frames[rest].pts, bone);
  const out = [];
  let prev = null;
  for (const f of frames) {
    const a = boneAngle(f.pts, bone);
    if (a == null || a0 == null) { out.push(null); continue; }
    let d = wrapDeg(a - a0);
    if (prev != null) d = prev + wrapDeg(d - prev);
    out.push(d);
    prev = d;
  }
  return out;
}

// Ramer, Douglas and Peucker on a time curve, measuring the error straight up and down (in the curve's own units),
// which is what a keyframe between two kept points would get wrong. Values may have several dimensions.
export function reduceKeys(times, values, tol) {
  const n = times.length;
  if (n <= 2) return times.map((t, i) => ({ t, v: values[i] }));
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let worst = -1;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const u = (times[i] - times[a]) / (times[b] - times[a] || 1);
      let err = 0;
      for (let d = 0; d < values[i].length; d++) {
        err = Math.max(err, Math.abs(values[a][d] + (values[b][d] - values[a][d]) * u - values[i][d]));
      }
      if (err > worst) { worst = err; at = i; }
    }
    if (worst > tol && at > 0) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push({ t: times[i], v: values[i] });
  return out;
}

// Snap key times to the studio's frames and drop duplicates.
function toKeys(reduced, fps, round = 10) {
  const out = [];
  for (const k of reduced) {
    const t = Math.round(k.t * fps) / fps;
    const v = k.v.map((x) => Math.round(x * round) / round);
    if (out.length && Math.abs(out[out.length - 1].t - t) < 1e-9) out[out.length - 1] = { t, v, i: "linear" };
    else out.push({ t, v, i: "linear" });
  }
  return out;
}

// Times and values with the missing frames dropped (a curve can start late or have holes).
function present(times, values) {
  const t = [];
  const v = [];
  values.forEach((x, i) => {
    if (x != null && x.every((y) => y != null && Number.isFinite(y))) { t.push(times[i]); v.push(x); }
  });
  return [t, v];
}

// The same frames seen in a mirror (x flipped), for a person facing the other way from the figure.
export function mirrorFrames(frames, width) {
  return frames.map((f) => ({ t: f.t, pts: f.pts.map((q) => (q ? [width - q[0], q[1]] : null)) }));
}

// A part's bone as drawn on the figure, as a screen angle (a fitted part carries its far end and image aspect).
function drawnOf(p, flip) {
  if (!p.boneTo) return null;
  let dx = (p.boneTo[0] - p.pivot[0]) * (p.aspect || 1);
  if (flip) dx = -dx;
  return (Math.atan2(p.boneTo[1] - p.pivot[1], dx) * 180) / Math.PI;
}

// ── The whole retarget ──────────────────────────────────
// Which bone each cut part follows. A part with a parent turns relative to it, so its curve is its own bone's turn
// minus its parent's. `side` is "L" or "R" (the video arm or leg to follow).
export function bindParts(parts, side) {
  const byId = Object.fromEntries(parts.map((p) => [p.id, p]));
  const bind = {};
  const otherSide = side === "L" ? "R" : "L";
  for (const p of parts) {
    if (p.bone) {
      bind[p.id] = p.bone === "head" || p.bone === "torso" ? p.bone : `${p.bone}${p.other ? otherSide : side}`;
      continue;
    }
    const name = (p.name || "").toLowerCase();
    const kids = parts.filter((q) => q.parent === p.id);
    let bone = null;
    if (/head|neck|face/.test(name)) bone = "head";
    else if (/forearm|lower arm|hand/.test(name) || (p.stick && p.parent && byId[p.parent])) bone = `forearm${side}`;
    else if (/arm/.test(name) || p.stick) bone = kids.length ? `upperArm${side}` : `arm${side}`;
    else if (/front leg|leg 1|leg$/.test(name)) bone = `leg${side}`;
    else if (/back leg|leg 2/.test(name)) bone = `leg${side === "L" ? "R" : "L"}`;
    else if (/shin|lower leg/.test(name)) bone = `shin${side}`;
    else if (/thigh/.test(name)) bone = `thigh${side}`;
    if (bone) bind[p.id] = bone;
  }
  return bind;
}

// Everything the studio needs for one figure, from one cleaned track:
//   { facingRight, side, rest, root: { position, rotation, depth }, parts: { [partId]: keys }, stats }
// `figureFrom` is where the figure stands on the 1920 × 1080 cloth at rest; `figureHeight` its height in those units.
export function retarget(frames, parts, opts = {}) {
  const {
    fps = 25, side: wantSide = "auto", limit = 90, leanGain = 0.5, leanLimit = 25, depthGain = 0,
    figureFrom = [960, 648], figureHeight = 594, moveGain = 1, flipFigure = false,
    tolAngle = 1.5, tolPos = 4, tolDepth = 2, mode = "movement", mirror = false, width = 0,
  } = opts;
  if (!frames.length) throw new Error("No frames to retarget");
  if (mirror) frames = mirrorFrames(frames, width || Math.max(...frames.flatMap((f) => f.pts.filter(Boolean).map((q) => q[0]))) * 1.02);
  const rest = opts.rest ?? restIndex(frames);
  const times = frames.map((f) => f.t);
  const t0 = times[0];
  const T = times.map((t) => t - t0);

  // The arm that moves more leads a single-armed figure, unless one is asked for.
  const side = wantSide !== "auto" ? wantSide
    : motionRange(frames, "armL") >= motionRange(frames, "armR") ? "L" : "R";

  // On the cloth, the figure faces the way the person does. A mirrored figure turns its parts the other way on
  // screen, so its stored angles are negated to look the same.
  const sign = flipFigure ? -1 : 1;

  const bind = bindParts(parts, side);
  const curves = {};
  for (const [id, bone] of Object.entries(bind)) curves[id] = relativeCurve(frames, bone, rest);

  const out = { side, rest, mode, mirrored: mirror, facing: facing(frames), parts: {}, root: {}, stats: { frames: frames.length, clipped: 0, keys: 0 } };
  // Each part's turn on the screen, frame by frame, after limits (its children turn from where it really is).
  const shown = {};
  const byId = Object.fromEntries(parts.map((p) => [p.id, p]));
  const order = [];
  const visit = (p) => {
    if (order.includes(p)) return;
    if (p.parent && byId[p.parent]) visit(byId[p.parent]);
    order.push(p);
  };
  parts.forEach(visit);
  for (const p of order) {
    if (!curves[p.id]) continue;
    const lim = p.limit ?? limit;
    const up = p.parent && shown[p.parent];
    const drawn = drawnOf(p, flipFigure);
    const absolute = mode === "pose" && drawn != null && !p.relative;
    let prev = null;
    const turn = frames.map((f, i) => {
      let want;
      if (absolute) {
        const a = boneAngle(f.pts, bind[p.id]);
        if (a == null) return null;
        want = wrapDeg(a - drawn); // the part's whole turn on the screen
      } else {
        if (curves[p.id][i] == null) return null;
        want = curves[p.id][i]; // its bone's turn since the rest frame
        if (p.parent && curves[p.parent]) {
          if (curves[p.parent][i] == null) return null;
          want = want - curves[p.parent][i] + (up && up[i] != null ? up[i] : 0);
        }
      }
      if (up && up[i] == null) return null;
      let rel = want - (up ? up[i] : 0);
      rel = prev == null ? wrapDeg(rel) : prev + wrapDeg(rel - prev);
      prev = rel;
      const c = clampN(rel, -lim, lim);
      if (c !== rel) out.stats.clipped++;
      return c;
    });
    shown[p.id] = turn.map((c, i) => (c == null ? null : c + (up ? up[i] : 0)));
    const vals = turn.map((c) => (c == null ? null : [sign * c]));
    const [tt, vv] = present(T, vals);
    out.parts[p.id] = toKeys(reduceKeys(tt, vv, tolAngle), fps);
    out.stats.keys += out.parts[p.id].length;
  }

  // The whole figure: the hips carry it across the cloth, the torso's lean tips it, its size toward the camera
  // takes it off the cloth toward the lamps.
  const L0 = torsoLength(frames[rest].pts);
  const hip0 = point(frames[rest].pts, "hipMid");
  if (L0 && hip0) {
    // A standing person is about 3.2 torso lengths tall; that height becomes the figure's height.
    const k = (figureHeight / (3.2 * L0)) * moveGain;
    const pos = frames.map((f) => {
      const h = point(f.pts, "hipMid");
      return h ? [figureFrom[0] + (h[0] - hip0[0]) * k, figureFrom[1] + (h[1] - hip0[1]) * k] : null;
    });
    const [tp, vp] = present(T, pos);
    out.root.position = toKeys(reduceKeys(tp, vp, tolPos), fps);
    const lean = relativeCurve(frames, "torso", rest).map((a) => (a == null ? null : [sign * clampN(a * leanGain, -leanLimit, leanLimit)]));
    const [tl, vl] = present(T, lean);
    out.root.rotation = toKeys(reduceKeys(tl, vl, tolAngle), fps);
    if (depthGain > 0) {
      const dep = frames.map((f) => {
        const L = torsoLength(f.pts);
        return L ? [clampN((L / L0 - 1) * 100 * depthGain, 0, 100)] : null;
      });
      const [td, vd] = present(T, dep);
      out.root.depth = toKeys(reduceKeys(td, vd, tolDepth), fps);
    }
    for (const v of Object.values(out.root)) out.stats.keys += v.length;
  }
  out.stats.unbound = parts.filter((p) => !bind[p.id]).map((p) => p.name);
  out.bind = bind;
  return out;
}

// Write a retarget onto a studio puppet item, starting at `start` seconds on the timeline. Only keys inside the
// video's time window are replaced: what the show already does before and after it stays as it was.
export function mergeKeys(prop, keys, start) {
  const shifted = keys.map((k) => ({ t: Math.round((k.t + start) * 1000) / 1000, v: k.v.slice(), i: k.i }));
  if (!shifted.length) return prop;
  const a = shifted[0].t;
  const b = shifted[shifted.length - 1].t;
  const kept = (prop.keys || []).filter((k) => k.t < a - 1e-6 || k.t > b + 1e-6);
  prop.keys = [...kept, ...shifted].sort((x, y) => x.t - y.t);
  return prop;
}

export function applyToItem(it, result, start = 0) {
  for (const part of it.parts || []) {
    const keys = result.parts[part.id];
    if (!keys) continue;
    part.props = part.props || {};
    part.props.rotation = mergeKeys(part.props.rotation || { base: [0], keys: [] }, keys, start);
  }
  for (const [name, keys] of Object.entries(result.root)) {
    if (!keys.length) continue;
    it.props[name] = mergeKeys(it.props[name] || { base: keys[0].v.slice(), keys: [] }, keys, start);
  }
  return it;
}
