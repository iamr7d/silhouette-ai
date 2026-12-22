# Silhouette.ai

A studio for shadow puppetry, in the browser. It begins with **Tholpavakoothu**, the leather shadow puppetry of Kerala
and Tamil Nadu, and also sets up wayang kulit, piying, Karagöz, tholu bommalata, togalu gombeyaata and Ravanachhaya.

**Live:** https://rahulrajpv.me/silhouette-ai/ · the studio: https://rahulrajpv.me/silhouette-ai/studio.html

A show is staged the way it is performed: a long cotton cloth lit by a row of lamps (21 clay lamps on the vilakku madam
for Tholpavakoothu), and leather figures held against it on sticks. Figures, lamps, story and sound sit on one timeline,
keyframed like a film edit, and the same timeline can drive servos and lamps on an Arduino for real puppets.

## What it does

- **The real screen.** Each tradition's cloth at its real proportions, lit by any number of lamps (clay chirattas,
  brass deepams, oil lamps, bulbs, LEDs, spots, gels), each placed, dimmed and coloured over time.
- **Front and back.** Watch from the audience's side, where the figures are shadows, or from the puppeteers' side,
  mirrored, with the lamps before you.
- **A timeline for figures.** Keyframes for position, tilt, scale, opacity and distance from the cloth (a figure drawn
  back toward the lamps casts a larger, softer shadow), with movements such as walk, bow, strike and loom.
- **3D figures with moving parts.** Each figure is a leather plate that can turn and tilt in space. Cut it into parts
  (head, arm, elbow, legs or a free shape) that turn on their joints, shape the parts on the screen, and see the figure
  in 3D (double-click it).
- **Story and sound.** Scenes with narration, the music of the night, and title cards.
- **Motors.** Drive servos and lamps on an Arduino over Web Serial from the timeline, and perform live with inputs
  from the puppeteer's own controls. See [`hardware/`](hardware/) for the sketch and wiring.
- **Malayalam.** The landing page reads in English or Malayalam (Rachana and Manjari).

## From a video to a real puppet

A short ordinary video of a person becomes a shadow figure, a performance, and a real figure to cut and perform by
hand. The video is read in the browser and never uploaded; only a file you choose is used, never a camera.

- **Puppet from video** (File menu). Body points from the video drive a figure's cut parts. The traditional figures
  (Rama, Ravana) get their leather joints and copy the pose: each part points where the person's arm does. Walking,
  leaning and distance from the camera can carry over too. The motion lands on the timeline as editable keyframes.
- **Your own shadow from video.** The person's own outline, at a moment their arm is held out and still, becomes the
  figure: punched like a leather figure and jointed at the shoulder, elbow and neck.
- **Cut file.** Any jointed figure as a real-size SVG for a laser cutter or scissors: every piece traced, punched holes
  kept down to 1 mm, an overlap disc and rivet hole at each joint, a stick hole at the hand, and a check that every
  piece holds together.
- **Cue view.** A full-screen view for the puppeteer at the lamp: the video and the pose now side by side, the next
  four moves with countdowns and turn arrows, seen from behind the cloth or from the audience, at quarter, half or full
  speed.

## A show from words

**File → Show from words…** reads a scene written in plain English, such as *"Rama enters from the left and bows.
Ravana looms in from the right and strikes Rama, who falls back."*, into cues: one figure doing one of the studio's
own movements (enter, exit, walk, bow, strike, recoil, loom, press, fly, tremble, sway, fade in or out, swing the
jointed parts). The cues are placed from the playhead with the same code as the "Add movement" menu, so each can be
changed by hand, and Undo takes the whole scene back in one step.

- A **simple reader** of keywords works anywhere, with no model.
- If you run an [Ollama](https://ollama.com) model yourself (on this computer, or on your own workstation through a
  port forward), the window also asks it and shows its reading beside the simple reader's. Nothing goes to a paid
  service.
- Either way a **check** keeps only figures in the show and movements the studio has. A sentence about someone not
  in the show is listed as left out, never given to another figure.
- A figure still off the cloth when the scene asks it to bow or loom walks on first, and between its cues it holds
  still.

This follows how prompt-driven video editors are built (an AI writes a plan in a fixed action language, plain code
carries it out, and person and AI edit the same timeline).

So far this has run on drawn test data and one real clip; the joints of the traditional figures are a first reading
of the museum images, still to be checked with a pulavar.

## Run it

It is a static site with no build step. Serve the folder and open it:

```bash
python serve.py
```

then visit http://localhost:8765 (the landing page) or http://localhost:8765/studio.html (the studio). `serve.py`
turns off caching so changes show straight away. Web Serial (for motors) needs Chrome or Edge.

The video tools have tests that run in Node, with no browser:

```bash
node test/test_retarget.mjs; node test/test_fabricate.mjs; node test/test_cues.mjs; node test/test_shadowfig.mjs; node test/test_showscript.mjs
```

## Layout

| Path | What it is |
| --- | --- |
| `index.html`, `landing.css`, `landing.js` | The landing page: the night is played on the cloth as you scroll |
| `studio.html`, `style.css`, `js/` | The studio (`main.js` wiring, `stage.js` the screen, `rig.js` cut parts, `view3d.js` the 3D view, `motors.js`, `panels.js`, `timeline.js`, `audio.js`, `library.js`, `core.js`) |
| `js/video.js`, `retarget.js`, `rigfit.js`, `shadowfig.js` | From a video to a figure: reading the body points, cleaning and copying the motion, the traditional figures' joints, your own shadow |
| `js/fabricate.js`, `cutfile.js`, `cues.js`, `cueview.js` | The cut file and the cue view |
| `js/showscript.js`, `promptshow.js` | A show from words: the readers, the check, the timing, and its window |
| `test/` | Node tests for the video tools and the show from words |
| `assets/puppets/` | Figures cut out from museum photographs; `punched/` their punched-leather shadows |
| `hardware/` | Arduino sketch (PCA9685 servo driver) and wiring notes |
| `tools/` | Figure cut-out and punching scripts, and the scripts that render the project films |

## Credits

With thanks to **Vipin Viswanathan Pulavar** for the first lessons in Tholpavakoothu and his mentoring, and to
**Hooman Samani**, UAL Creative Computing Institute, for guidance on robotics. And with respect to the pulavars,
puppeteers and lamp keepers of Kerala's koothumadams, who made this art and have carried it for generations.

Full credits, sources and licences are in [CREDITS.md](CREDITS.md).

## Licence

The code is released under the [MIT Licence](LICENSE). The other material keeps its own terms:

- **Figures:** photographs by Daderot of figures in the Museu do Oriente, Lisbon, Wikimedia Commons, CC0 1.0. The
  punched shadows in `assets/puppets/punched/` are derived from them.
- **Body points:** MediaPipe Pose Landmarker (Google), Apache License 2.0, loaded from jsDelivr and Google's model
  storage when a video is read.
- **Fonts:** Geist, Cinzel, Cormorant Garamond, Marcellus, Manjari and Rachana, all SIL Open Font License 1.1.
- **The Tholpavakoothu recording** (`assets/audio/pavakkoothu.mp3`): its performers and source are still to be credited;
  it is not covered by the MIT licence.
- **The UAL Creative Computing Institute logo** belongs to University of the Arts London and is not covered by the MIT
  licence.

Rahulraj P V · UAL Creative Computing Institute, London
