// A show from words: turns a short scene written in plain English ("Rama enters from the left and bows. Ravana
// looms in and strikes Rama.") into cues, each one a figure and one of the studio's own movements. Nothing here
// draws or edits the show: readScene and readAI only read, checkSteps only checks, and timeSteps only places
// the cues in time. The studio then writes each cue with the same movement code as the "Add movement" menu, so
// every cue can be changed by hand afterwards.
//
// Two readers give the same kind of answer: a simple reader of keywords that works anywhere, and, if the person
// runs one on their own computer, a local language model (Ollama) that is asked to choose only from the cast and
// the list of movements. Whichever answers, checkSteps throws out any figure or movement that does not exist, so a
// reader can never invent a step the studio cannot perform.

// Which words call which movement. Order matters: "is struck" must be read before "strike".
export const MOVE_WORDS = [
  ["recoil", /\b(is (struck|hit|slapped)|gets (struck|hit)|recoils?|reels?|falls? back|staggers?|flinch(es)?)\b/],
  ["enter-left", /\b(enters?|comes? in|walks? in|arrives?|steps? in)\b[^.]*\bleft\b/],
  ["enter-right", /\b(enters?|comes? in|walks? in|arrives?|steps? in)\b[^.]*\bright\b/],
  ["exit-left", /\b(exits?|leaves?|goes? (off|away|out)|walks? (off|away|out)|departs?|runs? (off|away)|is (carried|taken|dragged) (off|away))\b[^.]*\bleft\b/],
  ["exit-right", /\b(exits?|leaves?|goes? (off|away|out)|walks? (off|away|out)|departs?|runs? (off|away)|is (carried|taken|dragged) (off|away))\b[^.]*\bright\b/],
  ["enter", /\b(enters?|comes? in|walks? in|arrives?|steps? in)\b/],
  ["exit", /\b(exits?|leaves?|goes? (off|away|out)|walks? (off|away|out)|departs?|runs? (off|away)|is (carried|taken|dragged) (off|away))\b/],
  ["strike", /\b(strikes?|attacks?|hits?|lunges?|stabs?|slaps?|fights?|charges?)\b/],
  ["bow", /\b(bows?|greets?|salutes?|prays?|bends?)\b/],
  ["loom", /\b(looms?|towers?|grows? huge|draws? back)\b/],
  ["press", /\b(presses?|sharpens?|comes? close|comes? near)\b/],
  ["fly", /\b(fl(y|ies)|soars?|leaps? across|jumps? across)\b/],
  ["tremble", /\b(trembles?|shakes?|shivers?|quakes?|is afraid|fears?)\b/],
  ["sway", /\b(sways?|dances?|rocks?)\b/],
  ["walk", /\b(walks?|goes?|moves?|crosses|steps?|wanders?|searches)\b/],
  ["fade-in", /\b(appears?|fades? in|is seen)\b/],
  ["fade-out", /\b(vanishes|disappears?|fades?( out| away)?)\b/],
  ["swing-parts", /\b(waves?|swings? (his|her|their) arms?|gestures?)\b/],
];

// Plain descriptions of the movements, for the language model and the dialog.
export const MOVE_HELP = {
  "enter-left": "comes onto the cloth from the left wing",
  "enter-right": "comes onto the cloth from the right wing",
  "exit-left": "leaves the cloth to the left wing",
  "exit-right": "leaves the cloth to the right wing",
  walk: "walks a few steps toward the middle of the cloth",
  bow: "bows forward and rises again",
  strike: "lunges forward to strike and returns",
  recoil: "is struck: jumps back, blurred for a moment",
  loom: "draws back from the cloth so its shadow grows huge and soft",
  press: "comes up to the cloth so its shadow is sharp again",
  fly: "flies across the cloth in an arc",
  tremble: "trembles in fear",
  sway: "sways gently, as in dance or thought",
  "fade-in": "appears out of nothing",
  "fade-out": "vanishes",
  "swing-parts": "swings its jointed arms",
};

const TOGETHER = /^\s*(while|as|meanwhile|at the same time|together)\b|\b(at the same time|together|meanwhile)\b/;

// Splits a scene into short clauses: one action each. "and" splits only when a new verb follows it, which the
// move words decide later, so "Rama and Sita bow" stays one clause.
function clauses(text) {
  const out = [];
  for (const sentence of String(text).split(/[.;!?\n]+/)) {
    const parts = sentence.split(/,|\bthen\b|\band then\b|\band\b(?=\s+(?:he|she|they|it|then)\b)|\band\b(?=\s+\w+s\b)|(?=\b(?:while|meanwhile|as)\s)/i);
    for (const p of parts) if (p && p.trim()) out.push(p.trim());
  }
  return out;
}

