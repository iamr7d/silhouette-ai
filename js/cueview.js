// The cue view: for performing a cut figure by hand behind a lamp. The video and the figure's pose now, side by side,
// the next moves as small poses with a countdown, and a bar to find a place. Seen from behind the cloth (mirrored, as
// the puppeteer stands) or from the audience. Keys: space plays, arrows step between cues, Escape closes.
import { S, esc, itemById, toast, valueAt } from "./core.js";
import { imageURL } from "./stage.js";
import { figureHTML, poseParts } from "./rig.js";
import { cuesFor, cueIndexAt, cueWords } from "./cues.js";
import { sessionVideos, rememberVideo } from "./video.js";

let view = null;

export function openCueView() {
  const it = S.sel && S.sel.type === "item" ? itemById(S.sel.id) : null;
  if (!it || it.kind !== "puppet") return toast("Select a figure first, then open its cue view");
  if (view) closeCueView();
  const from = it.video ? it.video.at : it.clip.start;
  const to = it.video ? it.video.at + (it.video.to - it.video.from) : it.clip.end;
  const src = imageURL(it.asset, it.render);
  const el = document.createElement("div");
  el.className = "cv";
  el.innerHTML = `
    <div class="cv-head"><span class="cv-title">Cue view: ${esc(it.name)}</span>
      <span class="cv-seen"><button data-seen="behind">Behind the cloth</button><button data-seen="front">The audience</button></span>
      <button class="cv-close" data-act="close">Close</button></div>
    <div class="cv-top">
      <div class="cv-pane cv-video"></div>
      <div class="cv-pane cv-now"><div class="cv-fig"></div><div class="cv-nowtext"></div></div>
    </div>
    <div class="cv-next"></div>
    <div class="cv-bar"><div class="cv-fill"></div></div>
    <div class="cv-controls">
      <button data-act="prev">Previous cue</button><button data-act="play" class="cv-play">Play</button><button data-act="next">Next cue</button>
      <span class="cv-speed">Speed <button data-speed="0.25">¼</button><button data-speed="0.5">½</button><button data-speed="1">1</button></span>
      <span class="cv-time"></span>
    </div>
    <input type="file" accept="video/*" class="cv-file" hidden>`;
  document.body.append(el);
  view = { it, el, from, to, t: from, playing: false, speed: 0.5, behind: true, src, cues: [], last: 0, raf: 0, aspect: 1 };
  const img = new Image();
  img.onload = () => { view && (view.aspect = img.naturalWidth / img.naturalHeight); render(true); };
  img.src = src;
  setupVideo();
  recue();
  el.addEventListener("click", onClick);
  const input = el.querySelector(".cv-file");
  input.addEventListener("change", () => {
    if (input.files[0] && view) { rememberVideo(view.it.id, input.files[0]); setupVideo(); }
    input.value = "";
  });
  window.addEventListener("keydown", onKey, true);
  view.raf = requestAnimationFrame(frame);
}

export function closeCueView() {
  if (!view) return;
  cancelAnimationFrame(view.raf);
  window.removeEventListener("keydown", onKey, true);
  view.el.remove();
  view = null;
}

function recue() {
  view.cues = cuesFor(view.it, { from: view.from, to: view.to, behind: view.behind }, valueAt);
  view.el.querySelectorAll("[data-seen]").forEach((b) => b.classList.toggle("on", (b.dataset.seen === "behind") === view.behind));
  view.el.querySelectorAll("[data-speed]").forEach((b) => b.classList.toggle("on", Number(b.dataset.speed) === view.speed));
  const bar = view.el.querySelector(".cv-bar");
  bar.querySelectorAll(".cv-tick").forEach((x) => x.remove());
  for (const c of view.cues) {
    const tick = document.createElement("i");
    tick.className = "cv-tick";
    tick.style.left = `${((c.t - view.from) / (view.to - view.from)) * 100}%`;
    bar.append(tick);
  }
  render(true);
}

function setupVideo() {
  const box = view.el.querySelector(".cv-video");
  const v = sessionVideos.get(view.it.id);
  if (v && view.it.video) {
    box.innerHTML = `<video src="${v.url}" muted playsinline preload="auto"></video><div class="cv-cap">${esc(v.name)}</div>`;
    view.video = box.querySelector("video");
    view.video.addEventListener("loadedmetadata", () => syncVideo(true), { once: true });
    view.video.addEventListener("timeupdate", () => { if (view && view.playing) tick(); });
  } else if (view.it.video) {
    box.innerHTML = `<div class="cv-empty"><p>The video ${esc(view.it.video.name)} is not open in this session.</p><button data-act="pick">Choose it again</button></div>`;
    view.video = null;
  } else {
    box.innerHTML = `<div class="cv-empty"><p>This figure's moves were not made from a video, so only the figure is shown.</p></div>`;
    view.video = null;
  }
}

function syncVideo(force = false) {
  const v = view.video;
  if (!v || !v.duration) return;
  const want = view.it.video.from + (view.t - view.from);
  if (view.playing) {
    v.playbackRate = view.speed;
    if (v.paused) v.play().catch(() => {});
    if (Math.abs(v.currentTime - want) > 0.2) v.currentTime = want;
  } else {
    if (!v.paused) v.pause();
    if (force || Math.abs(v.currentTime - want) > 0.04) v.currentTime = want;
  }
}

