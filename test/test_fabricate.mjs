// Checks for js/fabricate.js on shapes whose answers are known.
// Run: node test/test_fabricate.mjs
import { polyMask, discMask, traceLoops, area, simplifyLoop, makePieces, tracePiece, cutSVG, buildCutFile, count, or, minus, tieIslands, components, emptyMask } from "../js/fabricate.js";

let fails = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) fails++;
};

// 1. Masks.
{
  const sq = polyMask([[10, 10], [60, 10], [60, 60], [10, 60]], 100, 100);
  check("a 50 x 50 square fills 2500 pixels", count(sq) === 2500, `${count(sq)}`);
  const d = discMask([50, 50], 10, 100, 100);
  check("a disc of radius 10 fills about pi r^2", Math.abs(count(d) - Math.PI * 100) < 12, `${count(d)}`);
}

// 2. Tracing: a square with a square hole gives one outer loop and one hole, in opposite directions.
{
  const ring = minus(polyMask([[10, 10], [90, 10], [90, 90], [10, 90]], 50, 50), polyMask([[40, 40], [60, 40], [60, 60], [40, 60]], 50, 50));
  const loops = traceLoops(ring);
  const signs = loops.map((l) => Math.sign(area(l))).sort();
  check("ring traces to two loops", loops.length === 2, `${loops.length}`);
  check("outer and hole run opposite ways", signs[0] === -1 && signs[1] === 1);
  const outer = loops.find((l) => area(l) > 0);
  check("outer loop is the 40 x 40 square with 4 corners", outer.length === 4 && area(outer) === 1600, `${outer.length} points, area ${area(outer)}`);
  // two squares touching only at a corner stay two pieces
  const m = or(polyMask([[0, 0], [50, 0], [50, 50], [0, 50]], 4, 4), polyMask([[50, 50], [100, 50], [100, 100], [50, 100]], 4, 4));
  const l2 = traceLoops(m).filter((l) => area(l) > 0);
  check("squares touching at a corner stay apart", l2.length === 2, `${l2.length}`);
}

// 3. Simplifying a pixel circle keeps it round within tolerance and cuts its points.
{
  const c = discMask([50, 50], 40, 100, 100);
  const loop = traceLoops(c)[0];
  const s = simplifyLoop(loop, 0.9);
  const worst = Math.max(...s.map(([x, y]) => Math.abs(Math.hypot(x - 50, y - 50) - 40)));
  check("simplified circle stays within 1 px of the true circle", worst < 1.2, `worst ${worst.toFixed(2)} px`);
  check("simplified circle has far fewer points", s.length < loop.length / 2, `${loop.length} -> ${s.length}`);
}

// 4. Pieces: a figure with an arm. The arm and body overlap at the joint (the disc), and nothing else is lost.
const shape = or(polyMask([[30, 20], [70, 20], [70, 100], [30, 100]], 200, 200), polyMask([[70, 30], [100, 30], [100, 42], [70, 42]], 200, 200));
const parts = [
  { id: "a", name: "Arm", cut: true, poly: [[66, 25], [100, 25], [100, 47], [66, 47]], pivot: [70, 36], parent: null, stick: true },
];
{
  const pieces = makePieces(shape, parts, { disc: 8, hole: 2, stickHole: 3, hand: [96, 36] });
  const body = pieces.find((p) => p.name === "Body");
  const arm = pieces.find((p) => p.name === "Arm");
  const joined = or(body.mask, arm.mask);
  check("body and arm together cover the whole figure", count(minus(shape, joined)) === 0);
  const overlap = count(shape) + 0 - count(body.mask) - count(arm.mask);
  check("they overlap at the joint", overlap < 0, `${-overlap} pixels shared`);
  check("the arm has a joint hole and a stick hole", arm.holes.length === 2 && arm.holes.some((h) => h.kind === "stick"));
  check("the body has the arm's joint hole", body.holes.length === 1 && body.holes[0].at[0] === 70);
  const t = pieces.map((p) => tracePiece(p));
  check("each piece is one island", t.every((p) => p.islands === 1), t.map((p) => `${p.name} ${p.islands}`).join(", "));
}

