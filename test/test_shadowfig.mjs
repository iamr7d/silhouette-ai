// Checks for js/shadowfig.js (style A: your own shadow) on a drawn person whose joints are known.
// Run: node test/test_shadowfig.mjs
import { LM, cleanTrack, retarget, wrapDeg } from "../js/retarget.js";
import { cleanMask, distanceInside, boxOf, punchHoles, pickRestFrame, restScore, shadowFigure } from "../js/shadowfig.js";
import { buildCutFile } from "../js/fabricate.js";
import { drawnAngle } from "../js/rigfit.js";

let fails = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) fails++;
};
const rad = (d) => (d * Math.PI) / 180;
const W = 480;
const H = 640;

// A side-on person, facing right, as body points (pixels) and as a filled mask.
function person({ ua = 30, fa = 10, hair = false } = {}) {
  const hip = [240, 380];
  const neck = [240, 200];
  const off = (p, a, l) => [p[0] + l * Math.cos(rad(a)), p[1] + l * Math.sin(rad(a))];
  const pts = Array.from({ length: 33 }, () => null);
  pts[LM.lShoulder] = [235, 200];
  pts[LM.rShoulder] = [245, 200];
  pts[LM.lHip] = [235, 380];
  pts[LM.rHip] = [245, 380];
  pts[LM.nose] = [275, 150];
  pts[LM.lElbow] = off(pts[LM.lShoulder], ua, 95);
  pts[LM.lWrist] = off(pts[LM.lElbow], fa, 85);
  pts[LM.rElbow] = off(pts[LM.rShoulder], 95, 95);
  pts[LM.rWrist] = off(pts[LM.rElbow], 90, 85);
  pts[LM.lKnee] = [240, 480];
  pts[LM.rKnee] = [240, 480];
  pts[LM.lAnkle] = [240, 600];
  pts[LM.rAnkle] = [240, 600];
  const d = new Float32Array(W * H);
  const fill = (fn) => { for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (fn(x + 0.5, y + 0.5)) d[y * W + x] = 1; };
  const seg = (a, b, r) => (x, y) => {
    const vx = b[0] - a[0];
    const vy = b[1] - a[1];
    const u = Math.max(0, Math.min(1, ((x - a[0]) * vx + (y - a[1]) * vy) / (vx * vx + vy * vy)));
    return Math.hypot(x - (a[0] + vx * u), y - (a[1] + vy * u)) <= r;
  };
  fill(seg(neck, hip, 34)); // torso
  fill((x, y) => Math.hypot(x - 262, y - 150) <= 36); // head
  fill(seg([240, 180], [250, 205], 14)); // neck
  fill(seg(pts[LM.lShoulder], pts[LM.lElbow], 13)); // the followed arm
  fill(seg(pts[LM.lElbow], pts[LM.lWrist], 11));
  fill(seg(pts[LM.rShoulder], pts[LM.rElbow], 13)); // the other arm hangs by the body
  fill(seg(pts[LM.rElbow], pts[LM.rWrist], 11));
  fill(seg(hip, [240, 600], 24)); // legs
  if (hair) fill(seg([262, 150], [190, 80], 4)); // a lock of hair flying up and back from the head
  return { pts, mask: { w: W, h: H, d } };
}

// 1. Cleaning: a stray blob goes, a hole inside is filled.
{
  const { mask } = person();
  const m = { w: W, h: H, d: mask.d.slice() };
  for (let y = 20; y < 30; y++) for (let x = 20; x < 30; x++) m.d[y * W + x] = 1; // stray blob
  for (let y = 300; y < 306; y++) for (let x = 236; x < 242; x++) m.d[y * W + x] = 0; // hole in the torso
  const c = cleanMask(m);
  check("stray blob removed", c.d[25 * W + 25] === 0);
  check("hole in the body filled", c.d[303 * W + 238] === 1);
  const b = boxOf(c);
  check("box holds the whole person with a margin", b[1] < 114 && b[3] > 624 && b[1] >= 0, b.join(","));
}

// 2. Punching: every hole lies in leather, clear of the edge, and none overlap.
{
  const { mask } = person();
  const c = cleanMask(mask);
  const D = distanceInside(c);
  const holes = punchHoles(c, D, 600);
  const k = 600 / 900;
  const inside = holes.every(([x, y, r]) => D[Math.floor(y) * W + Math.floor(x)] >= r + 2 * k);
  let closest = Infinity;
  for (let i = 0; i < holes.length; i++) for (let j = i + 1; j < holes.length; j++) closest = Math.min(closest, Math.hypot(holes[i][0] - holes[j][0], holes[i][1] - holes[j][1]));
  check("holes punched", holes.length > 80, `${holes.length}`);
  check("every hole is inside the leather, clear of the edge", inside);
  check("no two holes touch", closest > 2 * 1.8 * k, `closest ${closest.toFixed(1)} px`);
}

