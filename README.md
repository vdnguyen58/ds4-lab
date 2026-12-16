# DS4 Lab

A bench tester for PlayStation DualShock 4 controllers, in the browser: https://vdnguyen58.github.io/ds4-lab/

It records every input report (about 250 per second over USB), walks you through a test, and gives each stick a verdict. It only reads: it never writes to the controller (besides input it reads one feature report, 0xA3, for the board model), and it has no calibration (use [dualshock-tools](https://dualshock-tools.github.io) for that). It makes no network calls; recordings stay in your browser.

Needs Chrome on a computer and a USB cable.

## Use

1. Plug the controller in and click **Connect controller**, then pick it in Chrome's list. Chrome may ask again each time you plug a controller in. A page refresh reconnects by itself.
2. Type the unit label, for example `#14`.
3. Click **Run full test** and follow the prompts. Each step ends by itself when it has enough data.
4. Read the report. **TO REDO** names the steps that need another go: click the step to repeat it. The last good attempt counts.
5. Unplug. The session is saved and closed, and the label is cleared for the next unit.

**Start collecting** records without the guide; the analysis then finds the rests, flicks and circles by itself. Sessions are saved about once a second, so a crash or refresh loses at most the last second.

## Protocol

| Step | What to do | Used for |
|---|---|---|
| A | Hands off for 5 s. Touching the controller starts it again | rest, with the quiet time of the other steps |
| B | Each stick: 8 flicks to the edge, 1 s pause after each | landing |
| C | Each stick: 2 slow circles each way, against the edge | circle, edge twitch |
| D | Each stick: slow sweeps along the edge, 10 s pushed out | circle, edge twitch |
| E | L3 and R3: 10 slow clicks each | L3, R3 |
| F | Other buttons 3 times, L2 and R2 full presses, then fingers off for 3 s | buttons, triggers |
| G | Touchpad: drag to all 4 edges, one 2-finger touch | touchpad |

Every sample carries a marker with its step. A check uses its own step when that was recorded, and the whole session otherwise. Three checks look wider:

- **Rest** uses every quiet stretch in which that stick was not being tested, without the first second of step A.
- **Buttons** and the **trigger presses** count in the whole session: one full press anywhere shows that the trigger gets there.

## Thresholds

Calibrated on real controllers; the tests compare the numbers with the original tester in `test/reference`. The rest position, the 10 s minimum and the median are additions to it. Counts are raw stick values (0-255); radii are 0 at centre and 1.0 at full deflection.

| Check | OK | BORDERLINE | FAIL |
|---|---|---|---|
| Rest: out-and-back spikes per s | 0.3 or less | 2 or less | more than 2 |
| Rest: range, 90th percentile of 0.5 s slices (median below 20 slices) | 3 counts or less | 5 or less | more than 5 |
| Rest: average position, worst axis | 0.05 or less | 0.10 or less | more than 0.10 |
| Landing: worst distance from centre on one axis | 0.05 or less | 0.10 or less | more than 0.10 |
| Edge twitch: spikes per s while pushed out | 0.5 or less | 3 or less | more than 3 |
| Circle: reach in every 10-degree sector | 0.95 or more | 0.90 or more | below 0.90 |
| L3, R3: chatter edges | 0 | 1 | 2 or more |
| L2, R2 | reaches 250 and returns to exactly 0 | | below 250, or stays above 5 |

- **CALIBRATE:** the stick lands off centre, but in the same spot from every direction (mean more than 0.04 away, spread 0.03 or less), or it rests off centre within 0.03 of its average landing. That is centre calibration, not wear.
- **Square-ish output** (diagonals more than 1.15 times the cardinals) is normal for many new sticks and does not fail.
- **Minimum data:** 10 s of rest, 6 landings from 4 directions, 10 s pushed out, 32 of 36 sectors, 5 clicks, 2 trigger presses.

| Stick verdict | Worst check |
|---|---|
| PASS | all OK |
| INCOMPLETE | not enough data; see TO REDO |
| BORDERLINE | a borderline check |
| CALIBRATE THEN RETEST | a constant offset |
| REPLACE | a failed check |

The board model is decoded the way [dualshock-tools](https://github.com/dualshock-tools/dualshock-tools.github.io) does it (MIT). It shows `clone or unknown board` when the controller gives a short answer.

Rates assume 250 reports per second. Bluetooth reports are decoded if they arrive, but the numbers are only calibrated for USB.

## Agent API

`window.ds4lab`, for an agent driving the page. Connecting needs a person: Chrome's device list cannot be clicked from the page.

| Call | Returns |
|---|---|
| `status()` | connection, board model, rate, collecting, session, samples, current step, message |
| `runProtocol(label)` | starts the guided test and returns at once; the label is optional |
| `currentStep()` | `running`, `id`, `prompt`, `detail`, `percent`, `countdown` |
| `skipStep()`, `redoStep(id)` | the step that is now current. Ids: `A`, `B-left`, `B-right`, ... `F-buttons`, `F-triggers`, `F-release`, `G` |
| `start(label)`, `stop()` | status; recording without the guide |
| `clear()` | status. Never deletes: it closes the current session and starts an empty one, or empties the report |
| `sessions()` | the saved sessions |
| `report(id, format)` | `"text"` (default), `"details"` or `"json"`, as a string. No id means the latest session |
| `exportSession(id, format)` | all raw samples as a `"csv"` or `"json"` string, about 1 MB per minute |

`status()` and `currentStep()` answer directly; the others return promises.

```js
await ds4lab.runProtocol("#14")
ds4lab.currentStep()               // poll this while the person works
await ds4lab.report()              // one line per check
await ds4lab.report(3, "details")  // landings, hold times, wanted values
(await ds4lab.exportSession(3, "csv")).slice(0, 2000)
```

The Claude in Chrome JavaScript tool shows only the first 1000 characters or so of a result, and forgets variables between calls. The default report fits. For the others, read slices (`(await ds4lab.report(3, "details")).slice(1000, 2000)`), or press `details` and read the page text.

`<pre id="report">` holds the same text. Reports never contain the equals sign, ampersand or question mark, because the Claude in Chrome tool blocks output that looks like a URL query. Every control has a stable `id` and `data-testid`: `connect`, `label`, `run-test`, `toggle`, `report`, `copy-report`, `details`, `skip-step`, `redo-step`, `end-test`, `step-A` and so on, `show-3`, `csv-3`, `json-3`, `delete-3`.

## Development

Plain HTML, CSS and ES modules, with no build step or dependencies.

```sh
npm test                      # Node 22 or later
python3 -m http.server 8000   # then open http://localhost:8000
```

Every push runs the tests; a push to `main` deploys if they pass. `js/analysis.js`, `js/protocol.js` and `js/report.js` do not touch the page, so they run in Node as they are.

MIT licence.
