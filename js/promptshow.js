// The "Show from words" window: write a scene in plain English, read it into cues (by the simple reader, or by an
// AI model the person runs themselves), check the cues, and place them on the timeline from the playhead. Each
// cue is written with the same movement code as the "Add movement" menu, in one undoable step.
import { $, S, FW, ICON, checkpoint, commit, esc, getProp, tc, toast, valueAt } from "./core.js";
import { MOVES, applyMove } from "./library.js";
import { MOVE_HELP, checkSteps, readAI, readScene, timeSteps } from "./showscript.js";

const AI_KEY = "shadow-studio-ai";
const AI_DEFAULT = { use: true, url: "http://127.0.0.1:11460", model: "qwen3-vl:8b-instruct-q8_0" };
const aiSettings = () => ({ ...AI_DEFAULT, ...(JSON.parse(localStorage.getItem(AI_KEY) || "null") || {}) });

const figures = () => S.project.items.filter((it) => it.kind === "puppet");
const moveById = (id) => MOVES.find((m) => m.id === id);

// "enter" and "exit" without a side take the wing nearer to where the figure stands at that moment.
function sided(owner, move, t) {
  if (move !== "enter" && move !== "exit") return move;
  const [x] = valueAt(getProp(owner, "position"), t);
  if (move === "enter") return x < -200 ? "enter-left" : x > FW + 200 ? "enter-right" : x < FW / 2 ? "enter-left" : "enter-right";
  return x < FW / 2 ? "exit-left" : "exit-right";
}

// A figure still off the cloth when the scene asks it to bow or loom would do so unseen: it enters first, from
// the wing it waits in. After it exits it is off again.
function onCloth(steps, start) {
  // Where each figure is when its first cue comes, from a first timing of the steps as written.
  const firstAt = new Map();
  for (const c of timeSteps(steps, durOf, start)) if (!firstAt.has(c.who)) firstAt.set(c.who, c.t);
  const on = new Map();
  const out = [];
  for (const st of steps) {
    if (!on.has(st.who)) {
      const owner = figures().find((it) => it.name === st.who);
      const [x] = valueAt(getProp(owner, "position"), firstAt.get(st.who) ?? start);
      on.set(st.who, x > -200 && x < FW + 200);
    }
    const entering = st.move.startsWith("enter");
    if (!on.get(st.who) && !entering) out.push({ who: st.who, move: "enter", together: st.together, lag: st.lag, from: `(off the cloth, so enters first) ${st.from}` });
    out.push(on.get(st.who) || entering ? st : { ...st, together: false, lag: 0 });
    on.set(st.who, !st.move.startsWith("exit"));
  }
  return out;
}

// Puts a key at time t holding the value of the last key at or before t, so nothing later pulls on it.
function hold(pr, t) {
  if (!pr || !pr.keys.length) return;
  const tt = Math.round(t * 25) / 25;
  if (pr.keys.some((k) => Math.abs(k.t - tt) < 1e-6)) return;
  const before = pr.keys.filter((k) => k.t <= tt);
  const v = before.length ? before[before.length - 1].v : pr.keys[0].v;
  pr.keys.push({ t: tt, v: v.slice(), i: "ease" });
  pr.keys.sort((a, b) => a.t - b.t);
}

const durOf = (id) => moveById(id === "enter" ? "enter-left" : id === "exit" ? "exit-left" : id)?.dur ?? 2;