// Finds the cast named in a clause, in the order they are written. A name matches whole or by its first word,
// so "Ravana" finds "Ravana the demon king".
function namesIn(clause, cast) {
  const low = ` ${clause.toLowerCase()} `;
  const hits = [];
  for (const name of cast) {
    const keys = [name.toLowerCase(), name.toLowerCase().split(/\s+/)[0]];
    let at = -1;
    for (const k of keys) {
      const m = new RegExp(`[^a-z]${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^a-z]`).exec(low);
      if (m && (at < 0 || m.index < at)) at = m.index;
    }
    if (at >= 0) hits.push({ name, at });
  }
  return hits.sort((a, b) => a.at - b.at);
}

// The simple reader. Returns { steps, unread }: steps are { who, move, together, from } and unread lists the
// clauses it could not turn into a step, so the person sees what was left out instead of a guess.
export function readScene(text, cast) {
  const steps = [];
  const unread = [];
  let last = [];
  let lastObject = null;
  for (const c of clauses(text)) {
    const low = c.toLowerCase();
    const named = namesIn(c, cast);
    let found = null;
    let verbAt = Infinity;
    for (const [id, re] of MOVE_WORDS) {
      const m = re.exec(low);
      if (m) {
        found = id;
        verbAt = m.index; // namesIn gives each name its place in the clause too
        break;
      }
    }
    if (!found) {
      unread.push(c);
      continue;
    }
    const move = found;
    // Those named before the verb do it; those after it are its object ("Rama bows to Sita": only Rama bows).
    let who = named.filter((h) => h.at < verbAt).map((h) => h.name);
    const after = named.filter((h) => h.at >= verbAt).map((h) => h.name);
    const target = move === "strike" ? after.find((n) => !who.includes(n)) || null : null;
    // "Enter Rama" or "Exit Sita", in the bare form of a stage direction, names who after the verb.
    const direction = /^(enter|exit|exeunt)\b/.test(low.slice(verbAt));
    if (!who.length && direction && after.length) who = [after[0]];
    // Someone named before the verb who is not in the cast ("Hanuman flies across") is left unread, never given
    // to another figure.
    const stranger = !who.length && /\b(?!(?:The|A|An|And|Then|He|She|They|It|While|As|Meanwhile|Now|Slowly|Suddenly)\b)[A-Z][a-z]+/.test(c.slice(0, verbAt));
    if (stranger) {
      unread.push(c);
      continue;
    }
    // ", who falls back" is about the one just named after a verb, not the one who acted.
    if (!who.length && /^who\b/.test(low) && lastObject) who = [lastObject];
    // Otherwise a clause with nobody before its verb carries on from the last figure ("and bows to Sita").
    if (!who.length) who = last;
    if (!who.length) {
      unread.push(c);
      continue;
    }
    const together = TOGETHER.test(low) && steps.length > 0;
    const prev = steps[steps.length - 1];
    if (who.length === 1 && prev && prev.who === who[0] && prev.move === move) continue; // "is struck and falls back"
    who.forEach((w, i) => steps.push({ who: w, move, together: together || i > 0, from: c }));
    if (target) steps.push({ who: target, move: "recoil", together: true, lag: 0.4, from: c });
    // A "while" or "as" clause is a side note: "Sita trembles while Ravana looms. Then she..." still means Sita.
    if (!together) last = who;
    lastObject = after.find((n) => !who.includes(n)) || null;
  }
  return { steps, unread };
}

// Keeps only steps the studio can perform: a figure in the cast and a movement in the list. A figure without
// jointed parts cannot swing them. Returns { steps, dropped } with a reason for each dropped step.
export function checkSteps(steps, cast, moveIds, hasParts = () => true) {
  const ok = [];
  const dropped = [];
  const byLow = new Map(cast.map((n) => [n.toLowerCase(), n]));
  for (const s of steps || []) {
    const who = byLow.get(String(s?.who || "").toLowerCase().trim());
    const move = String(s?.move || "").toLowerCase().trim();
    if (!who) dropped.push({ ...s, why: `no figure called "${s?.who ?? ""}" in this show` });
    else if (move !== "enter" && move !== "exit" && !moveIds.includes(move)) dropped.push({ ...s, why: `"${s.move}" is not one of the movements` });
    else if (move === "swing-parts" && !hasParts(who)) dropped.push({ ...s, who, why: `${who} has no jointed parts to swing` });
    else {
      // The struck figure reels a moment into the blow, whoever read the scene.
      const afterStrike = move === "recoil" && s.together && ok.length && ok[ok.length - 1].move === "strike";
      const lag = Number(s.lag) > 0 ? Number(s.lag) : afterStrike ? 0.4 : 0;
      ok.push({ who, move, together: !!s.together, lag, from: s.from || "" });
    }
  }
  return { steps: ok, dropped };
}

