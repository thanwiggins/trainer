# Cima Trainer

A free smart-trainer app that runs in your phone's browser. It reads power and cadence from a Bluetooth trainer, controls resistance, runs FTP tests, follows GPX routes, and saves every ride as a TCX file. No account, no server, no subscription, nothing is uploaded anywhere.

Built for a ThinkRider XXPRO (any trainer that supports the Bluetooth Fitness Machine Service, FTMS, should work) and for the free **Bluefy** browser on iPhone.

## Put it online (GitHub Pages, free)

1. On GitHub, create a **public** repository, for example `cima-trainer`. (Free accounts need a public repo for Pages.)
2. Upload everything in this folder to it. On the repo page: **Add file, Upload files**, drag in the contents of the unzipped folder (the `js`, `css`, `icons` and `test` folders and the loose files; the hidden `.nojekyll` and `.github` items are optional), then commit. Or with git:
   ```
   git init && git add -A && git commit -m "Cima Trainer"
   git branch -M main
   git remote add origin https://github.com/YOUR-NAME/cima-trainer.git
   git push -u origin main
   ```
3. Repo **Settings, Pages**. Under *Build and deployment*, set Source to **Deploy from a branch**, branch **main**, folder **/ (root)**, and Save.
4. After about a minute the app is at `https://YOUR-NAME.github.io/cima-trainer/`.

Updating later is just uploading changed files again. Pages needs HTTPS, which GitHub provides, and Web Bluetooth requires it.

## First ride checklist (do these once, in order)

Open the page in **Bluefy** (App Store, free). Keep the screen on and the app in the foreground while riding; browsers cannot read Bluetooth in the background.

1. **Try the simulator first.** Tap the pill at the top, choose 60x, tap *Use simulator*. Run a Ramp Test and a Conditioning ride. This proves the page itself works on your phone.
2. **Connect the trainer.** Wake it by pedalling, tap the pill, *Connect trainer*, pick the XXPRO. Close the ThinkRider app first: a trainer usually accepts only one controller.
3. **Conditioning, Slope.** Start, pedal, and check power and cadence match what you expect. Raise the slope: resistance should get heavier. Try *Target power* too.
4. **Save a TCX.** Finish a short ride, tap *Download TCX*. The sheet offers three routes (download, share to Files, copy text). Whichever works in Bluefy is the one to use. Then upload that file to RideWithGPS.
5. **If something does not respond,** open Settings, *Trainer log*. It shows every command and the trainer's reply.

Set your weight and bike in Settings. FTP stays empty until you test: warm-up and cool-down power fall back to 100 W and 80 W.

## The screens

The home screen opens with the Training Plan, then lists the four kinds of Training ride that Cima tracks, in Cima's order:

- **Training Plan.** An 8-week plan to raise FTP, three rides a week, with no dates. Weeks 1–3 and 5–7 have Z4 threshold intervals, a Z2 endurance ride with Z3 tempo blocks, and Z5 VO2 max intervals. Weeks 4 and 8 are light (a Recovery Ride and Openers) and end on a Ramp Test. A ride opens a sheet with its shape and steps, Start, and Mark done / Unmark. Once started, it runs by itself: the target power (ERG) of each step, at the FTP in Settings, and its laps (Warm-up, Work 1, Rest 1, …, Cool-down), with beeps over each step's last 3 seconds. −/+ changes the current step by 5 W, and Skip step moves on. A ride checks off when it reaches its cool-down (a Ramp Test when it gives a result). Any ride can be ridden again, and the plan counts each time. **Reset plan** clears the checks but not Ride History. The **Recovery Ride** under the weeks can be ridden any day and never checks off. The plan is in `js/core/plan.js`, and the checks are kept on the phone.
- **FTP Test.** Ramp, Coggan or CTS Field, each with warm-up and cool-down (lengths adjustable on the picker).
- **Interval Training.** Opens on target power (ERG); slope and resistance work too. The lap button marks **Work** and **Rest** laps in turn (Work 1, Rest 1, Work 2, …), everything before the first Work is the Warm-up, and the header shows the current lap and its time.
- **Conditioning.** Slope (simulation), target power (ERG) or resistance, with a plain Lap button.
- **Simulated Route.** Import a GPX file (RideWithGPS: open a route, Export, GPX Track). The route is resampled every 10 m, elevation is smoothed, grade is derived and clamped to plus or minus 20%, and the trainer follows it. The ride is named "Simulated Route · *route name*".
- **Ride History.** Every ride is kept on this phone, ready to download again.

