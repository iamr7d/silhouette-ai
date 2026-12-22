// Cues for performing a figure by hand: the moments where its parts change course, read from its keyframes, with how
// far each part turns. Pure (the caller passes the studio's valueAt), tested in test/test_cues.mjs.
//
// Angles are shown as the person watching sees them. On the cloth a flipped figure turns its parts the other way, and
// a puppeteer behind the cloth sees the whole picture mirrored, so both flip the turn's direction.

// Where a curve changes course: its first and last keys and every key where it turns back (or starts or stops).
export function turningKeys(keys, dim = 0) {
  if (keys.length <= 2) return keys.map((k) => k.t);
  const out = [keys[0].t];
  for (let i = 1; i < keys.length - 1; i++) {
    const a = keys[i].v[dim] - keys[i - 1].v[dim];
    const b = keys[i + 1].v[dim] - keys[i].v[dim];
    if (Math.sign(a) !== Math.sign(b)) out.push(keys[i].t);
  }
  out.push(keys[keys.length - 1].t);
  return out;
}

// When the cue moments are: every turning point of every cut part, of the figure's lean and of its walk across the
// cloth, inside [from, to]. Moments within `merge` seconds of the first in a group are taken as one (the last).
function momentsOf(it, from, to, merge) {
  const ts = [from, to];
  for (const p of it.parts || []) if (p.cut && p.props && p.props.rotation) ts.push(...turningKeys(p.props.rotation.keys));
  if (it.props.rotation) ts.push(...turningKeys(it.props.rotation.keys));
  if (it.props.position) ts.push(...turningKeys(it.props.position.keys, 0));
  const sorted = [...new Set(ts.filter((t) => t >= from - 1e-9 && t <= to + 1e-9))].sort((a, b) => a - b);
  const out = [];
  let group = -Infinity;
  for (const t of sorted) {
    if (t - group < merge) out[out.length - 1] = t;
    else { out.push(t); group = t; }
  }
  if (out[0] !== from) out.unshift(from);
  return out;
}

// The pose at time t: each cut part's turn, the figure's lean, and where it stands across the cloth (in px of 1920).
export function poseAt(it, t, valueAt) {
  const parts = {};
  for (const p of it.parts || []) if (p.cut) parts[p.id] = p.props && p.props.rotation ? valueAt(p.props.rotation, t)[0] : 0;
  return {
    parts,
    lean: it.props.rotation ? valueAt(it.props.rotation, t)[0] : 0,
    x: it.props.position ? valueAt(it.props.position, t)[0] : 0,
  };
}

// The list of cues between `from` and `to`. A moment becomes a cue when some part has turned at least `minTurn`
// degrees, or the figure has moved at least `minMove` px across the cloth, since the last cue.
// Each cue: { t, hold (seconds until the next), pose, moves: [{ name, deg, turn: "cw" | "ccw" } or { name, px }] }.
export function cuesFor(it, { from, to, minTurn = 8, minMove = 40, merge = 0.3, behind = false } = {}, valueAt) {
  const sign = (it.flip ? -1 : 1) * (behind ? -1 : 1);
  const names = Object.fromEntries((it.parts || []).map((p) => [p.id, p.name]));
  const cues = [];
  let last = null;
  for (const t of momentsOf(it, from, to, merge)) {
    const pose = poseAt(it, t, valueAt);
    if (!last) {
      cues.push({ t, pose, moves: [], start: true });
      last = pose;
      continue;
    }
    const moves = [];
    for (const [id, a] of Object.entries(pose.parts)) {
      const d = a - last.parts[id];
      if (Math.abs(d) >= minTurn) moves.push({ name: names[id], deg: Math.round(Math.abs(d)), turn: d * sign > 0 ? "cw" : "ccw" });
    }
    const dl = pose.lean - last.lean;
    // the lean turns the figure after its flip (as on the stage), so only the side it is seen from changes it
    if (Math.abs(dl) >= minTurn) moves.push({ name: "Whole figure", deg: Math.round(Math.abs(dl)), turn: dl * (behind ? -1 : 1) > 0 ? "cw" : "ccw" });
    const dx = (pose.x - last.x) * (behind ? -1 : 1);
    if (Math.abs(dx) >= minMove) moves.push({ name: "Whole figure", px: Math.round(dx) });
    if (!moves.length) continue;
    moves.sort((a, b) => (b.deg || 0) - (a.deg || 0));
    cues.push({ t, pose, moves });
    last = pose;
  }
  cues.forEach((c, i) => { c.hold = (i + 1 < cues.length ? cues[i + 1].t : to) - c.t; });
  return cues;
}

// A cue in a few words, for the screen: "Forearm ↻ 40°, Head ↺ 12°" or "Whole figure → 20% of the cloth".
export function cueWords(cue, clothWidth = 1920) {
  if (cue.start) return "Start pose";
  return cue.moves.map((m) => (m.px != null
    ? `${m.name} ${m.px > 0 ? "→" : "←"} ${Math.round((Math.abs(m.px) / clothWidth) * 100)}% of the cloth`
    : `${m.name} ${m.turn === "cw" ? "↻" : "↺"} ${m.deg}°`)).join(", ");
}

// The cue now (the last one at or before t) and its index.
export function cueIndexAt(cues, t) {
  let i = 0;
  while (i + 1 < cues.length && cues[i + 1].t <= t + 1e-9) i++;
  return i;
}