// A figure posed at time t, drawn as the chosen side sees it.
function figureAt(t, size) {
  const { it } = view;
  const lean = it.props.rotation ? valueAt(it.props.rotation, t)[0] : 0;
  // As on the stage: the lean turns the figure after its flip; seen from behind, the whole picture is mirrored.
  const wrap = document.createElement("div");
  wrap.className = "cv-figwrap";
  wrap.style.height = size;
  wrap.style.aspectRatio = String(view.aspect);
  wrap.style.transform = `scaleX(${view.behind ? -1 : 1}) rotate(${lean}deg) scaleX(${it.flip ? -1 : 1})`;
  wrap.innerHTML = figureHTML(it, view.src, "", true);
  poseParts(wrap, it, (p) => (p.props && p.props.rotation ? valueAt(p.props.rotation, t)[0] : 0));
  return wrap;
}

function render(full = false) {
  if (!view) return;
  const { el, cues, t, from, to } = view;
  const i = cueIndexAt(cues, t);
  const fig = el.querySelector(".cv-fig");
  fig.replaceChildren(figureAt(t, "100%"));
  const now = cues[i];
  el.querySelector(".cv-nowtext").textContent = now ? `Now: ${cueWords(now)}` : "";
  // the next four cues, redrawn only when the current cue changes
  if (full || view.last !== i) {
    view.last = i;
    const next = el.querySelector(".cv-next");
    next.replaceChildren(...cues.slice(i + 1, i + 5).map((c, k) => {
      const card = document.createElement("div");
      card.className = `cv-card${k === 0 ? " first" : ""}`;
      const pic = document.createElement("div");
      pic.className = "cv-thumb";
      pic.append(figureAt(c.t, "100%"));
      const words = document.createElement("div");
      words.className = "cv-words";
      words.textContent = cueWords(c);
      const when = document.createElement("div");
      when.className = "cv-when";
      card.append(when, pic, words);
      return card;
    }));
    if (!next.children.length) next.innerHTML = `<p class="cv-done">No more cues: this is the last pose.</p>`;
  }
  el.querySelectorAll(".cv-card .cv-when").forEach((w, k) => {
    const c = cues[i + 1 + k];
    if (c) w.textContent = `in ${(c.t - t).toFixed(1)} s`;
  });
  el.querySelector(".cv-fill").style.width = `${((t - from) / (to - from)) * 100}%`;
  el.querySelector(".cv-time").textContent = `${(t - from).toFixed(1)} of ${(to - from).toFixed(1)} s, cue ${i + 1} of ${cues.length}`;
  el.querySelector(".cv-play").textContent = view.playing ? "Pause" : "Play";
}

// The clock runs on wall time from when play was pressed, so it keeps true time even when frames are dropped.
function clockNow() {
  return view.t0 + ((performance.now() - view.wall0) / 1000) * view.speed;
}

function tick() {
  if (!view) return;
  if (view.playing) {
    view.t = clockNow();
    if (view.t >= view.to) {
      view.t = view.to;
      view.playing = false;
    }
    render();
  }
  syncVideo();
}

function frame() {
  if (!view) return;
  tick();
  view.raf = requestAnimationFrame(frame);
}

function seek(t) {
  view.t = Math.min(view.to, Math.max(view.from, t));
  view.t0 = view.t;
  view.wall0 = performance.now();
  syncVideo(true);
  render(true);
}

function step(dir) {
  const i = cueIndexAt(view.cues, view.t);
  const at = view.cues[i];
  // back goes to the start of this cue, or to the one before if already there
  const j = dir > 0 ? Math.min(view.cues.length - 1, i + 1) : at && view.t - at.t > 0.05 ? i : Math.max(0, i - 1);
  view.playing = false;
  seek(view.cues[j].t);
}

function onClick(e) {
  const b = e.target.closest("button");
  const bar = e.target.closest(".cv-bar");
  if (bar) {
    const r = bar.getBoundingClientRect();
    seek(view.from + ((e.clientX - r.left) / r.width) * (view.to - view.from));
    return;
  }
  if (!b) return;
  if (b.dataset.seen) { view.behind = b.dataset.seen === "behind"; recue(); }
  if (b.dataset.speed) {
    view.t0 = view.t;
    view.wall0 = performance.now();
    view.speed = Number(b.dataset.speed);
    recue();
  }
  const act = b.dataset.act;
  if (act === "close") closeCueView();
  else if (act === "play") togglePlay();
  else if (act === "prev") step(-1);
  else if (act === "next") step(1);
  else if (act === "pick") view.el.querySelector(".cv-file").click();
}

function togglePlay() {
  if (view.t >= view.to - 1e-3) view.t = view.from;
  view.playing = !view.playing;
  view.t0 = view.t;
  view.wall0 = performance.now();
  syncVideo(true);
  render();
}

function onKey(e) {
  if (!view) return;
  const keys = { " ": togglePlay, ArrowLeft: () => step(-1), ArrowRight: () => step(1), Escape: closeCueView };
  const f = keys[e.key];
  if (!f) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  f();
}