// 3. The rest frame: the arm held out beats the arm hanging down.
{
  const down = person({ ua: 90, fa: 90 }).pts;
  const out = person({ ua: 10, fa: 0 }).pts;
  check("arm held out scores higher than hanging", restScore(out, "L") > restScore(down, "L") + 0.5, `${restScore(out, "L").toFixed(2)} vs ${restScore(down, "L").toFixed(2)}`);
  const frames = [down, down, out, down].map((pts, i) => ({ t: i / 25, pts }));
  check("the held-out frame is picked", pickRestFrame(frames, "L").index === 2);
  // Swinging fast through straight out (frame 2) loses to a moment held still a little lower (frames 5 to 7).
  const swing = [60, 35, 0, -35, -60, 20, 20, 20, 60].map((ua) => person({ ua, fa: ua }).pts);
  const sf = swing.map((pts, i) => ({ t: i / 25, pts }));
  check("a still moment beats a fast swing through the same place", [5, 6, 7].includes(pickRestFrame(sf, "L").index), `picked ${pickRestFrame(sf, "L").index}`);
}

// 4. The figure: joints where the body points are, and the cut file cuts it into whole pieces.
const { pts, mask } = person({ ua: 15, fa: 5 });
const fig = shadowFigure(mask, pts, "L");
let n = 0;
const { parts, hand } = fig.joints(() => `p${n++}`);
{
  const [x0, y0, x1, y1] = fig.box;
  const pct = (q) => [((q[0] - x0) / (x1 - x0)) * 100, ((q[1] - y0) / (y1 - y0)) * 100];
  const up = parts.find((p) => p.name === "Upper arm");
  const fo = parts.find((p) => p.name === "Forearm");
  const sh = pct(pts[LM.lShoulder]);
  check("upper arm turns at the shoulder", Math.hypot(up.pivot[0] - sh[0], up.pivot[1] - sh[1]) < 1e-9);
  check("forearm hangs from the upper arm and holds the stick", fo.parent === up.id && fo.stick && !up.stick);
  const drawn = drawnAngle(up.pivot, up.boneTo, up.aspect);
  check("upper arm drawn at the person's angle", Math.abs(wrapDeg(drawn - 15)) < 0.5, `${drawn.toFixed(2)}°`);
  check("hand is at the wrist", Math.hypot(hand[0] - pct(pts[LM.lWrist])[0], hand[1] - pct(pts[LM.lWrist])[1]) < 1e-9);
  const shape = { w: fig.crop.w, h: fig.crop.h, d: fig.crop.d };
  const it = { name: "Shadow", parts, hand };
  const r = buildCutFile(shape, it, { heightMM: 400, discMM: 16, holeMM: 3, stickMM: 4, minHoleMM: 0 });
  check("cut file: every piece holds together", r.pieces.every((p) => p.islands === 1), r.pieces.map((p) => `${p.name} ${p.islands}`).join(", "));
  check("cut file: four pieces", r.pieces.length === 4);
}

// 5. Performed: the figure made from the rest frame copies later poses (pose mode, drawn = rest).
{
  const frames = [];
  for (let i = 0; i <= 50; i++) {
    const t = i / 25;
    const p = person({ ua: 15 + 50 * Math.sin(Math.PI * t), fa: 5 + 70 * Math.sin(Math.PI * t) }).pts;
    frames.push({ t, pts: p.map((q) => (q ? [q[0] / W, q[1] / H, 1] : [0, 0, 0])) });
  }
  const clean = cleanTrack({ fps: 25, w: W, h: H, frames }, { smooth: { minCutoff: 1e6, beta: 0 } });
  const res = retarget(clean, parts, { side: "L", mode: "pose", rest: 0, moveGain: 0, leanGain: 0 });
  const up = parts.find((p) => p.name === "Upper arm");
  const at = (keys, t) => {
    const j = keys.findIndex((k) => k.t >= t - 1e-9);
    if (j <= 0) return keys[0].v[0];
    const a = keys[j - 1];
    const b = keys[j];
    return a.v[0] + (b.v[0] - a.v[0]) * ((t - a.t) / (b.t - a.t));
  };
  let worst = 0;
  for (const f of clean) worst = Math.max(worst, Math.abs(at(res.parts[up.id], f.t) - 50 * Math.sin(Math.PI * f.t)));
  check("upper arm turns as the person's does", worst < 2, `worst ${worst.toFixed(2)}°`);
}

// 6. Flying hair: the head piece cuts it off the body. Without a tie the body falls apart; with one it holds.
{
  const { pts, mask } = person({ ua: 15, fa: 5, hair: true });
  const fig = shadowFigure(mask, pts, "L");
  let k = 0;
  const { parts, hand } = fig.joints(() => `h${k++}`);
  const shape = { w: fig.crop.w, h: fig.crop.h, d: fig.crop.d };
  const o = { heightMM: 400, discMM: 16, holeMM: 3, stickMM: 4, minHoleMM: 0 };
  const loose = buildCutFile(shape, { name: "Hair", parts, hand }, { ...o, tieMM: 0 }).pieces;
  const tied = buildCutFile(shape, { name: "Hair", parts, hand }, { ...o, tieMM: 3 }).pieces;
  const body = (ps) => ps.find((p) => p.name === "Body");
  check("without a tie, the hair falls off the body", body(loose).islands === 2, `${body(loose).islands} islands`);
  check("with a 3 mm tie, every piece holds together", tied.every((p) => p.islands === 1), tied.map((p) => `${p.name} ${p.islands} (${p.ties} ties)`).join(", "));
}

console.log(fails ? `\n${fails} check(s) FAILED` : "\nAll checks passed");
process.exit(fails ? 1 : 0);
