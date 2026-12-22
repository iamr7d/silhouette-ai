// Checks for js/showscript.js: the simple reader, the checker and the timing.
// Run: node test/test_showscript.mjs
import { readScene, checkSteps, timeSteps, aiPrompt, guardAI, MOVE_HELP } from "../js/showscript.js";

let fails = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) fails++;
};
const cast = ["Rama", "Sita", "Ravana", "Ganapati"];
const ids = Object.keys(MOVE_HELP);
const brief = (steps) => steps.map((s) => `${s.who}:${s.move}${s.together ? "+" : ""}`).join(" ");

let r = readScene("Rama enters from the left and bows to Sita.", cast);
check("enter from a side, then a pronoun-free second verb", brief(r.steps) === "Rama:enter-left Rama:bow", brief(r.steps));

r = readScene("Ravana looms in. He strikes Rama.", cast);
check("pronoun takes the last figure; struck figure recoils with the strike", brief(r.steps) === "Ravana:loom Ravana:strike Rama:recoil+", brief(r.steps));

r = readScene("Rama and Sita bow together.", cast);
check("two figures before the verb both do it", brief(r.steps) === "Rama:bow Sita:bow+", brief(r.steps));

r = readScene("Rama is struck and falls back", cast);
check("passive 'is struck' is a recoil, not a strike, and said twice is done once", brief(r.steps) === "Rama:recoil", brief(r.steps));

r = readScene("Sita trembles while Ravana looms. Sita vanishes.", cast);
check("'while' makes the second step start with the first", brief(r.steps) === "Sita:tremble Ravana:loom+ Sita:fade-out", brief(r.steps));

r = readScene("Enter Ganapati. The lamps are lit. Hanuman flies across.", cast);
check("stage-direction style 'Enter Ganapati'", r.steps[0]?.who === "Ganapati" && r.steps[0]?.move === "enter", brief(r.steps));
check("unknown words are listed, not guessed", r.unread.includes("The lamps are lit"), JSON.stringify(r.unread));
check("a figure not in the cast is left unread, not given to another figure", brief(r.steps) === "Ganapati:enter" && r.unread.includes("Hanuman flies across"), brief(r.steps) + " " + JSON.stringify(r.unread));

// The checker throws out what the studio cannot do.
const c = checkSteps([{ who: "rama", move: "bow" }, { who: "Hanuman", move: "fly" }, { who: "Sita", move: "moonwalk" }, { who: "Sita", move: "swing-parts" }], cast, ids, (n) => n === "Rama");
check("checker keeps a real figure, fixes its case", c.steps.length === 1 && c.steps[0].who === "Rama", brief(c.steps));
check("checker drops an unknown figure, an unknown move and parts it lacks", c.dropped.length === 3, c.dropped.map((d) => d.why).join(" | "));

// Timing: in order, a breath between, together steps start together, one figure never does two things at once.
const dur = (m) => ({ bow: 1.8, strike: 1.2, recoil: 1.4, loom: 1.2 })[m] ?? 2.5;
const cues = timeSteps([
  { who: "Ravana", move: "loom" },
  { who: "Ravana", move: "strike" },
  { who: "Rama", move: "recoil", together: true, lag: 0.4 },
  { who: "Ravana", move: "bow", together: true },
], dur, 10);
check("first cue at the start time", cues[0].t === 10, String(cues[0].t));
check("next cue after the first ends plus a breath", Math.abs(cues[1].t - 11.5) <= 0.04 + 1e-9, String(cues[1].t));
check("struck figure recoils 0.4 s into the strike", Math.abs(cues[2].t - cues[1].t - 0.4) <= 0.04 + 1e-9, String(cues[2].t));
check("a busy figure waits until its strike is done", cues[3].t >= cues[1].t + 1.2 - 1e-9, String(cues[3].t));

r = readScene("Ravana strikes Rama, who falls back. Sita is carried away to the right.", cast);
check("', who falls back' is the one struck, said once", brief(r.steps) === "Ravana:strike Rama:recoil+ Sita:exit-right", brief(r.steps));

r = readScene("Sita trembles while Ravana grows huge. Then she is carried away to the right.", cast);
check("a pronoun after a 'while' clause means the main figure", brief(r.steps) === "Sita:tremble Ravana:loom+ Sita:exit-right", brief(r.steps));

const g = guardAI([{ who: "Rama", move: "bow", together: true, words: "Rama bows" }, { who: "Ravana", move: "fly", together: false, words: "Hanuman flies across" }], ["Hanuman flies across."]);
check("AI guard drops a step taken from a sentence it left out", brief(g.steps) === "Rama:bow" && g.dropped.length === 1, brief(g.steps));
const lagged = checkSteps([{ who: "Ravana", move: "strike" }, { who: "Rama", move: "recoil", together: true }], cast, ids);
check("a recoil read together with a strike gets the 0.4 s reel", lagged.steps[1].lag === 0.4);

const p = aiPrompt("x", cast, ids);
check("the model may only name the cast and the movements", JSON.stringify(p.schema.properties.steps.items.properties.who.enum) === JSON.stringify(cast) && p.schema.properties.steps.items.properties.move.enum.length === ids.length);

console.log(fails ? `\n${fails} check(s) failed` : "\nAll checks passed");
process.exit(fails ? 1 : 0);