// Places checked steps in time from `start` seconds. A step runs after the one before it ends, with a short
// breath between; a step marked together starts with the one before it (plus its lag). One figure never has
// two movements at once: a figure still busy waits until it is free. Returns cues { who, move, t, dur, from }.
export function timeSteps(steps, durOf, start = 0, gap = 0.3) {
  const cues = [];
  const freeAt = new Map();
  let cursor = start;
  let prevStart = start;
  for (const s of steps) {
    const dur = durOf(s.move);
    let t = s.together && cues.length ? prevStart + (s.lag || 0) : cursor;
    t = Math.max(t, freeAt.get(s.who) ?? -Infinity);
    t = Math.round(t * 25) / 25; // on a frame
    cues.push({ who: s.who, move: s.move, t, dur, from: s.from });
    freeAt.set(s.who, t + dur);
    prevStart = t;
    cursor = Math.max(cursor, t + dur + gap);
  }
  return cues;
}

// The prompt for a local language model. It may answer only with JSON that names cast and movements from these
// lists; checkSteps still checks the answer.
export function aiPrompt(text, cast, moveIds) {
  const moves = moveIds.map((id) => `- ${id}: ${MOVE_HELP[id] || id}`).join("\n");
  return {
    system:
      "You turn a short shadow puppet scene into a list of steps for a puppet studio. " +
      "Use only these figures: " + cast.join(", ") + ".\n" +
      "Use only these movements:\n" + moves + "\n" +
      "One step is one figure doing one movement. Keep the order of the scene. " +
      'Set "together" to false for almost every step: a step follows the one before it. ' +
      'Set "together" to true only when the scene says two things happen at once (words such as while, as, at the same time, together), ' +
      "and for the recoil of a figure that is struck. " +
      "When one figure strikes another, add a recoil step for the one struck, right after the strike. " +
      "If the scene names a figure that is not in the list, give it no steps and do not give its action to another figure: put that sentence in left_out. " +
      "Put any sentence that no movement fits in left_out too. " +
      'In "words", copy the exact words of the scene that each step comes from. Answer with JSON only.',
    user: text,
    schema: {
      type: "object",
      properties: {
        steps: {
          type: "array",
          items: {
            type: "object",
            properties: { who: { type: "string", enum: cast }, move: { type: "string", enum: moveIds }, together: { type: "boolean" }, words: { type: "string" } },
            required: ["who", "move", "together", "words"],
          },
        },
        left_out: { type: "array", items: { type: "string" } },
      },
      required: ["steps", "left_out"],
    },
  };
}

// Asks an Ollama model the person runs themselves: on this computer, or on their own workstation through a port
// forward. Returns { steps, unread } like readScene, or throws so the caller can fall back to the simple reader.
export async function readAI(text, cast, moveIds, { url = "http://127.0.0.1:11434", model = "qwen3.5:4b", timeoutMs = 60000 } = {}) {
  const p = aiPrompt(text, cast, moveIds);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(`${url}/api/chat`, {
      method: "POST",
      signal: ctl.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        stream: false,
        think: false,
        format: p.schema,
        options: { temperature: 0 },
        messages: [{ role: "system", content: p.system }, { role: "user", content: p.user }],
      }),
    });
    if (!r.ok) throw new Error(`the local model answered ${r.status}`);
    const j = await r.json();
    const parsed = JSON.parse(j.message?.content || "{}");
    const unread = (parsed.left_out || []).map(String);
    return { ...guardAI(parsed.steps || [], unread), unread };
  } finally {
    clearTimeout(timer);
  }
}

// A model can say it left a sentence out and still give that sentence's action to someone else ("Hanuman flies
// across" left out, then "Ravana: fly"). A step whose words come from a sentence it left out is dropped.
export function guardAI(steps, unread) {
  const norm = (x) => String(x || "").toLowerCase().replace(/[^a-z ]+/g, " ").replace(/\s+/g, " ").trim();
  const out = norm(unread.join(" | ")) ? unread.map(norm).filter(Boolean) : [];
  const kept = [];
  const dropped = [];
  for (const s of steps) {
    const w = norm(s.words);
    if (w && out.some((u) => u.includes(w) || w.includes(u))) dropped.push({ ...s, why: `"${s.words}" was left out, yet given to ${s.who}` });
    else kept.push({ ...s, from: s.words || "" });
  }
  if (kept.length) kept[0].together = false;
  return { steps: kept, dropped };
}
