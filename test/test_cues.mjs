// Checks for js/cues.js on a figure whose keyframes are known.
// Run: node test/test_cues.mjs
import { cuesFor, cueWords, cueIndexAt, poseAt, turningKeys } from "../js/cues.js";

let fails = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) fails++;
};

// The studio's interpolation (linear here is enough: cues sit on keys).
const valueAt = (p, t) => {
  const ks = p.keys;
  if (!ks.length) return p.base.slice();
  if (t <= ks[0].t) return ks[0].v.slice();
  if (t >= ks[ks.length - 1].t) return ks[ks.length - 1].v.slice();
  const j = ks.findIndex((k) => k.t > t);
  const a = ks[j - 1];
  const b = ks[j];
  const u = (t - a.t) / (b.t - a.t);
  return a.v.map((v, d) => v + (b.v[d] - v) * u);
};
const K = (t, v) => ({ t, v: [v], i: "linear" });
const fig = (flip = false) => ({
  flip,
  props: { position: { base: [600, 700], keys: [K(10, 600), K(12, 600), K(14, 900)].map((k) => ({ ...k, v: [k.v[0], 700] })) }, rotation: { base: [0], keys: [] } },
  parts: [
    { id: "f", name: "Forearm", cut: true, props: { rotation: { base: [0], keys: [K(10, 0), K(11, 40), K(11.1, 41), K(12, -20), K(14, -20)] } } },
    { id: "h", name: "Head", cut: true, props: { rotation: { base: [0], keys: [K(10, 0), K(11, 3), K(12, -2)] } } },
  ],
});

const cues = cuesFor(fig(), { from: 10, to: 14 }, valueAt);
check("cues at the start, the raise, the drop and the walk", cues.map((c) => c.t).join(",") === "10,11.1,12,14", cues.map((c) => c.t).join(","));
check("keys 0.1 s apart make one cue", !cues.some((c) => c.t === 11));
check("the forearm's raise is 41° clockwise", cues[1].moves[0].name === "Forearm" && cues[1].moves[0].deg === 41 && cues[1].moves[0].turn === "cw");
check("the head's 3° nods are too small to cue", !cues.some((c) => c.moves.some((m) => m.name === "Head")));
check("the walk is a move across the cloth", cues[3].moves.some((m) => m.px === 300));
check("holds add up to the whole stretch", Math.abs(cues.reduce((s, c) => s + c.hold, 0) - 4) < 1e-9);
check("words read plainly", cueWords(cues[1]) === "Forearm ↻ 41°" && cueWords(cues[3]) === "Whole figure → 16% of the cloth", `${cueWords(cues[1])} | ${cueWords(cues[3])}`);

// Seen from behind the cloth the picture is mirrored: turns and walks go the other way. A flipped figure too.
const behind = cuesFor(fig(), { from: 10, to: 14, behind: true }, valueAt);
check("from behind the cloth the raise turns anticlockwise", behind[1].moves[0].turn === "ccw");
check("from behind the cloth the walk goes left", cueWords(behind[3]).includes("←"));
const flipped = cuesFor(fig(true), { from: 10, to: 14 }, valueAt);
check("a flipped figure's raise turns anticlockwise", flipped[1].moves[0].turn === "ccw");
const both = cuesFor(fig(true), { from: 10, to: 14, behind: true }, valueAt);
check("flipped and from behind cancel out", both[1].moves[0].turn === "cw");

// The lean is turned after the flip, as on the stage: a flipped figure leans the same way.
{
  const f = fig(true);
  f.props.rotation.keys = [K(12, 0), K(13, 15)]; // leans 15° in the second after the drop
  const c = cuesFor(f, { from: 10, to: 14 }, valueAt).find((q) => q.moves.some((m) => m.name === "Whole figure" && m.deg));
  check("a flipped figure's lean still turns clockwise", c && c.moves.find((m) => m.deg && m.name === "Whole figure").turn === "cw");
}

// A long run of keys 0.1 s apart along one swing is one move, not one cue per key; each turn back is a cue.
{
  const keys = [];
  for (let i = 0; i <= 30; i++) keys.push(K(10 + i / 10, 40 * Math.sin((Math.PI * i) / 10))); // two half swings a second
  check("turning keys of a swing are its ends and peaks", turningKeys(keys).join(",") === "10,10.5,11.5,12.5,13", turningKeys(keys).join(","));
  const f = { flip: false, props: { rotation: { base: [0], keys: [] } }, parts: [{ id: "a", name: "Arm", cut: true, props: { rotation: { base: [0], keys } } }] };
  const c = cuesFor(f, { from: 10, to: 13 }, valueAt);
  check("a 3 s swing gives a cue at each turn", c.map((q) => q.t).join(",") === "10,10.5,11.5,12.5,13", c.map((q) => q.t).join(","));
}

// Finding the cue now.
check("cue now at 11.5 s is the raise", cueIndexAt(cues, 11.5) === 1);
check("cue now at 12 s is the drop", cueIndexAt(cues, 12) === 2);
check("pose at 11.5 s is half way down", Math.abs(poseAt(fig(), 11.5, valueAt).parts.f - (41 + (-20 - 41) * (0.4 / 0.9))) < 1e-9);

console.log(fails ? `\n${fails} check(s) FAILED` : "\nAll checks passed");
process.exit(fails ? 1 : 0);
