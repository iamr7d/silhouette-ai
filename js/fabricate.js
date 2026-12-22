// Cut file: a figure and its cut parts become an SVG for a laser cutter (or for scissors and a printout), at real size
// in millimetres. Each piece is the figure's own outline from its image, punched holes and all, split where the parts
// were cut. Where a part turns, both pieces get an overlap disc and a hole for a rivet or a knotted thread, and the part
// that carries the stick gets a hole at the hand.
//
// The pure half (masks, tracing, the SVG) is tested in test/test_fabricate.mjs. The page half loads the figure's image.

// ── Masks ───────────────────────────────────────────────
// A mask is { w, h, d: Uint8Array } with 1 inside. Polygons and points are in % of the figure's box.

export function emptyMask(w, h) {
  return { w, h, d: new Uint8Array(w * h) };
}

// Inside a polygon (even-odd), sampled at pixel centres, by scanlines.
export function polyMask(poly, w, h) {
  const m = emptyMask(w, h);
  const P = poly.map(([x, y]) => [(x / 100) * w, (y / 100) * h]);
  for (let y = 0; y < h; y++) {
    const cy = y + 0.5;
    const xs = [];
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
      const [x1, y1] = P[i];
      const [x2, y2] = P[j];
      if ((y1 > cy) !== (y2 > cy)) xs.push(x1 + ((cy - y1) * (x2 - x1)) / (y2 - y1));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const a = Math.max(0, Math.ceil(xs[k] - 0.5));
      const b = Math.min(w - 1, Math.floor(xs[k + 1] - 0.5));
      for (let x = a; x <= b; x++) m.d[y * w + x] = 1;
    }
  }
  return m;
}

// A disc of radius r pixels about a point in %.
export function discMask([px, py], r, w, h) {
  const m = emptyMask(w, h);
  const cx = (px / 100) * w;
  const cy = (py / 100) * h;
  for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(h - 1, Math.ceil(cy + r)); y++) {
    for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(w - 1, Math.ceil(cx + r)); x++) {
      if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= r * r) m.d[y * w + x] = 1;
    }
  }
  return m;
}

const op = (f) => (a, ...bs) => {
  const m = emptyMask(a.w, a.h);
  for (let i = 0; i < m.d.length; i++) m.d[i] = f(a.d[i], ...bs.map((b) => b.d[i])) ? 1 : 0;
  return m;
};
export const and = op((a, b) => a && b);
export const or = op((...v) => v.some(Boolean));
export const minus = op((a, b) => a && !b);
export const count = (m) => m.d.reduce((s, v) => s + v, 0);

// ── Tracing ─────────────────────────────────────────────
// The boundary between inside and outside pixels, as closed loops along pixel edges. Each loop runs with the inside on
// its left, so outer edges and holes come out in opposite directions and an even-odd fill shows them right.
export function traceLoops(m) {
  const { w, h, d } = m;
  const at = (x, y) => (x >= 0 && y >= 0 && x < w && y < h ? d[y * w + x] : 0);
  const key = (x, y) => y * (w + 1) + x;
  const out = new Map(); // vertex -> list of edges starting there
  const add = (x1, y1, x2, y2) => {
    const k = key(x1, y1);
    if (!out.has(k)) out.set(k, []);
    out.get(k).push([x1, y1, x2, y2]);
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!d[y * w + x]) continue;
      if (!at(x, y - 1)) add(x + 1, y, x, y); // top edge, running left
      if (!at(x, y + 1)) add(x, y + 1, x + 1, y + 1); // bottom, running right
      if (!at(x - 1, y)) add(x, y, x, y + 1); // left, running down
      if (!at(x + 1, y)) add(x + 1, y + 1, x + 1, y); // right, running up
    }
  }
  const loops = [];
  for (const [k0, list0] of out) {
    while (list0.length) {
      const first = list0.pop();
      const loop = [[first[0], first[1]]];
      let [, , x, y] = first;
      let dir = [first[2] - first[0], first[3] - first[1]];
      while (key(x, y) !== k0) {
        loop.push([x, y]);
        const here = out.get(key(x, y));
        if (!here || !here.length) break; // cannot happen on a closed boundary
        // Where two loops touch at a corner, turn left (keeps the inside's pieces apart, as the pixels are).
        let pick = 0;
        if (here.length > 1) {
          const left = [dir[1], -dir[0]].join(); // on screen (y down), left of (dx, dy) is (dy, -dx)
          const i = here.findIndex((e) => [e[2] - e[0], e[3] - e[1]].join() === left);
          pick = i >= 0 ? i : 0;
        }
        const e = here.splice(pick, 1)[0];
        dir = [e[2] - e[0], e[3] - e[1]];
        x = e[2];
        y = e[3];
      }
      loops.push(dropStraights(loop));
    }
  }
  return loops;
}

