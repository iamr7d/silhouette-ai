// Checks for js/retarget.js on a synthetic stick figure whose angles are known exactly.
// Run: node test/test_retarget.mjs
import {
  LM, angleOf, wrapDeg, fillGaps, oneEuro, cleanTrack, facing, relativeCurve, reduceKeys, bindParts, retarget,
  applyToItem, motionRange, mergeKeys,
} from "../js/retarget.js";
import { FIGURES, fitFigure, fitInfo, drawnAngle, shownFacing } from "../js/rigfit.js";

let fails = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) fails++;
};
const rad = (d) => (d * Math.PI) / 180;
const W = 1280;
const H = 720;

// A side-on person facing right. Upper arm angle `ua(t)` and forearm angle `fa(t)` are screen angles in degrees,
// clockwise from pointing right. The hips walk right at `walk` px a second.
function person(t, { ua, fa, walk = 0, lean = 0, faceRight = true, scale = 1 }) {
  const hip = [400 + walk * t, 420];
  const torso = 180 * scale;
  const neck = [hip[0] + torso * Math.sin(rad(lean)), hip[1] - torso * Math.cos(rad(lean))];
  const off = (p, a, len) => [p[0] + len * Math.cos(rad(a)), p[1] + len * Math.sin(rad(a))];
  const pts = Array.from({ length: 33 }, () => [0, 0, 0]);
  const put = (i, p, v = 1) => { pts[i] = [p[0] / W, p[1] / H, v]; };
  const lSh = [neck[0] - 10, neck[1]];
  const rSh = [neck[0] + 10, neck[1]];
  put(LM.lShoulder, lSh);
  put(LM.rShoulder, rSh);
  put(LM.lHip, [hip[0] - 8, hip[1]]);
  put(LM.rHip, [hip[0] + 8, hip[1]]);
  put(LM.nose, [neck[0] + (faceRight ? 30 : -30), neck[1] - 40]);
  const lEl = off(lSh, ua, 90 * scale);
  put(LM.lElbow, lEl);
  put(LM.lWrist, off(lEl, fa, 80 * scale));
  // The right arm hangs still.
  const rEl = off(rSh, 90, 90 * scale);
  put(LM.rElbow, rEl);
  put(LM.rWrist, off(rEl, 90, 80 * scale));
  for (const i of [LM.lKnee, LM.rKnee, LM.lAnkle, LM.rAnkle]) put(i, [hip[0], hip[1] + 200]);
  return pts;
}

function track(fn, seconds = 4, fps = 25) {
  const frames = [];
  for (let i = 0; i <= seconds * fps; i++) {
    const t = i / fps;
    frames.push({ t, pts: fn(t) });
  }
  return { fps, w: W, h: H, frames };
}

// 1. Angles and wrapping.
check("angleOf: pointing down is +90 (clockwise, as CSS)", Math.abs(angleOf([0, 0], [0, 1]) - 90) < 1e-9);
check("wrapDeg folds 350 to -10", Math.abs(wrapDeg(350) + 10) < 1e-9);

// 2. Gap filling: a point missing for 0.2 s is filled on a straight line; one missing for 2 s is left missing.
{
  const fr = Array.from({ length: 51 }, (_, i) => ({ t: i / 25, pts: [[i, 0]] }));
  for (let i = 10; i < 15; i++) fr[i].pts[0] = null;
  for (let i = 20; i < 50; i++) fr[i].pts[0] = null;
  fillGaps(fr, 0.5);
  check("short gap filled on a line", fr[12].pts[0] && Math.abs(fr[12].pts[0][0] - 12) < 1e-9);
  check("long gap left missing", fr[30].pts[0] === null);
}

// 3. One Euro: a still, noisy point gets quieter; a jump is still followed.
{
  const times = Array.from({ length: 200 }, (_, i) => i / 25);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 6;
  const noisy = times.map(() => 100 + rnd());
  const s = oneEuro(noisy, times);
  const sd = (a) => Math.sqrt(a.reduce((q, v) => q + (v - 100) ** 2, 0) / a.length);
  check("One Euro cuts jitter on a still point", sd(s.slice(20)) < 0.6 * sd(noisy.slice(20)), `${sd(noisy).toFixed(2)} -> ${sd(s.slice(20)).toFixed(2)} px`);
  const step = times.map((t) => (t < 4 ? 0 : 100));
  const s2 = oneEuro(step, times);
  check("One Euro follows a jump within 0.4 s", s2[110] > 90, `${s2[110].toFixed(1)} at 0.4 s after`);
}

