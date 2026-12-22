// Video to puppet, the studio half: a video file chosen by the user is read frame by frame in this browser (nothing is
// uploaded), MediaPipe finds the person's body points, and js/retarget.js turns them into keyframes for the selected
// figure's cut parts. No camera is used: only a file the user picks.
import { $, S, FPS, FH, assetURL, checkpoint, commit, esc, itemById, putBlob, toast, ICON, valueAt } from "./core.js";
import { addPuppet } from "./actions.js";
import { pickRestFrame, shadowFigure } from "./shadowfig.js";
import { cutFigure, cutParts } from "./rig.js";
import { applyToItem, cleanTrack, facing, motionRange, retarget } from "./retarget.js";
import { fitFigure, fitInfo, shownFacing } from "./rigfit.js";
import { uid } from "./core.js";

// MediaPipe Tasks Vision, Apache 2.0. Pinned so the studio does not change under us.
const MP = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0";
const MODEL = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task";

let landmarker = null;
async function getLandmarker() {
  if (landmarker) return landmarker;
  const { FilesetResolver, PoseLandmarker } = await import(`${MP}/vision_bundle.mjs`);
  const files = await FilesetResolver.forVisionTasks(`${MP}/wasm`);
  const make = (delegate) => PoseLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: MODEL, delegate },
    runningMode: "VIDEO",
    numPoses: 3,
  });
  try {
    landmarker = await make("GPU");
  } catch {
    landmarker = await make("CPU");
  }
  return landmarker;
}

// The same model in still-image mode, also giving each person's outline (for "your own shadow").
let segmenter = null;
async function getSegmenter() {
  if (segmenter) return segmenter;
  const { FilesetResolver, PoseLandmarker } = await import(`${MP}/vision_bundle.mjs`);
  const files = await FilesetResolver.forVisionTasks(`${MP}/wasm`);
  const make = (delegate) => PoseLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: MODEL, delegate },
    runningMode: "IMAGE",
    numPoses: 3,
    outputSegmentationMasks: true,
  });
  try {
    segmenter = await make("GPU");
  } catch {
    segmenter = await make("CPU");
  }
  return segmenter;
}

const hipMid = (lm) => [(lm[23].x + lm[24].x) / 2, (lm[23].y + lm[24].y) / 2];
const torso = (lm) => Math.hypot((lm[11].x + lm[12].x) / 2 - (lm[23].x + lm[24].x) / 2, (lm[11].y + lm[12].y) / 2 - (lm[23].y + lm[24].y) / 2);

// Read every frame (at the studio's 25 fps) between `from` and `to` seconds. With several people in view, follow the
// largest one in the first frame, then whoever stays nearest to them.
export async function extractTrack(video, { from = 0, to = video.duration, onProgress = () => {}, cancelled = () => false } = {}) {
  const lmk = await getLandmarker();
  const frames = [];
  const total = Math.max(1, Math.floor((to - from) * FPS));
  const t0 = performance.now();
  let last = null;
  for (let i = 0; i <= total; i++) {
    if (cancelled()) throw new Error("cancelled");
    const t = from + i / FPS;
    await new Promise((res) => {
      video.onseeked = res;
      video.currentTime = Math.min(t, video.duration - 1e-3);
    });
    const r = lmk.detectForVideo(video, Math.round(t * 1000));
    let pick = null;
    if (r.landmarks.length) {
      if (!last) pick = r.landmarks.reduce((a, b) => (torso(b) > torso(a) ? b : a));
      else pick = r.landmarks.reduce((a, b) => {
        const d = (lm) => Math.hypot(hipMid(lm)[0] - last[0], hipMid(lm)[1] - last[1]);
        return d(b) < d(a) ? b : a;
      });
      last = hipMid(pick);
    }
    frames.push({ t: i / FPS, pts: pick ? pick.map((p) => [p.x, p.y, p.visibility ?? 1]) : Array.from({ length: 33 }, () => [0, 0, 0]) });
    const done = (i + 1) / (total + 1);
    const spent = (performance.now() - t0) / 1000;
    onProgress(done, spent / done - spent);
  }
  return { fps: FPS, w: video.videoWidth, h: video.videoHeight, frames, from, to };
}

// ── The dialog ──────────────────────────────────────────
let current = null; // { file, url, track, cancel }
// The videos laid onto figures in this session, by figure id, so the cue view can show them beside the figure.
// They stay on this computer and are forgotten when the page closes.
export const sessionVideos = new Map();
export function rememberVideo(itemId, file) {
  const old = sessionVideos.get(itemId);
  if (old) URL.revokeObjectURL(old.url);
  sessionVideos.set(itemId, { url: URL.createObjectURL(file), name: file.name });
}

let wantShadow = false;