function dropStraights(loop) {
  const n = loop.length;
  return loop.filter((p, i) => {
    const a = loop[(i - 1 + n) % n];
    const b = loop[(i + 1) % n];
    return (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]) !== 0;
  });
}

// Signed area (positive when the loop runs clockwise on screen, which is how outer edges run here).
export function area(loop) {
  let s = 0;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) s += (loop[i][0] - loop[j][0]) * (loop[j][1] + loop[i][1]);
  return s / 2;
}

// Ramer, Douglas and Peucker on a closed loop, then the stair steps of the pixel grid are gone within `tol` pixels.
export function simplifyLoop(loop, tol) {
  if (loop.length < 4) return loop;
  // split at the point farthest from the first, so both halves are open polylines
  let far = 0;
  let best = -1;
  for (let i = 1; i < loop.length; i++) {
    const d = (loop[i][0] - loop[0][0]) ** 2 + (loop[i][1] - loop[0][1]) ** 2;
    if (d > best) { best = d; far = i; }
  }
  const half = (pts) => {
    const keep = new Uint8Array(pts.length);
    keep[0] = keep[pts.length - 1] = 1;
    const stack = [[0, pts.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop();
      const [ax, ay] = pts[a];
      const [bx, by] = pts[b];
      const L = Math.hypot(bx - ax, by - ay) || 1;
      let worst = -1;
      let at = -1;
      for (let i = a + 1; i < b; i++) {
        const dd = Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / L;
        if (dd > worst) { worst = dd; at = i; }
      }
      if (worst > tol) { keep[at] = 1; stack.push([a, at], [at, b]); }
    }
    return pts.filter((_, i) => keep[i]);
  };
  const A = half(loop.slice(0, far + 1));
  const B = half([...loop.slice(far), loop[0]]);
  return [...A.slice(0, -1), ...B.slice(0, -1)];
}

// ── Pieces ──────────────────────────────────────────────
// Split a figure's shape into its pieces: the body, and each cut part without the parts that hang from it.
// `opts.disc` is the overlap disc's radius and `opts.hole`, `opts.stickHole` the holes' radii, all in pixels.
export function makePieces(shape, parts, opts) {
  const { w, h } = shape;
  const { disc, hole, stickHole, hand } = opts;
  const cut = parts.filter((p) => p.cut);
  const polys = Object.fromEntries(cut.map((p) => [p.id, polyMask(p.poly, w, h)]));
  const below = (id) => cut.filter((q) => q.parent === id).flatMap((q) => [q, ...below(q.id)]);
  const kidsOf = (id) => cut.filter((q) => (q.parent || null) === id);
  const pieces = [];
  const build = (name, region, own, kids, holes) => {
    // its leather, plus a disc at its own joint and at each joint where a child turns on it
    const discs = [own, ...kids.map((k) => k.pivot)].filter(Boolean).map((pv) => discMask(pv, disc, w, h));
    const mask = or(region, ...discs);
    pieces.push({ name, mask, holes });
  };
  const all = cut.length ? or(...cut.map((p) => polys[p.id])) : emptyMask(w, h);
  const topKids = kidsOf(null);
  build("Body", minus(shape, all), null, topKids, topKids.map((k) => ({ at: k.pivot, r: hole, kind: "joint" })));
  for (const p of cut) {
    const others = below(p.id);
    const region = others.length ? minus(and(shape, polys[p.id]), or(...others.map((q) => polys[q.id]))) : and(shape, polys[p.id]);
    const kids = kidsOf(p.id);
    const holes = [{ at: p.pivot, r: hole, kind: "joint" }, ...kids.map((k) => ({ at: k.pivot, r: hole, kind: "joint" }))];
    if (p.stick && hand) holes.push({ at: hand, r: stickHole, kind: "stick" });
    build(p.name, region, p.pivot, kids, holes);
  }
  return pieces;
}

// ── Ties ────────────────────────────────────────────────
// Leather islands in one piece (a lock of hair cut off by the head, a finger cut off by the arm) would fall away when
// cut. Each island of at least `minIsland` pixels is joined to the rest by a straight tie `width` pixels wide, across
// the shortest gap, as leather workers leave ties; the nearest islands are joined first. Smaller specks are left alone
// (they are scrap). The tie may run under another piece, which hides it on the cloth. Returns { mask, ties }.
export function components(m) {
  const { w, h, d } = m;
  const label = new Int32Array(w * h);
  const sizes = [0];
  const stack = [];
  for (let i = 0; i < w * h; i++) {
    if (!d[i] || label[i]) continue;
    const id = sizes.length;
    let size = 0;
    label[i] = id;
    stack.push(i);
    while (stack.length) {
      const j = stack.pop();
      size++;
      const x = j % w;
      const y = (j - x) / w;
      for (const k of [x > 0 ? j - 1 : -1, x < w - 1 ? j + 1 : -1, y > 0 ? j - w : -1, y < h - 1 ? j + w : -1]) {
        if (k >= 0 && d[k] && !label[k]) { label[k] = id; stack.push(k); }
      }
    }
    sizes.push(size);
  }
  return { label, sizes };
}

function edgePixels(m, label, id) {
  const { w, h, d } = m;
  const out = [];
  for (let i = 0; i < w * h; i++) {
    if (label[i] !== id) continue;
    const x = i % w;
    const y = (i - x) / w;
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || !d[i - 1] || !d[i + 1] || !d[i - w] || !d[i + w]) out.push([x, y]);
  }
  return out;
}