export function openPromptShow() {
  const cast = figures().map((it) => it.name);
  if (!cast.length) return toast("Add a figure to the show first, then write its scene");
  const ai = aiSettings();
  const start = S.t;
  const dlg = $("dlg-form");
  dlg.innerHTML = `<form class="mform ps" novalidate>
    <div class="dlg-head">Show from words<button type="button" class="ib" data-close title="Close">${ICON.close}</button></div>
    <div class="mbody">
      <p class="ps-lead">Write what happens, one action at a time. The figures in this show are ${cast.map((n) => `<b>${esc(n)}</b>`).join(", ")}. Cues start at the playhead, ${tc(start)}.</p>
      <textarea class="text ps-text" rows="5" name="scene" placeholder="Rama enters from the left and bows. Ravana looms in from the right and strikes Rama, who falls back. Sita trembles, then she is carried away to the right."></textarea>
      <p class="ps-moves">Movements it knows: ${Object.entries(MOVE_HELP).map(([id, h]) => `<b>${esc(id)}</b> ${esc(h)}`).join("; ")}.</p>
      <label class="mrow chk"><input type="checkbox" name="use" ${ai.use ? "checked" : ""}> Also ask an AI model, and show its reading beside the simple reader's</label>
      <label class="mrow"><span class="ml">Model address</span><span class="mc"><input class="text" name="url" value="${esc(ai.url)}"></span><span class="mh">an Ollama server you run: this computer, or your workstation through a port forward</span></label>
      <label class="mrow"><span class="ml">Model</span><span class="mc"><input class="text" name="model" value="${esc(ai.model)}"></span></label>
      <div class="ps-go"><button type="button" class="btn" data-read>Read the scene</button><span class="ps-status"></span></div>
      <div class="ps-cues"></div>
    </div>
    <div class="mfoot"><button type="button" class="btn" data-close>Close</button><button type="submit" class="btn primary" disabled>Place on the timeline</button></div>
  </form>`;
  const form = dlg.querySelector("form");
  const place = form.querySelector("button[type=submit]");
  const status = form.querySelector(".ps-status");
  const out = form.querySelector(".ps-cues");
  dlg.querySelectorAll("[data-close]").forEach((b) => { b.onclick = () => dlg.close(); });
  let cues = [];

  const ids = MOVES.map((m) => m.id);
  const hasParts = (name) => (figures().find((it) => it.name === name)?.parts || []).length > 0;
  let readings = [];
  let shown = 0;

  // One reading: its cues, what it left out and what the check threw out.
  const reading = (label, got) => {
    const checked = checkSteps(got.steps, cast, ids, hasParts);
    checked.steps = onCloth(checked.steps, start);
    const dropped = [...(got.dropped || []), ...checked.dropped];
    return { label, cues: timeSteps(checked.steps, durOf, start), unread: got.unread, dropped };
  };

  const render = () => {
    const r = readings[shown];
    cues = r ? r.cues : [];
    if (!r) return void (out.innerHTML = "");
    const pick = readings.length > 1
      ? `<div class="ps-pick">${readings.map((x, k) => `<button type="button" class="btn${k === shown ? " primary" : ""}" data-pick="${k}">${esc(x.label)}: ${x.cues.length} cue${x.cues.length === 1 ? "" : "s"}${x.unread.length + x.dropped.length ? `, ${x.unread.length + x.dropped.length} left out` : ""}</button>`).join("")}</div>`
      : "";
    const rows = cues.map((c) => `<tr><td>${tc(c.t)}</td><td>${esc(c.who)}</td><td>${esc(c.move)}</td><td class="ps-from">${esc(c.from)}</td></tr>`).join("");
    out.innerHTML = pick +
      `<p>${esc(r.label)}: ${cues.length} cue${cues.length === 1 ? "" : "s"}${cues.length ? `, ${tc(cues[0].t)} to ${tc(Math.max(...cues.map((c) => c.t + c.dur)))}` : ""}.</p>` +
      (cues.length ? `<table class="cf-table"><tr><th>At</th><th>Figure</th><th>Movement</th><th>From the words</th></tr>${rows}</table>` : "") +
      (r.unread.length ? `<p class="cf-warn">Left out, because no figure or movement fits: ${r.unread.map((u) => `“${esc(u)}”`).join(", ")}</p>` : "") +
      (r.dropped.length ? `<p class="cf-warn">Thrown out by the check: ${r.dropped.map((d) => esc(d.why)).join("; ")}</p>` : "") +
      (cues.length ? "<p>Check the list before placing it. Placing replaces each figure's keyframes during its part of the scene; Undo takes it all back in one step.</p>" : "");
    out.querySelectorAll("[data-pick]").forEach((b) => { b.onclick = () => { shown = Number(b.dataset.pick); render(); }; });
    place.disabled = !cues.length;
  };

  // Both readers read the scene; the reading that leaves less out is shown first (the simple reader on a tie),
  // and the other is one click away.
  const read = async () => {
    const text = form.scene.value.trim();
    if (!text) return void (status.textContent = "Write a scene first.");
    const set = { use: form.use.checked, url: form.url.value.trim().replace(/\/+$/, ""), model: form.model.value.trim() };
    localStorage.setItem(AI_KEY, JSON.stringify(set));
    readings = [reading("Simple reader", readScene(text, cast))];
    shown = 0;
    render();
    if (set.use) {
      status.textContent = "Asking the AI model too…";
      try {
        readings.push(reading(`AI model (${set.model})`, await readAI(text, cast, ids, { url: set.url, model: set.model })));
        const lost = (x) => x.unread.length + x.dropped.length;
        shown = lost(readings[1]) < lost(readings[0]) ? 1 : 0;
        status.textContent = "";
      } catch (err) {
        status.textContent = `The AI model did not answer (${err.name === "AbortError" ? "it took too long" : err.message}), so this is the simple reader's reading.`;
      }
      render();
    }
  };
  form.querySelector("[data-read]").onclick = read;

  form.onsubmit = (e) => {
    e.preventDefault();
    if (!cues.length) return;
    checkpoint();
    const P = S.project;
    // The scene owns its time: each figure's old keyframes from its first cue to the end of its last are cleared,
    // so the cues play as read. Keyframes after the scene are kept, and the figure moves on toward them.
    const PATHS = ["position", "rotation", "depth", "opacity"];
    for (const name of new Set(cues.map((c) => c.who))) {
      const owner = figures().find((it) => it.name === name);
      const mine = cues.filter((c) => c.who === name);
      const a = mine[0].t;
      const b = Math.max(...mine.map((c) => c.t + c.dur));
      for (const path of PATHS) {
        const pr = getProp(owner, path);
        if (pr) pr.keys = pr.keys.filter((k) => k.t < a - 1e-6 || k.t > b + 1e-6);
      }
    }
    for (const c of cues) {
      const owner = figures().find((it) => it.name === c.who);
      const mv = moveById(sided(owner, c.move, c.t));
      if (!owner || !mv) continue;
      // Between cues a figure holds still: without this hold it would drift toward keyframes after the scene.
      for (const path of PATHS) hold(getProp(owner, path), c.t);
      applyMove(owner, mv, c.t);
      if (c === cues.filter((x) => x.who === c.who).at(-1)) for (const path of PATHS) hold(getProp(owner, path), c.t + mv.dur);
      // The figure must be on the timeline for the whole movement.
      owner.clip.start = Math.min(owner.clip.start, c.t);
      owner.clip.end = Math.max(owner.clip.end, c.t + mv.dur + 0.5);
      P.duration = Math.max(P.duration, owner.clip.end);
    }
    commit();
    dlg.close();
    toast(`${cues.length} cue${cues.length === 1 ? "" : "s"} placed from ${tc(cues[0].t)}`);
  };
  dlg.showModal();
  form.scene.focus();
}