// 4. The arm swing is recovered: upper arm swings ±40° about straight down, forearm holds 20° more bend.
const swing = (t) => 90 + 40 * Math.sin(2 * Math.PI * 0.5 * t);
const clip = track((t) => person(t, { ua: swing(t), fa: swing(t) + 20, walk: 60 }));
const frames = cleanTrack(clip, { smooth: { minCutoff: 1e6, beta: 0 } }); // smoothing off: exact geometry
{
  const c = relativeCurve(frames, "upperArmL", 0);
  const err = Math.max(...c.map((v, i) => Math.abs(v - (swing(frames[i].t) - swing(0)))));
  check("upper arm turn recovered exactly", err < 0.01, `max error ${err.toFixed(4)}°`);
  check("facing right detected", facing(frames) === 1);
  const left = cleanTrack(track((t) => person(t, { ua: 90, fa: 90, faceRight: false })));
  check("facing left detected", facing(left) === -1);
  check("the swinging arm moves more than the still one", motionRange(frames, "armL") > 60 && motionRange(frames, "armR") < 1);
}

// 5. Unwrapping: an arm turning a full circle and more gives one smooth curve, not a jump at 180.
{
  const spin = cleanTrack(track((t) => person(t, { ua: 90 + 120 * t, fa: 90 + 120 * t }), 4), { smooth: { minCutoff: 1e6, beta: 0 } });
  const c = relativeCurve(spin, "upperArmL", 0);
  const jumps = c.slice(1).map((v, i) => Math.abs(v - c[i]));
  check("a 480° turn unwraps with no jump", Math.max(...jumps) < 10 && Math.abs(c[c.length - 1] - 480) < 0.5, `end ${c[c.length - 1].toFixed(1)}°`);
}

// 6. Key reduction keeps the curve within tolerance with far fewer keys.
{
  const t = Array.from({ length: 101 }, (_, i) => i / 25);
  const v = t.map((x) => [40 * Math.sin(2 * Math.PI * 0.5 * x)]);
  const k = reduceKeys(t, v, 1.5);
  let worst = 0;
  for (let i = 0; i < t.length; i++) {
    const j = k.findIndex((q) => q.t >= t[i]);
    const b = k[Math.max(j, 1)];
    const a = k[Math.max(j, 1) - 1];
    const u = (t[i] - a.t) / (b.t - a.t || 1);
    worst = Math.max(worst, Math.abs(a.v[0] + (b.v[0] - a.v[0]) * u - v[i][0]));
  }
  check("key reduction stays within 1.5°", worst <= 1.5 + 1e-9, `worst ${worst.toFixed(2)}°`);
  check("key reduction cuts 101 frames to under 30 keys", k.length < 30, `${k.length} keys`);
}