function stroke(m, [x1, y1], [x2, y2], width) {
  const r = width / 2;
  const x0 = Math.max(0, Math.floor(Math.min(x1, x2) - r - 1));
  const xa = Math.min(m.w - 1, Math.ceil(Math.max(x1, x2) + r + 1));
  const y0 = Math.max(0, Math.floor(Math.min(y1, y2) - r - 1));
  const ya = Math.min(m.h - 1, Math.ceil(Math.max(y1, y2) + r + 1));
  const vx = x2 - x1;
  const vy = y2 - y1;
  const L = vx * vx + vy * vy || 1;
  for (let y = y0; y <= ya; y++) {
    for (let x = x0; x <= xa; x++) {
      const u = Math.max(0, Math.min(1, ((x - x1) * vx + (y - y1) * vy) / L));
      if (Math.hypot(x - (x1 + vx * u), y - (y1 + vy * u)) <= r) m.d[y * m.w + x] = 1;
    }
  }
}

export function tieIslands(mask, { width = 4, minIsland = 4 } = {}) {
  const m = { w: mask.w, h: mask.h, d: mask.d.slice() };
  let ties = 0;
  for (let guard = 0; guard < 50; guard++) {
    const { label, sizes } = components(m);
    const big = sizes.map((s, id) => [s, id]).filter(([s, id]) => id && s >= minIsland);
    if (big.length < 2) break;
    const main = big.reduce((a, b) => (b[0] > a[0] ? b : a))[1];
    const mainEdge = edgePixels(m, label, main);
    // the island nearest the main piece is tied first
    let best = null;
    for (const [, id] of big) {
      if (id === main) continue;
      for (const p of edgePixels(m, label, id)) {
        for (const q of mainEdge) {
          const dd = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2;
          if (!best || dd < best.dd) best = { dd, p, q };
        }
      }
    }
    stroke(m, best.p, best.q, width);
    ties++;
  }
  return { mask: m, ties };
}

// Trace each piece: its outlines (outer edges and punched holes) in pixels, punched holes smaller than `minHole`
// pixels across dropped, and how many separate islands it falls into (a piece in two islands falls apart when cut).
export function tracePiece(piece, { tol = 0.9, minHole = 0, minIsland = 4 } = {}) {
  // Outer edges and holes are told apart before smoothing, which can flatten a pinprick to nothing.
  const raw = traceLoops(piece.mask);
  const smooth = (ls) => ls.map((l) => simplifyLoop(l, tol));
  // Specks of leather smaller than `minIsland` square pixels are scrap: counted, not cut.
  const rawOuter = raw.filter((l) => area(l) > 0);
  const specks = rawOuter.filter((l) => area(l) < minIsland).length;
  const outer = smooth(rawOuter.filter((l) => area(l) >= minIsland)).filter((l) => l.length >= 3);
  const holes = smooth(raw.filter((l) => area(l) < 0));
  const bigEnough = (l) => {
    const xs = l.map((p) => p[0]);
    const ys = l.map((p) => p[1]);
    return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) >= minHole;
  };
  const kept = holes.filter((l) => l.length >= 3 && bigEnough(l));
  return { ...piece, loops: [...outer, ...kept], islands: outer.length, specks, punched: kept.length, dropped: holes.length - kept.length };
}