// 5. An elbow: the forearm is taken out of the upper arm, and the upper arm gets the elbow hole too.
{
  const two = [
    { id: "u", name: "Upper", cut: true, poly: [[66, 25], [86, 25], [86, 47], [66, 47]], pivot: [70, 36], parent: null },
    { id: "f", name: "Fore", cut: true, poly: [[82, 25], [100, 25], [100, 47], [82, 47]], pivot: [84, 36], parent: "u", stick: true },
  ];
  const pieces = makePieces(shape, two, { disc: 6, hole: 2, stickHole: 3, hand: [96, 36] });
  const up = pieces.find((p) => p.name === "Upper");
  check("upper arm has its shoulder and elbow holes", up.holes.length === 2);
  check("upper arm's own leather stops where the forearm starts (bar the disc)", count(minus(up.mask, discMask([84, 36], 6, 200, 200))) < count(polyMask(two[0].poly, 200, 200)));
}

// 6. Punched holes: a dot bigger than the limit is kept, a smaller one dropped.
{
  const sheet = minus(minus(polyMask([[0, 0], [100, 0], [100, 100], [0, 100]], 100, 100), discMask([30, 50], 5, 100, 100)), polyMask([[70, 50], [71, 50], [71, 51], [70, 51]], 100, 100));
  const p = tracePiece({ name: "Sheet", mask: sheet, holes: [] }, { minHole: 3 });
  check("big punched hole kept, pinprick dropped", p.punched === 1 && p.dropped === 1, `${p.punched} kept, ${p.dropped} dropped`);
}

// 7. The SVG: real size in mm, red cut lines, and scaled right.
{
  const it = { name: "Test", parts, hand: [96, 36] };
  const r = buildCutFile(shape, it, { heightMM: 300, discMM: 16, holeMM: 3, stickMM: 4, minHoleMM: 1.5 });
  check("SVG declares millimetres", /width="[\d.]+mm" height="[\d.]+mm"/.test(r.svg));
  check("cut lines are red hairlines", r.svg.includes("stroke:#ff0000;stroke-width:0.1"));
  const m = r.svg.match(/<g id="Body"><path d="([^"]+)"/);
  const ys = [...m[1].matchAll(/[ML]([\d.]+) ([\d.]+)/g)].map((q) => Number(q[2]));
  const tall = Math.max(...ys) - Math.min(...ys);
  check("body is 80% of a 300 mm figure: 240 mm tall", Math.abs(tall - 240) < 2, `${tall.toFixed(1)} mm`);
  const holes = (r.svg.match(/<circle/g) || []).length;
  check("three drilled holes: two at the joint, one for the stick", holes === 3, `${holes}`);
}

// 8. A speck of leather under the island limit is scrap, not a second island.
{
  const m = or(polyMask([[0, 0], [60, 0], [60, 60], [0, 60]], 100, 100), polyMask([[80, 80], [82, 80], [82, 82], [80, 82]], 100, 100));
  const p = tracePiece({ name: "S", mask: m, holes: [] }, { minIsland: 10 });
  check("a 4-pixel speck is scrap, the piece is one island", p.islands === 1 && p.specks === 1, `${p.islands} islands, ${p.specks} specks`);
}

// Ties: an island is joined to the main piece across the shortest gap; specks are left alone.
{
  const m = emptyMask(120, 60);
  for (let y = 10; y < 50; y++) for (let x = 10; x < 50; x++) m.d[y * 120 + x] = 1; // main, 1600 px
  for (let y = 20; y < 30; y++) for (let x = 70; x < 80; x++) m.d[y * 120 + x] = 1; // island 20 px away, 100 px
  m.d[5 * 120 + 110] = 1; // a speck
  const before = components(m).sizes.length - 1;
  const t = tieIslands(m, { width: 4, minIsland: 4 });
  const after = components(t.mask).sizes.filter((s, i) => i && s >= 4).length;
  check("an island 20 px away is tied", before === 3 && t.ties === 1 && after === 1, `${before} parts, ${t.ties} tie, ${after} left`);
  const added = count(t.mask) - count(m);
  check("the tie is a thin strip across the gap", added >= 20 * 3 && added <= 22 * 6, `${added} px added`);
  check("the speck is left as scrap", t.mask.d[5 * 120 + 110] === 1 && components(t.mask).sizes.length - 1 === 2);
  check("an already whole piece gets no tie", tieIslands(t.mask, { width: 4, minIsland: 4 }).ties === 0);
}

console.log(fails ? `\n${fails} check(s) FAILED` : "\nAll checks passed");
process.exit(fails ? 1 : 0);