// 7. Binding parts by their names, and the whole retarget on an arm with an elbow and a head.
const parts = [
  { id: "arm", name: "Arm", stick: false, parent: null },
  { id: "fore", name: "Forearm", stick: true, parent: "arm" },
  { id: "head", name: "Head", stick: false, parent: null },
  { id: "tail", name: "Tail", stick: false, parent: null },
];
{
  const b = bindParts(parts, "L");
  check("parts bind to bones", b.arm === "upperArmL" && b.fore === "forearmL" && b.head === "head" && !b.tail, JSON.stringify(b));
}
const res = retarget(frames, parts, { side: "L", fps: 25 });
{
  const at = (keys, t) => {
    const j = keys.findIndex((k) => k.t >= t - 1e-9);
    if (j <= 0) return keys[0].v[0];
    const a = keys[j - 1];
    const b = keys[j];
    return a.v[0] + (b.v[0] - a.v[0]) * ((t - a.t) / (b.t - a.t));
  };
  let worst = 0;
  for (const f of frames) worst = Math.max(worst, Math.abs(at(res.parts.arm, f.t) - (swing(f.t) - swing(0))));
  check("arm keys follow the swing within 1.6° (tolerance plus rounding)", worst < 1.6, `worst ${worst.toFixed(2)}°`);
  const foreMax = Math.max(...res.parts.fore.map((k) => Math.abs(k.v[0])));
  check("forearm turns relative to the arm: a fixed bend gives ~0", foreMax < 0.2, `max ${foreMax.toFixed(2)}°`);
  check("keys are far fewer than frames", res.stats.keys < frames.length, `${res.stats.keys} keys for ${frames.length} frames x 3 curves`);
  const x0 = res.root.position[0].v[0];
  const x1 = res.root.position[res.root.position.length - 1].v[0];
  check("walking right moves the figure right", x1 - x0 > 100, `${(x1 - x0).toFixed(0)} px on the cloth`);
  check("the unbound part is reported", res.stats.unbound.includes("Tail"));
  check("key times sit on 25 fps frames", res.parts.arm.every((k) => Math.abs(k.t * 25 - Math.round(k.t * 25)) < 1e-9));
}

// 8. Limits: a 150° swing is held to ±90 and counted.
{
  const big = cleanTrack(track((t) => person(t, { ua: 90 + 150 * Math.sin(Math.PI * t), fa: 90 + 150 * Math.sin(Math.PI * t) })), { smooth: { minCutoff: 1e6, beta: 0 } });
  const r = retarget(big, parts.slice(0, 1), { side: "L" });
  const m = Math.max(...r.parts.arm.map((k) => Math.abs(k.v[0])));
  check("joint limit holds at 90°", m <= 90 + 1e-9 && r.stats.clipped > 0, `max ${m}°, ${r.stats.clipped} frames clipped`);
}

// 9. A mirrored figure stores negated angles, so it looks the same on screen.
{
  const r2 = retarget(frames, parts, { side: "L", flipFigure: true });
  const same = res.parts.arm.every((k, i) => Math.abs(k.v[0] + r2.parts.arm[i].v[0]) < 1e-9);
  check("flipped figure negates part angles", same);
}

// 10. Into a studio item and back through JSON (as a show file would).
{
  const it = {
    id: "item-x", kind: "puppet", name: "Test", parts: parts.map((p) => ({ ...p, cut: true, poly: [[0, 0], [10, 0], [10, 10]], pivot: [5, 5], props: { rotation: { base: [0], keys: [] } } })),
    props: { position: { base: [960, 648], keys: [] }, rotation: { base: [0], keys: [] } },
  };
  applyToItem(it, res, 2);
  const back = JSON.parse(JSON.stringify(it));
  const k = back.parts.find((p) => p.id === "arm").props.rotation.keys;
  check("keys land on the item, shifted to the clip start", k.length === res.parts.arm.length && Math.abs(k[0].t - 2) < 1e-9);
  check("root position keys land on the item", back.props.position.keys.length === res.root.position.length);
}

// 11. Keys outside the video's window survive: the show's own entrance and exit are kept.
{
  const prop = { base: [0, 0], keys: [{ t: 1, v: [0, 0], i: "ease" }, { t: 5, v: [5, 5], i: "ease" }, { t: 20, v: [9, 9], i: "ease" }] };
  mergeKeys(prop, [{ t: 0, v: [1, 1], i: "linear" }, { t: 4, v: [2, 2], i: "linear" }], 3);
  const ts = prop.keys.map((k) => k.t).join(",");
  check("merge keeps keys before and after the window, replaces those inside", ts === "1,3,7,20", ts);
}