## What the TCX tells Cima

Besides the standard TCX (every 1 Hz sample, laps with their names), the Activity carries a small block in Cima's own namespace (`https://thanwiggins.github.io/trainer/tcx/1`) after `Creator`, so Cima can preset the ride's kind on import and needn't work an FTP test out again:

```xml
<Extensions><cima:Ride xmlns:cima="https://thanwiggins.github.io/trainer/tcx/1">
  <cima:Kind>FTP Test</cima:Kind><cima:Protocol>Ramp</cima:Protocol>
  <cima:FtpResult>194</cima:FtpResult><cima:FtpEffort>259</cima:FtpEffort>
</cima:Ride></Extensions>
```

`Kind` is FTP Test, Interval Training, Conditioning or Simulated Route. Tests add `Protocol` (Ramp, Coggan, CTS Field) and, when the test produced a result, `FtpResult` and `FtpEffort`: the number it was figured from (the best minute, the hour's average, or the better 8-minute effort). The TCX schema allows other namespaces there, and apps that don't know this one skip it. Rides saved before the kinds (Free Ride) have no block.

A Training Plan ride is saved as Interval Training (the Z4 and Z5 rides, whose Work laps Cima counts), Conditioning (Endurance, Recovery Ride, Openers) or FTP Test (the Ramp Test). It is named for the week and workout, as in "Week 2 · Threshold 3 × 10 min", and Cima shows that name.

If the page is closed mid-ride, the next launch offers to recover the unsaved ride (it is checkpointed every 15 seconds).

## How the numbers are worked out

| Item | Method |
| --- | --- |
| Ramp Test FTP | 75% of your best 1-minute average power in the test. A partial last step counts. Starts at 100 W (Settings), +20 W each minute. |
| Ramp stop detection | Test ends when power sits below 80% of target for 6 seconds, or cadence is under 40 rpm for 5 seconds. A 5-second countdown with a *Keep going* button follows, and a recovery for 3 seconds cancels it. |
| Coggan Test FTP | Average power over the full 60 minutes. Ending early gives no result. Pause stops the clock. |
| CTS Field Test FTP | 90% of the higher of two 8-minute efforts, with 10 minutes of easy riding between. Both efforts must finish. |
| Power shown | 3-second average. Charts use a 5-second average. The TCX keeps every raw 1 Hz sample. |
| Average power, energy | Time-weighted average, energy in kJ (about equal to kcal burned). |
| Normalized power, IF, TSS | 30 s rolling average to the 4th power; IF = NP / FTP; TSS = duration x NP x IF / (FTP x 3600) x 100. |
| Speed and distance | Power balance: drive power x 97.5% = air drag + rolling resistance + gravity, with realistic inertia so speed lags power. Needs your weight, bike weight, position (CdA) and Crr. |
| Climbing | Elevation gain with a 2 m hysteresis so GPS noise is not counted. |

Protocol sources for the three tests are described in the code header of `js/core/ftp.js`.

## Limits to know about

- Bluetooth FTMS has no field for rider mass, so weight only affects the speed and distance shown. Resistance in slope mode comes from the trainer's own assumed mass.
- Slope control needs the trainer to support FTMS "indoor bike simulation". If the Trainer log shows it was rejected, tell me and I can add a fallback.
- Power data is only collected while the page is visible. If iOS suspends it, the gap is not invented: the app notes it and the clock pauses.
- Fonts load from Google Fonts. To avoid that request, delete the three `fonts.g...` lines in `index.html`; the app falls back to system fonts.
- Nothing is sent anywhere. Rides, routes and settings live in the browser's own storage on the phone. Clearing Bluefy's data deletes them, so download rides you care about.

## Development

No build step and no dependencies.

```
python3 -m http.server 8000     # then open http://localhost:8000
node --test               # unit tests for the math, tests, TCX and Bluetooth protocol
```

```
js/core/      math and logic (signal, physics, route, ftp, plan, workout, session, tcx, store, settings)
js/ble/       Bluetooth: ftms-protocol.js (pure), trainer.js (Web Bluetooth), simulator.js
js/ui/        screens
css/app.css   styles
```