// Your own shadow: no figure needed, the figure is cut from the person in the video.
export function startShadowFromVideo() {
  wantShadow = true;
  $("video-file").click();
}

export function startFromVideo() {
  const it = S.sel && S.sel.type === "item" ? itemById(S.sel.id) : null;
  if (!it || it.kind !== "puppet") return toast("Select a figure first: its cut parts will follow the person in the video");
  wantShadow = false;
  $("video-file").click();
}

export function bindFromVideo(onChange) {
  $("video-file").addEventListener("change", (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (file) openDialog(file, onChange, wantShadow);
  });
}

const fmt = (s) => (s < 60 ? `${Math.round(s)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`);

function openDialog(file, onChange, shadow = false) {
  const it = shadow ? null : itemById(S.sel.id);
  const fit = shadow ? { ok: true } : fitInfo(it);
  if (current) URL.revokeObjectURL(current.url);
  current = { file, url: URL.createObjectURL(file), track: null, cancel: false };
  const dlg = $("dlg-form");
  const radio = (name, value, label, on) => `<label class="vp-opt"><input type="radio" name="${name}" value="${value}"${on ? " checked" : ""}> ${label}</label>`;
  const check = (name, label, on, hint = "") => `<label class="mrow chk"><input type="checkbox" name="${name}"${on ? " checked" : ""}> ${label}${hint ? ` <span class="mh">${hint}</span>` : ""}</label>`;
  dlg.innerHTML = `<form class="mform vp" novalidate>
    <div class="dlg-head">${shadow ? "Your own shadow from video" : `Puppet from video: ${esc(it.name)}`}<button type="button" class="ib" data-close title="Close">${ICON.close}</button></div>
    <div class="mbody">
      <video class="vp-video" src="${current.url}" muted playsinline preload="auto"></video>
      <p class="vp-note">Read here in this browser; the video is not uploaded. Use a video you have the right to use, with the consent of the person in it.</p>
      ${shadow ? `<p class="vp-note">The figure is cut from the person's own outline, at the moment their arm is held furthest out from the body, and punched like a leather figure. It works best side on, against a plain wall, with the whole body in view and the arm held out for a moment.</p>` : ""}
      <div class="mrow"><span class="ml">Part of the video</span><span class="mc">
        from <input class="num" type="number" name="from" value="0" min="0" step="0.1"> s
        to <input class="num" type="number" name="to" value="0" min="0" step="0.1"> s</span></div>
      <div class="mrow"><span class="ml">Arm to follow</span><span class="mc">
        ${radio("side", "auto", "the one that moves more", true)} ${radio("side", "L", "their left", false)} ${radio("side", "R", "their right", false)}</span></div>
      ${check("walk", "Carry the figure across the cloth as the person moves", true)}
      ${check("lean", "Lean the figure with the body", true)}
      ${check("depth", "Toward the camera takes the figure off the cloth", false, "softer, larger shadow")}
      ${shadow ? "" : `<div class="mrow"><span class="ml">Copy</span><span class="mc">
        ${radio("mode", "pose", "the pose: the figure's arm points where theirs does", fit.ok)}
        ${radio("mode", "movement", "the movement, from how they stand at the start", !fit.ok)}</span></div>`}
      ${shadow ? "" : fit.ok ? check("fit", `Give ${esc(it.name)} the joints of the leather figure`, true, fit.note)
        : fit.panel ? `<p class="vp-note">${esc(fit.note[0].toUpperCase() + fit.note.slice(1))}, so only walking, leaning and depth apply.</p>`
        : check("cut", "Cut an arm and a head if the figure has no parts yet", cutParts(it).length === 0, fit.note)}
      <div class="vp-progress" hidden><div class="vp-bar"><i></i></div><span class="vp-pct"></span></div>
      <p class="vp-result" hidden></p>
    </div>
    <div class="mfoot"><button type="button" class="btn" data-close>Cancel</button><button type="submit" class="btn primary">${shadow ? "Make the figure" : "Read the video"}</button></div>
  </form>`;
  const form = dlg.querySelector("form");
  const video = dlg.querySelector("video");
  video.addEventListener("loadedmetadata", () => {
    form.elements.to.value = Math.round(video.duration * 10) / 10;
    form.elements.to.max = video.duration;
  }, { once: true });
  const close = () => {
    current.cancel = true;
    dlg.close();
  };
  dlg.querySelectorAll("[data-close]").forEach((b) => { b.onclick = close; });
  form.onsubmit = async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(form));
    for (const cb of form.querySelectorAll("input[type=checkbox]")) d[cb.name] = cb.checked;
    const go = form.querySelector("button[type=submit]");
    go.disabled = true;
    const prog = form.querySelector(".vp-progress");
    const bar = prog.querySelector("i");
    const pct = prog.querySelector(".vp-pct");
    prog.hidden = false;
    pct.textContent = "Loading the pose model…";
    try {
      const from = Math.max(0, Number(d.from) || 0);
      const to = Math.min(video.duration, Number(d.to) || video.duration);
      if (to - from < 0.5) throw new Error("Choose at least half a second of the video");
      const track = await extractTrack(video, {
        from, to,
        cancelled: () => current.cancel,
        onProgress: (done, left) => {
          bar.style.width = `${(done * 100).toFixed(1)}%`;
          pct.textContent = `${Math.round(done * 100)}% read, about ${fmt(left)} left`;
        },
      });
      if (shadow) {
        d.mode = "pose";
        await apply(null, track, d, form, onChange, (frames, side) => makeShadow(video, track, frames, side, pct));
      } else await apply(it, track, d, form, onChange);
    } catch (err) {
      if (err.message === "cancelled") return;
      pct.textContent = `Could not read the video: ${err.message}`;
      go.disabled = false;
    }
  };
  dlg.showModal();
}

// Cut a figure from the person: their outline at the best rest frame, punched, jointed at their shoulder, elbow
// and neck. Returns the new figure, already on the timeline.
async function makeShadow(video, track, frames, side, say) {
  const usable = frames.map((f, i) => ({ ...f, i })).filter((f) => f.pts[11] && f.pts[12] && f.pts[23] && f.pts[24]);
  const pick = pickRestFrame(usable, side);
  const rest = usable[pick.index];
  if (pick.score < 0.25) throw new Error("the arm is never held out from the body; hold it out for a moment, side on");
  say.textContent = "Cutting the figure from the video…";
  await new Promise((res) => {
    video.onseeked = res;
    video.currentTime = Math.min(track.from + rest.t, video.duration - 1e-3);
  });
  const c = document.createElement("canvas");
  c.width = track.w;
  c.height = track.h;
  c.getContext("2d").drawImage(video, 0, 0, c.width, c.height);
  const seg = await getSegmenter();
  const r = seg.detect(c);
  const hip = [(rest.pts[23][0] + rest.pts[24][0]) / 2, (rest.pts[23][1] + rest.pts[24][1]) / 2];
  let best = -1;
  let dist = Infinity;
  r.landmarks.forEach((lm, i) => {
    const d = Math.hypot(((lm[23].x + lm[24].x) / 2) * c.width - hip[0], ((lm[23].y + lm[24].y) / 2) * c.height - hip[1]);
    if (d < dist) { dist = d; best = i; }
  });
  if (best < 0 || !r.segmentationMasks || !r.segmentationMasks[best]) {
    (r.segmentationMasks || []).forEach((m) => m.close());
    throw new Error("no outline could be found at the chosen moment");
  }
  const m = r.segmentationMasks[best];
  const mask = { w: m.width, h: m.height, d: m.getAsFloat32Array().slice() };
  r.segmentationMasks.forEach((q) => q.close());
  // body points in mask pixels (the mask is the size of the frame)
  const sx = mask.w / track.w;
  const sy = mask.h / track.h;
  const pts = rest.pts.map((q) => (q ? [q[0] * sx, q[1] * sy] : null));
  return addShadowFigure(mask, pts, side, `Shadow of ${current.file.name.replace(/\.[^.]+$/, "")}`, track.from + rest.t);
}

// A figure from a person's outline (mask, 0..1 per pixel) and body points (mask pixels): the leather image is
// stored like an imported image, the figure goes on the timeline, cut at the shoulder, elbow and neck.
export async function addShadowFigure(mask, pts, side, name, t = 0) {
  const fig = shadowFigure(mask, pts, side);
  const { w, h, d } = fig.crop;
  // leather: dark, opaque inside the outline, open at every punched hole
  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const g = out.getContext("2d");
  const img = g.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    if (!d[i]) continue;
    img.data[i * 4] = 52;
    img.data[i * 4 + 1] = 32;
    img.data[i * 4 + 2] = 20;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  g.globalCompositeOperation = "destination-out";
  for (const [x, y, rad] of fig.holes) {
    g.beginPath();
    g.arc(x, y, Math.max(0.8, rad), 0, 2 * Math.PI);
    g.fill();
  }
  const blob = await new Promise((res) => out.toBlob(res, "image/png"));
  const id = uid("img");
  await putBlob(id, blob);
  assetURL[id] = URL.createObjectURL(blob);
  S.project.assets[id] = { id, kind: "image", name, w, h };
  addPuppet(id);
  const it = itemById(S.sel.id);
  const { parts, hand } = fig.joints(() => uid("part"));
  it.parts = parts;
  it.hand = hand;
  it.shadowFrom = { t: Math.round(t * 100) / 100, holes: fig.holes.length };
  commit();
  return it;
}

async function apply(it, track, d, form, onChange, make = null) {
  const frames = cleanTrack(track);
  const seen = frames.filter((f) => f.pts[11] && f.pts[12] && f.pts[23] && f.pts[24]).length;
  if (seen < frames.length * 0.3) {
    form.querySelector(".vp-pct").textContent = `A person was seen in only ${seen} of ${frames.length} frames. Try a clip where the whole upper body is in view.`;
    form.querySelector("button[type=submit]").disabled = false;
    return;
  }
  if (make) {
    // the arm to cut is chosen first, as the figure is cut on that side
    const side = d.side === "L" || d.side === "R" ? d.side : motionRange(frames, "armL") >= motionRange(frames, "armR") ? "L" : "R";
    d.side = side;
    it = await make(frames, side);
  }
  checkpoint();
  if (d.fit) fitFigure(it, { makeId: () => uid("part") });
  else if (d.cut && cutParts(it).length === 0) {
    cutFigure(it, "arm");
    cutFigure(it, "head");
    S.rigEdit = null;
  }
  const parts = cutParts(it);
  const looks = facing(frames);
  const shows = shownFacing(it);
  const mirrored = Boolean(looks && shows && looks !== shows);
  // Motion starts at the playhead when that is inside the figure's clip, otherwise where the clip starts.
  const here = Math.round(S.t * FPS) / FPS;
  const start = here >= it.clip.start && here < it.clip.end ? here : it.clip.start;
  const result = retarget(frames, parts, {
    side: d.side,
    figureFrom: valueAt(it.props.position, start),
    figureHeight: ((S.project.screen.figure || 55) / 100) * FH * (it.props.scale.base[0] / 100),
    moveGain: d.walk ? 1 : 0,
    leanGain: d.lean ? 0.5 : 0,
    depthGain: d.depth ? 1 : 0,
    flipFigure: Boolean(it.flip),
    mode: d.mode,
    // A figure looking the other way from the person copies them as in a mirror.
    mirror: mirrored,
    width: track.w,
  });
  if (!d.walk) delete result.root.position;
  if (!d.lean) delete result.root.rotation;
  // Lean and depth add to what the figure already has at that moment.
  for (const name of ["rotation", "depth"]) {
    if (!result.root[name] || !it.props[name]) continue;
    const at = valueAt(it.props[name], start)[0];
    for (const k of result.root[name]) k.v = [Math.round((k.v[0] + at) * 10) / 10];
  }
  applyToItem(it, result, start);
  const length = (track.to - track.from);
  it.clip.end = Math.max(it.clip.end, start + length);
  S.project.duration = Math.max(S.project.duration, Math.ceil(start + length));
  it.video = { name: current.file.name, from: track.from, to: track.to, side: result.side, frames: frames.length, at: start };
  rememberVideo(it.id, current.file);
  commit();
  onChange();
  const dir = facing(frames);
  const msg = [
    `Read ${frames.length} frames; ${Object.keys(result.parts).length} part${Object.keys(result.parts).length === 1 ? "" : "s"} follow the video with ${result.stats.keys} keyframes, from ${start.toFixed(2)} s.`,
    `Following their ${result.side === "L" ? "left" : "right"} arm (it moves ${Math.round(motionRange(frames, result.side === "L" ? "armL" : "armR"))}°).`,
    dir ? `The person faces ${dir > 0 ? "right" : "left"} in the video${mirrored ? `, ${it.name} the other way, so the motion is copied as in a mirror` : ""}.` : "The person faces the camera, so the side view is a guess.",
    it.shadowFrom ? `${it.name} was cut from the video at ${it.shadowFrom.t.toFixed(2)} s, punched with ${it.shadowFrom.holes} holes, and jointed at the shoulder, elbow and neck.` : "",
    d.mode === "pose" ? "The arms copy the pose; the head copies only its movement." : "",
    result.stats.clipped ? `${result.stats.clipped} frames went past the joint limit of 90° and were held there.` : "",
    result.stats.unbound.length ? `Not moved (no matching body part): ${result.stats.unbound.join(", ")}.` : "",
  ].filter(Boolean).join(" ");
  const res = form.querySelector(".vp-result");
  res.hidden = false;
  res.textContent = msg;
  form.querySelector(".vp-pct").textContent = "Done. Press play to see it on the cloth.";
  const go = form.querySelector("button[type=submit]");
  go.textContent = "Close";
  go.disabled = false;
  form.onsubmit = (e) => {
    e.preventDefault();
    $("dlg-form").close();
  };
  toast(`${it.name} now moves like the video`);
}