// 12. Style B: a traditional figure gets its traced joints.
{
  const rama = { asset: "img:rama", flip: false, parts: [] };
  let n = 0;
  const made = fitFigure(rama, { makeId: () => `p${n++}` });
  const fore = made.find((p) => p.name === "Forearm");
  const upper = made.find((p) => p.name === "Upper arm");
  check("Rama gets upper arm, forearm and head", made.length === 3 && fore.parent === upper.id && fore.stick && !upper.stick);
  check("fitting twice cuts nothing twice", fitFigure(rama, { makeId: () => `q${n++}` }).length === 3 && rama.parts.length === 3);
  const up = drawnAngle(fore.pivot, fore.boneTo, FIGURES["img:rama"].aspect);
  check("Rama's forearm is drawn pointing up", Math.abs(up + 90) < 5, `${up.toFixed(1)}°`);
  check("panels are not cut", fitInfo({ asset: "img:sita" }).panel && fitFigure({ asset: "img:sita", parts: [] }).length === 0);
  check("Rama faces left, and right when flipped", shownFacing({ asset: "img:rama", flip: false }) === -1 && shownFacing({ asset: "img:rama", flip: true }) === 1);
  for (const [k, f] of Object.entries(FIGURES)) {
    if (f.panel) continue;
    const ok = Object.values(f.joints).every((j) => j.poly.every(([x, y]) => x >= 0 && x <= 100 && y >= 0 && y <= 100));
    check(`${k} outlines lie inside the image`, ok);
  }
}

// 13. Copy the pose: each fitted part's bone points where the person's does (within limits), flipped or not,
// and mirrored when the person faces the other way.
{
  const ua = (t) => 180 + 25 * Math.sin(2 * Math.PI * 0.5 * t); // upper arm out to the left, swinging
  const fa = (t) => -90 + 30 * Math.sin(2 * Math.PI * 0.7 * t); // forearm up, waving
  const clipL = cleanTrack(track((t) => person(t, { ua: ua(t), fa: fa(t), faceRight: false })), { smooth: { minCutoff: 1e6, beta: 0 } });
  const valueAt = (keys, t) => {
    const j = keys.findIndex((k) => k.t >= t - 1e-9);
    if (j <= 0) return keys[0].v[0];
    const a = keys[j - 1];
    const b = keys[j];
    return a.v[0] + (b.v[0] - a.v[0]) * ((t - a.t) / (b.t - a.t));
  };
  for (const flip of [false, true]) {
    const rama = { asset: "img:rama", flip, parts: [] };
    fitFigure(rama);
    const parts = rama.parts;
    const upper = parts.find((p) => p.name === "Upper arm");
    const fore = parts.find((p) => p.name === "Forearm");
    const r = retarget(clipL, parts, { side: "L", mode: "pose", flipFigure: flip, mirror: flip });
    const sign = flip ? -1 : 1;
    const want = (deg) => (flip ? 180 - deg : deg); // a flipped Rama faces right, so the person (facing left) is mirrored
    let worst = 0;
    for (const f of clipL) {
      const su = sign * valueAt(r.parts[upper.id], f.t);
      const sf = su + sign * valueAt(r.parts[fore.id], f.t);
      const du = drawnAngle(upper.pivot, upper.boneTo, upper.aspect, flip);
      const df = drawnAngle(fore.pivot, fore.boneTo, fore.aspect, flip);
      worst = Math.max(worst, Math.abs(wrapDeg(du + su - want(ua(f.t)))), Math.abs(wrapDeg(df + sf - want(fa(f.t)))));
    }
    check(`pose copied onto Rama${flip ? " (flipped, mirrored)" : ""}: bones point as the person's`, worst < 3.2, `worst ${worst.toFixed(2)}°, ${r.stats.clipped} clipped`);
  }
  // The head follows only its movement, held to its own small limit.
  const rama = { asset: "img:rama", flip: false, parts: [] };
  fitFigure(rama);
  const nod = cleanTrack(track((t) => {
    const p = person(t, { ua: 90, fa: 90, faceRight: false });
    p[LM.nose][1] += (60 * Math.sin(Math.PI * t)) / H; // a big nod
    return p;
  }));
  const r = retarget(nod, rama.parts, { side: "L", mode: "pose" });
  const head = rama.parts.find((p) => p.name === "Head");
  const m = Math.max(...r.parts[head.id].map((k) => Math.abs(k.v[0])));
  check("head nods within its 25° limit", m <= 25 + 1e-9 && m > 10, `max ${m}°`);
}

console.log(fails ? `\n${fails} check(s) FAILED` : "\nAll checks passed");
process.exit(fails ? 1 : 0);
