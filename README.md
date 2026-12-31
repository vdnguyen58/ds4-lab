# DS4 and DS5 Lab

A bench tester for PlayStation DualShock 4 and DualSense (DS5) controllers, in the browser: https://vdnguyen58.github.io/ds4-lab/

It records every input report (about 250 per second over USB), walks you through a test, and gives each stick a verdict. It also checks the motion sensors, vibration, lights and headphone jack. It never stores anything in the controller, and it has no calibration (use [dualshock-tools](https://dualshock-tools.github.io) for that). It makes no network calls; recordings stay in your browser.

Needs Chrome on a computer and a USB cable.

## Use

1. Plug the controller in and click **Connect controller**, then pick it in Chrome's list. Chrome may ask again each time you plug a controller in. A page refresh reconnects by itself.
2. Type the unit label, for example `#14`.
3. Click **Run full test** and follow the prompts. Each step ends by itself when it has enough data.
4. Read the report. **TO REDO** names the steps that need another go: click the step to repeat it. The last good attempt counts.
5. Unplug. The session is saved and closed, and the label is cleared for the next unit.

**Start collecting** records without the guide; the analysis then finds the rests, flicks and circles by itself. Sessions are saved about once a second, so a crash or refresh loses at most the last second.

## DualSense (DS5)

The page recognises the controller and uses the same steps and checks. Differences:

- Step F also asks for Mute, and Share is called Create. The touchpad is taller (0-1079).
- **The limits are provisional**: they were calibrated on DS4s. The report says so, and also warns when the controller does not send 250 reports per second.
- The **Controller** section shows the board, colour, serial number, firmware, battery voltage, the 12 stick calibration numbers and, from firmware update 0x0453 on, the usage counters. They are read once, when the controller connects, and saved with the session. The JSON export contains the serial number; the CSV does not.
- **Possible clone**: the firmware date is in the future, or the controller does not answer the stick calibration question. It then gets no more questions.
- **DualSense Edge** (the pro version) is recognised, but not supported yet: the page shows a warning and does not open it.

A DS5 only tells these things when asked, so the page sends it four questions (`QUERIES` in `js/ds5.js`), all of which only read. Over Bluetooth nothing is sent.

## Vibration, lights and sound

Steps I to K make the controller do something and ask what you saw, felt or heard. `js/outputs.js` is the complete list of what may be sent, and `test/safety.test.js` checks every byte of it. Nothing is stored in the controller, each step switches everything off again, and vibration and sound stop by themselves after 4 s. The adaptive triggers are never used. A DS5 needs USB for this; a DS4 also vibrates and lights up over Bluetooth, but the tone needs USB. A possible clone gets no tone.

A DS5 makes the headphone tone itself. A DS4 V2 (09cc) is a USB sound card, so the page plays the tone; Chrome only shows it that sound output after you allow the microphone. The microphone is closed at once and nothing is recorded.

A DS4 V1 (05c4) is not a USB sound card: it has a single USB interface, for buttons and sticks, where a V2 has three more for audio. No setting changes that, so step K only checks that a V1 notices the plug, and the report says `HEADPHONE JACK: NOT TESTED | V1 does not play USB audio on this computer`. Test the sound on a PS4.

Backlog: battery rundown for the DS5; trigger resistance, speaker, microphone; calibration; the DualSense Edge.

## Battery rundown (DS4)

A DS4 reports its battery in steps of 10%, estimated from the voltage, so a short test cannot tell a good battery from a worn one. This test measures how long a full one lasts under a fixed load: both motors at 128 of 255 and a white light bar, sent again every 2 s. It takes hours. Lay the controller on something soft.

**Before the first run:** pair the controller with the computer (hold Share and PS until the light bar flashes), click **Battery rundown**, then **Connect controller**, and pick it. Chrome remembers a DS4 connected by Bluetooth, so later runs start by themselves. It forgets a DS4 on USB at every unplugging, so there you have to pick it again.

1. Plug the controller in, click **Battery rundown**, type the unit label and click **Charge first, then start by itself**. If the page saw this controller full within the last 15 minutes and it is already on Bluetooth, click **Start** instead. "Full" on the cable is what counts: a real V2 that was full there read only 8 or 9 of 10 as soon as it was unplugged. The report notes that.
2. It beeps at **Full: unplug and press PS**. The clock starts when the controller connects by Bluetooth without the cable.
3. Leave it alone until it switches off. That is the end of the run. **On a Mac, first hold L2 about half down with a rubber band** (see below).
4. Plug it in through the FNB58 with its Ah counter reset. On a charger, press PS so that the page sees the controller; on this computer, click **Connect controller**. It beeps when the controller says it is full again: type in the Ah.
5. **Save as baseline** on a run with a new battery, once for V1 and once for V2. Later runs of that model with the same load get a percentage: OK from 80%, WORN from 60%, REPLACE below. Load and limits can be changed on the page.

Two or more controllers can run at the same time, each with its own log. They are told apart by the factory calibration of their motion sensors, because a page cannot see the Bluetooth address.

**The rubber band.** macOS switches a Bluetooth controller off after 15 minutes without a button press, and vibration alone does not count. With a rubber band that holds L2 partly down, the motors make its value wobble, and that does. On a real V2, two connections without the band ended after exactly 900 s; with it (L2 between 180 and 184 of 255) the controller stayed connected for more than 22 minutes, when the check ended. L2 must not be pressed all the way: there it cannot wobble. Use the band in every run, also for the baseline. The page beeps and asks for a button after 12 minutes without any change, and a run that macOS cut off is INVALID.

**Keep the tab in front and the computer awake.** The page keeps the screen on while it is in front, and it logs from the controller's own reports, so a dark screen alone does no harm. A computer that sleeps does. Reloading the page is fine if it takes less than 5 s. A run is **INVALID**, and is not compared, when:

- there was no report for more than 5 s, or the load was not sent for more than 10 s;
- the cable was plugged in, or the run was stopped before the end;
- the motion sensor felt no vibration in more than half of the minutes. A DS4 reads 0.002 to 0.008 g lying still and 0.13 g or more with a motor running; below 0.03 g counts as still;
- the computer went to sleep just when the run ended.

A run that ends above 20% gets a note: a worn battery can do that, but so can a lost connection. The log has a line per minute, plus every level step, gap and phase, as CSV or JSON.

**Bluetooth output** is report 0x11 with a CRC32, as in the Linux drivers and Chromium.
Checked on a Mac mini with a real V2 (JDM-055): switched on and off four times, both motors at 128 shook the motion sensor by 0.27 g or more from one report to the next, and by 0.02 g or less when off. That test used the same macOS call as Chrome, but not Chrome itself, and it could not see the light bar. A V2 sends about 88 reports per second there, not 250, so do the stick tests over USB.

## Protocol

| Step | What to do | Used for |
|---|---|---|
| A | Hands off for 5 s. Touching the controller starts it again. A controller that never looks quiet (heavy drift, stuck button) is recorded as it is after 8 s | rest position and jitter, with the quiet time of the other steps |
| B | Each stick: 8 flicks to the edge, 1 s pause after each | landing |
| C | Each stick: 2 slow circles each way, against the edge | circle, edge twitch |
| D | Each stick: slow sweeps along the edge, 10 s pushed out | circle, edge twitch |
| E | L3 and R3: 10 slow clicks each | L3, R3 |
| F | Other buttons 3 times, L2 and R2 full presses, then fingers off for 3 s | buttons, triggers |
| G | Touchpad: drag to all 4 edges, one 2-finger touch | touchpad |
| H | Turn the controller every way, as the prompts say. Ends by itself after 45 s | motion sensors, with the gyro drift from step A |
| I | Feel the left motor, then the right one | vibration |
| J | Watch the light bar; on a DS5 also the player lights and the mute light | lights |
| K | Plug headphones in and listen for a tone (a V1 plays none). Skip it without headphones | headphone jack |

Steps I to K ask a question. Answer with Cross (yes), Circle (no) or Triangle (again), or with the buttons on the page. Steps H to K are left out of the rest checks.

Every sample carries a marker with its step. A check uses its own step when that was recorded, and the whole session otherwise. Three checks look wider:

- **Rest position** and **rest jitter** use every quiet window: 2 s or more near centre, outside that stick's own steps, without the first second. A window is split where a thumb moves the stick by more than 8 counts within a second.
- **Far off centre:** a stick that reads 25% or more off centre during step A is CALIBRATE when it holds still there (3 counts or less) and is at most 0.30 off on either axis. Otherwise it fails, and its flick step is left out.
- **Buttons** and the **trigger presses** count in the whole session: one full press anywhere shows that the trigger gets there.

## Thresholds

Calibrated on real controllers; the tests compare the numbers with the original tester in `test/reference`. The rest checks are additions, with first estimates from real DS4 sessions (`test/fixtures`, which also has a worn and a healthy DS5): their limits are the constants at the top of `js/analysis.js`. Counts are raw stick values (0-255); radii are 0 at centre and 1.0 at full deflection.

| Check | OK | BORDERLINE | FAIL |
|---|---|---|---|
| Rest jitter: out-and-back spikes of 3 counts or more, per s | 0.3 or less | 1 or less | more than 1 |
| Rest jitter: range, 90th percentile of 0.5 s slices (median below 20 slices) | 3 counts or less | 5 or less | more than 5 |
| Rest position: furthest window from centre, worst axis | 0.05 or less | 0.10 or less | more than 0.10, unless CALIBRATE |
| Rest position: spread between windows, worst axis | 0.04 or less | 0.08 or less | more than 0.08 |
| Landing: worst distance from centre on one axis | 0.05 or less | 0.10 or less | more than 0.10 |
| Edge twitch: spikes per s while pushed out | 0.5 or less | 3 or less | more than 3 |
| Circle: reach in every 10-degree sector | 0.95 or more | 0.90 or more | below 0.90 |
| L3, R3: chatter edges | 0 | 1 | 2 or more |
| L2, R2 | a press reaches 250, and it returns to exactly 0 | | no press reaches 250, or it stays above 5 |

- **Motion:** FAIL when a sensor is frozen (not one count of noise in step A), gravity does not read 0.8 to 1.2 g, or one axis stays dead while the others move. An axis works from 120 degrees per s or 0.5 g, as in dualshock-tools. Drift above 20 or noise above 2 degrees per s is only CHECK: those two are first guesses (a working DS4 read 1.6 and 0.3).
- **Vibration, lights, headphone jack:** FAIL when you answered no. A tone that could not be played is NOT TESTED, with the reason: no sound output found, microphone not allowed, started too late, or Chrome's own error. The DS5 must also notice the plug; on a DS4 that signal is not confirmed, so it is only a remark. None of these, nor motion, changes a stick verdict. Recordings from before these steps have no such lines.
- **CALIBRATE:** the stick lands off centre, but in the same spot from every direction (mean more than 0.04 away, spread 0.03 or less). For the rest position: more than 0.05 and up to 0.30 from centre, spread 0.03 or less; beyond 0.30 it fails, check that the module is seated. Landings are timed from the stick's own rest spot, but reported from absolute centre. That is centre calibration, not wear.
- **Worn centring:** the stick comes to rest in a different place after each use. Calibration cannot fix that.
- **Press force varies:** some trigger presses reached 250 and some did not. Not a fail.
- **Square-ish output** (diagonals more than 1.15 times the cardinals) is normal for many new sticks and does not fail.
- **Minimum data:** 3 quiet windows and 20 s for the rest position, 10 s for the jitter, 6 landings from 4 directions, 10 s pushed out, 32 of 36 sectors, 5 clicks, 2 trigger presses.

| Stick verdict | Worst check |
|---|---|
| PASS | all OK |
| INCOMPLETE | not enough data; see TO REDO |
| BORDERLINE | a borderline check |
| CALIBRATE THEN RETEST | a constant offset, in the rest position and the landings alike. If only one shows it: BORDERLINE |
| REPLACE | a failed check |

The board model is decoded the way [dualshock-tools](https://github.com/dualshock-tools/dualshock-tools.github.io) does it (MIT). It shows `clone or unknown board` when the controller gives a short answer.

The battery field is the one the Linux driver reads: 0 to 10, and with the cable in 11 for full and 14 or 15 for a charging error.

Rates assume 250 reports per second. Bluetooth reports are decoded if they arrive, but the numbers are only calibrated for USB.

## Agent API

`window.ds4lab` (also `window.padlab`), for an agent driving the page. Connecting needs a person: Chrome's device list cannot be clicked from the page.

| Call | Returns |
|---|---|
| `status()` | connection, type (`DS4 V2`, `DS5`), board model, rate, collecting, session, samples, current step, message |
| `runProtocol(label)` | starts the guided test and returns at once; the label is optional |
| `currentStep()` | `running`, `id`, `prompt`, `detail`, `percent`, `countdown`, `ask` |
| `answer(yes)` | answers the open question of steps I to K (`ask` in `currentStep()`): `true`, `false` or `"again"` |
| `skipStep()`, `redoStep(id)` | the step that is now current. Ids: `A`, `B-left`, `B-right`, ... `F-buttons`, `F-triggers`, `F-release`, `G`, `H` to `K` |
| `start(label)`, `stop()` | status; recording without the guide |
| `clear()` | status. Never deletes: it closes the current session and starts an empty one, or empties the report |
| `info()` | the connected controller; for a DS5 `details` has everything it told about itself. `null` when none is connected |
| `usage()` | the usage counters of the connected DS5, or `null` |
| `sessions()` | the saved sessions |
| `report(id, format)` | `"text"` (default), `"details"`, `"controller"` (what a DS5 told about itself) or `"json"`, as a string. No id means the latest session |
| `startRundown(controller, { charge, label })` | status. `charge: true` waits for a full battery first. The controller number is only needed when there are more |
| `stopRundown(id)` | the report |
| `rundownStatus()` | `controllers`, `rundowns` with `phase`, `prompt` and `level`, `warnings`, `settings` |
| `rundowns()` | the saved rundowns |
| `rundownReport(id)`, `exportRundown(id, format)` | the report; the log as `"csv"` or `"json"` |
| `setCapacity(id, ah)` | the report, with the Ah read from the FNB58 |
| `setBaseline(id)` | the new baseline of that model |
| `rundownSettings({ motors, color, ok, worn })` | the settings; without an argument it only reads them |
| `exportSession(id, format)` | all raw samples as a `"csv"` or `"json"` string, about 1 MB per minute |

`status()`, `currentStep()`, `rundownStatus()`, `rundowns()` and `rundownReport()` answer directly; the others return promises.

```js
await ds4lab.runProtocol("#14")
ds4lab.currentStep()               // poll this while the person works
await ds4lab.report()              // one line per check
await ds4lab.report(3, "details")  // landings, hold times, wanted values
(await ds4lab.exportSession(3, "csv")).slice(0, 2000)
```

The Claude in Chrome JavaScript tool shows only the first 1000 characters or so of a result, and forgets variables between calls. The default report fits. For the others, read slices (`(await ds4lab.report(3, "details")).slice(1000, 2000)`), or press `details` and read the page text.

`<pre id="report">` holds the same text. Reports never contain the equals sign, ampersand or question mark, because the Claude in Chrome tool blocks output that looks like a URL query. Every control has a stable `id` and `data-testid`: `connect`, `label`, `run-test`, `toggle`, `report`, `copy-report`, `details`, `answer-yes`, `answer-no`, `answer-again`, `skip-step`, `redo-step`, `end-test`, `step-A` and so on, `show-3`, `csv-3`, `json-3`, `delete-3`.

## Development

Plain HTML, CSS and ES modules, with no build step or dependencies.

```sh
npm test                      # Node 22 or later
python3 -m http.server 8000   # then open http://localhost:8000
```

Every push runs the tests; a push to `main` deploys if they pass. `js/analysis.js`, `js/protocol.js` and `js/report.js` do not touch the page, so they run in Node as they are.

The DS5 commands and layouts also come from dualshock-tools.

MIT licence.