// ── The SVG ─────────────────────────────────────────────
const f2 = (v) => Math.round(v * 100) / 100;

// Lay the traced pieces out in a row (in mm, `gap` apart) and write the SVG: red hairlines to cut, blue to mark.
// `mmPerPx` turns the mask's pixels into millimetres. Each piece is labelled under itself.
export function cutSVG(pieces, { mmPerPx, w, h, gap = 10, title = "Figure", heightMM = 0 }) {
  let x = gap;
  const groups = [];
  let H = 0;
  for (const p of pieces) {
    const pts = p.loops.flat();
    if (!pts.length) continue;
    const minX = Math.min(...pts.map((q) => q[0]));
    const maxX = Math.max(...pts.map((q) => q[0]));
    const minY = Math.min(...pts.map((q) => q[1]));
    const maxY = Math.max(...pts.map((q) => q[1]));
    const dx = x - minX * mmPerPx;
    const dy = gap - minY * mmPerPx;
    const P = ([px, py]) => `${f2(px * mmPerPx + dx)} ${f2(py * mmPerPx + dy)}`;
    const path = p.loops.map((l) => `M${l.map(P).join("L")}Z`).join("");
    const circles = p.holes.map((c) => {
      const cx = (c.at[0] / 100) * w * mmPerPx + dx;
      const cy = (c.at[1] / 100) * h * mmPerPx + dy;
      return `<circle cx="${f2(cx)}" cy="${f2(cy)}" r="${f2(c.r * mmPerPx)}" class="lc"/>`;
    }).join("");
    const bw = (maxX - minX) * mmPerPx;
    const bh = (maxY - minY) * mmPerPx;
    groups.push(`<g id="${p.name.replace(/[^A-Za-z0-9]+/g, "-")}"><path d="${path}" class="lc" fill-rule="evenodd"/>${circles}` +
      `<text x="${f2(x)}" y="${f2(gap + bh + 7)}" class="lm">${escXML(p.name)}</text></g>`);
    x += bw + gap;
    H = Math.max(H, bh + 2 * gap + 10);
  }
  const W = f2(x);
  H = f2(H);
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}">
<title>${escXML(title)}: cut file${heightMM ? `, figure ${heightMM} mm tall` : ""}</title>
<style>.lc{fill:none;stroke:#ff0000;stroke-width:0.1}.lm{fill:#0000ff;font:4px sans-serif}</style>
${groups.join("\n")}
</svg>
`;
}

const escXML = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// The whole job from a figure's shape mask: pieces, traced, and the SVG with a short report.
export function buildCutFile(shape, it, o) {
  const pxPerMM = shape.h / o.heightMM;
  const pieces = makePieces(shape, it.parts || [], {
    disc: (o.discMM / 2) * pxPerMM, hole: (o.holeMM / 2) * pxPerMM, stickHole: (o.stickMM / 2) * pxPerMM, hand: it.hand || null,
  }).map((p) => {
    const minIsland = 10 * pxPerMM * pxPerMM;
    const tied = o.tieMM ? tieIslands(p.mask, { width: o.tieMM * pxPerMM, minIsland }) : { mask: p.mask, ties: 0 };
    return { ...tracePiece({ ...p, mask: tied.mask }, { tol: 0.9, minHole: o.minHoleMM * pxPerMM, minIsland }), ties: tied.ties };
  });
  const svg = cutSVG(pieces, { mmPerPx: 1 / pxPerMM, w: shape.w, h: shape.h, title: it.name, heightMM: o.heightMM });
  const widthMM = (shape.w / shape.h) * o.heightMM;
  return { svg, pieces: pieces.map(({ name, islands, specks, punched, dropped, holes, ties }) => ({ name, islands, specks, punched, dropped, holes: holes.length, ties })), widthMM };
}
