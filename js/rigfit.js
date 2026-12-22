// Video to puppet, style B: keep a traditional figure and give it the joints its leather really has, so motion from a
// video can be laid onto it. Pure data and functions (no page), tested in test/test_retarget.mjs.
//
// Outlines and joints were traced by eye on the figure images over a 2% grid (in % of each image). A traditional
// figure moves few parts, often one arm on a stick. Which joints are right for each figure is still to be checked
// with a Tholpavakoothu puppeteer; until then these are our reading of the images.

// `facing`: which way the figure looks as drawn (-1 left, 1 right, 0 to the front).
// `aspect`: the image's width over its height, so angles drawn in % become true angles.
// Each joint: `from` is the pivot, `to` the far end of its bone (both in %), `bone` the body part it follows,
// `parent` (by key) the part it hangs from, `stick` if the hand stick rides on it.
// `panel`: a scene, not a character; it moves as a whole and is not cut.
export const FIGURES = {
  "img:rama": {
    facing: -1,
    aspect: 772 / 900,
    hand: [16, 14],
    joints: {
      upper: {
        name: "Upper arm", bone: "upperArm", from: [38, 34], to: [9, 38],
        poly: [[3, 35], [6, 30], [12, 28.5], [22, 30.5], [30, 29], [38, 29.5], [39.5, 34], [38, 39], [30, 42], [20, 43.5], [10, 45.5], [4, 42]],
      },
      fore: {
        name: "Forearm", bone: "forearm", parent: "upper", stick: true, from: [15, 32], to: [16, 14],
        poly: [[3, 8], [9, 0], [23, 0], [26, 9], [24.5, 18], [24.5, 27], [21, 32.5], [10, 34], [6.5, 29], [8.5, 21], [6.5, 15], [3, 11.5]],
      },
      head: {
        name: "Head", bone: "head", relative: true, limit: 25, from: [53, 29], to: [44, 20],
        poly: [[41, 4], [48, 0], [58, 0], [64, 7], [81, 9.5], [86.5, 14], [84.5, 19.5], [77, 26], [65, 29], [55, 31], [46, 30], [40, 23.5], [39.5, 12]],
      },
    },
  },
  "img:ravana": {
    facing: 0,
    aspect: 654 / 900,
    hand: [90, 8],
    joints: {
      // the raised right forearm, turning at the elbow; the stick at the hand
      fore: {
        name: "Raised forearm", bone: "forearm", stick: true, from: [92, 36], to: [90, 8],
        poly: [[80, 5], [80, 0], [100, 0], [100, 36.5], [86, 36.5], [85.5, 30], [85, 22], [82, 14]],
      },
      // the left arm hanging down with the open hand, turning at the elbow; follows the other arm
      low: {
        name: "Lowered forearm", bone: "forearm", other: true, from: [19, 52], to: [6, 73],
        poly: [[13.5, 52.5], [24, 52.5], [23, 58], [19, 66], [16, 74], [13.5, 80], [8, 80], [0, 78], [0, 63], [4, 63], [6, 64.5], [8, 60], [8, 55]],
      },
    },
  },
  "img:sita": { panel: true, note: "Sita in a palanquin: a scene panel" },
  "img:ganesh": { panel: true, note: "the Ganapati invocation panel" },
  "img:vishnu": { panel: true, note: "a scene panel" },
};

const uidLocal = () => `part-${Math.random().toString(36).slice(2, 9)}`;

// The true screen angle of a bone drawn in % of an image of the given aspect, as the figure shows on the cloth
// (mirrored when the figure is flipped).
export function drawnAngle(from, to, aspect, flip = false) {
  let dx = (to[0] - from[0]) * aspect;
  const dy = to[1] - from[1];
  if (flip) dx = -dx;
  return (Math.atan2(dy, dx) * 180) / Math.PI;
}

// Which way the figure looks on the cloth.
export const shownFacing = (it) => ((FIGURES[it.asset] || {}).facing || 0) * (it.flip ? -1 : 1);

// Can this figure be fitted? { ok, panel, traced, note }
export function fitInfo(it) {
  const f = FIGURES[it.asset];
  if (!f) return { ok: false, traced: false, note: "no traced joints for this figure yet; the studio's own cuts are used" };
  if (f.panel) return { ok: false, panel: true, traced: false, note: `${f.note}: it moves as a whole` };
  return { ok: true, traced: true, note: Object.values(f.joints).map((j) => j.name.toLowerCase()).join(", ") };
}

// Cut a traditional figure at its traced joints. Parts already cut are kept; a joint already there (same name) is
// not cut twice. Each new part carries what retarget needs: `bone`, its drawn bone ends, and its limits.
export function fitFigure(it, { makeId = uidLocal } = {}) {
  const f = FIGURES[it.asset];
  if (!f || f.panel) return [];
  it.parts = it.parts || [];
  const made = {};
  for (const [key, j] of Object.entries(f.joints)) {
    const have = it.parts.find((p) => p.cut && p.name === j.name);
    if (have) {
      made[key] = have;
      Object.assign(have, fitFields(j, f));
      continue;
    }
    made[key] = {
      id: makeId(), name: j.name, cut: true, poly: j.poly.map((p) => p.slice()), pivot: j.from.slice(),
      parent: null, stick: Boolean(j.stick), props: { rotation: { base: [0], keys: [] } }, ...fitFields(j, f),
    };
    it.parts.push(made[key]);
  }
  for (const [key, j] of Object.entries(f.joints)) if (j.parent && made[j.parent]) made[key].parent = made[j.parent].id;
  if (f.hand) it.hand = f.hand.slice();
  return Object.values(made);
}

function fitFields(j, f) {
  return { bone: j.bone, boneTo: j.to.slice(), other: Boolean(j.other), relative: Boolean(j.relative), limit: j.limit ?? null, aspect: f.aspect };
}
