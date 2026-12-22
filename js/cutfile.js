// The cut file window: the selected figure's pieces at real size, previewed, checked and saved as an SVG.
import { $, S, esc, itemById, toast, ICON } from "./core.js";
import { imageURL } from "./stage.js";
import { cutParts } from "./rig.js";
import { buildCutFile } from "./fabricate.js";

const DETAIL = 1000; // the figure's image is read at this many pixels on its long side

// The figure's leather as a mask: what is opaque in its image.
async function shapeOf(it) {
  const src = imageURL(it.asset, it.render);
  if (!src) throw new Error("this figure has no image");
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = src;
  await img.decode();
  const k = DETAIL / Math.max(img.naturalWidth, img.naturalHeight);
  const w = Math.round(img.naturalWidth * k);
  const h = Math.round(img.naturalHeight * k);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(img, 0, 0, w, h);
  const px = g.getImageData(0, 0, w, h).data;
  const d = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) d[i] = px[i * 4 + 3] >= 128 ? 1 : 0;
  return { w, h, d };
}

export function openCutFile() {
  const it = S.sel && S.sel.type === "item" ? itemById(S.sel.id) : null;
  if (!it || it.kind !== "puppet") return toast("Select a figure first, then make its cut file");
  const dlg = $("dlg-form");
  const n = (name, value, min, max, step = 1) => `<input class="num" type="number" name="${name}" value="${value}" min="${min}" max="${max}" step="${step}">`;
  const row = (label, control, hint = "") => `<label class="mrow"><span class="ml">${label}</span><span class="mc">${control}</span>${hint ? `<span class="mh">${hint}</span>` : ""}</label>`;
  dlg.innerHTML = `<form class="mform cf" novalidate>
    <div class="dlg-head">Cut file: ${esc(it.name)}<button type="button" class="ib" data-close title="Close">${ICON.close}</button></div>
    <div class="mbody">
      ${row("Figure height", `${n("heightMM", 300, 50, 3000)} mm`, "a first card test; check real Tholpavakoothu sizes before cutting leather")}
      ${row("Overlap at each joint", `${n("discMM", 16, 4, 80)} mm across`)}
      ${row("Rivet or thread hole", `${n("holeMM", 3, 0.5, 12, 0.5)} mm`)}
      ${row("Stick hole at the hand", `${n("stickMM", 4, 0.5, 15, 0.5)} mm`)}
      ${row("Smallest punched hole kept", `${n("minHoleMM", 1, 0, 10, 0.25)} mm`, "smaller dots are left out; a laser cuts 1 mm in card")}
      ${row("Tie for loose bits", `${n("tieMM", 3, 0, 10, 0.5)} mm wide`, "a lock of hair or a finger cut loose is joined back by a thin strip; 0 for none")}
      <div class="cf-preview"><p class="cf-wait">Reading the figure…</p></div>
      <div class="cf-report"></div>
    </div>
    <div class="mfoot"><button type="button" class="btn" data-close>Close</button><button type="submit" class="btn primary" disabled>Save the SVG</button></div>
  </form>`;
  const form = dlg.querySelector("form");
  const save = form.querySelector("button[type=submit]");
  dlg.querySelectorAll("[data-close]").forEach((b) => { b.onclick = () => dlg.close(); });
  let shape = null;
  let result = null;
  const opts = () => Object.fromEntries([...form.querySelectorAll("input.num")].map((i) => [i.name, Math.max(Number(i.min), Number(i.value) || Number(i.min))]));
  const redraw = () => {
    if (!shape) return;
    const o = opts();
    result = buildCutFile(shape, it, o);
    form.querySelector(".cf-preview").innerHTML = result.svg.replace(/^<\?xml[^>]*>\s*/, "").replace(/width="[\d.]+mm" height="[\d.]+mm"/, 'width="100%"').replace(/<style>[^<]*<\/style>/, "");
    const loose = result.pieces.filter((p) => p.islands > 1);
    const rows = result.pieces.map((p) => `<tr><td>${esc(p.name)}</td><td>${p.islands === 1 ? "one piece" : `<b>${p.islands} islands</b>`}${p.ties ? `, ${p.ties} tie${p.ties === 1 ? "" : "s"} added` : ""}${p.specks ? `, ${p.specks} speck${p.specks === 1 ? "" : "s"} left as scrap` : ""}</td><td>${p.punched}</td><td>${p.holes}</td></tr>`).join("");
    form.querySelector(".cf-report").innerHTML =
      `<p>${result.pieces.length} piece${result.pieces.length === 1 ? "" : "s"}, figure ${o.heightMM} by ${Math.round(result.widthMM)} mm. Red lines are cut; names are marked in blue.</p>` +
      `<table class="cf-table"><tr><th>Piece</th><th>Holds together</th><th>Punched holes</th><th>Drilled holes</th></tr>${rows}</table>` +
      (loose.length ? `<p class="cf-warn">${loose.map((p) => esc(p.name)).join(", ")} would fall apart when cut: give loose bits a tie, or move its outline on the screen so it takes one whole shape.</p>` : "") +
      (cutParts(it).length ? "" : "<p>This figure has no cut parts, so it is one piece. Give it joints first (Puppet from video, or the Rig tools).</p>") +
      (it.flip ? "<p>The figure faces the other way on the cloth: the pieces are drawn as the image is, so turn them over.</p>" : "");
    save.disabled = false;
  };
  form.addEventListener("input", () => {
    clearTimeout(form._t);
    form._t = setTimeout(redraw, 250);
  });
  form.onsubmit = (e) => {
    e.preventDefault();
    if (!result) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([result.svg], { type: "image/svg+xml" }));
    a.download = `${it.name.replace(/[^A-Za-z0-9]+/g, "-")}-cut-${opts().heightMM}mm.svg`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast("Cut file saved");
  };
  dlg.showModal();
  shapeOf(it).then((m) => { shape = m; redraw(); }).catch((err) => {
    form.querySelector(".cf-preview").innerHTML = `<p class="cf-warn">Could not read the figure: ${esc(err.message)}</p>`;
  });
}
