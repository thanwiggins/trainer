import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { RollingWindow, bestRolling, NormalizedPower, downsample, cleanPower, mean } from '../js/core/signal.js';
import { solveSpeed, SpeedModel, resistForce } from '../js/core/physics.js';
import { parseGpx, buildRoute, gradeAt, eleAt, fitMap } from '../js/core/route.js';
import { rampResult, cogganResult, ctsResult, TestRunner } from '../js/core/ftp.js';
import { buildTcx, tcxFilename, cimaKind } from '../js/core/tcx.js';
import { parseIndoorBikeData, Cmd, parseResponse } from '../js/ble/ftms-protocol.js';
import { Session } from '../js/core/session.js';
import { SimTrainer } from '../js/ble/simulator.js';
import { RunningStats } from '../js/core/stats.js';
import { PLAN, RIDES, ANYTIME, stepsAt, rampSteps, seconds, rideName, rideById, nextRide } from '../js/core/plan.js';
import { WorkoutRunner } from '../js/core/workout.js';

const PHYS = { mass: 70, cda: 0.32, crr: 0.004, rho: 1.225, eff: 0.975, cw: 0.196 };

test('RollingWindow tolerates gaps', () => {
  const w = new RollingWindow(3);
  [1, 2, 3].forEach((v) => w.push(v));
  assert.equal(w.mean(), 2);
  assert.ok(w.complete);
  w.push(null);
  assert.equal(w.mean(), 2.5);
  assert.ok(!w.complete);
});

test('bestRolling finds the best window and skips gaps', () => {
  const a = [100, 100, 300, 300, 100, 100];
  assert.deepEqual(bestRolling(a, 2), { best: 300, end: 3 });
  const b = [500, null, 100, 200, 200];
  assert.equal(bestRolling(b, 2).best, 200);
  assert.equal(bestRolling([1, 2], 3), null);
});

test('normalized power of constant power equals that power', () => {
  const np = new NormalizedPower();
  for (let i = 0; i < 120; i++) np.push(200);
  assert.ok(Math.abs(np.value - 200) < 1e-9);
});

test('downsample and cleanPower', () => {
  assert.equal(downsample(Array.from({ length: 1000 }, (_, i) => i), 100).length, 100);
  assert.equal(cleanPower(-5), null);
  assert.equal(cleanPower(9000), null);
  assert.equal(cleanPower(250), 250);
  assert.equal(mean([1, null, 3]), 2);
});

test('physics: plausible speed, monotonic, power balance holds', () => {
  const v200 = solveSpeed(200, PHYS);
  assert.ok(v200 > 8.5 && v200 < 10.5, `200 W flat gave ${v200} m/s`);
  assert.ok(solveSpeed(300, PHYS) > v200);
  const pr = { ...PHYS, grade: 0 };
  const need = resistForce(v200, pr) * v200;
  assert.ok(Math.abs(need - 200 * PHYS.eff) < 0.5);
  // 8% climb at 200 W is slow
  const vClimb = solveSpeed(200, { ...PHYS, grade: 8 });
  assert.ok(vClimb > 1.8 && vClimb < 3.5, `8% climb gave ${vClimb}`);
  // coasting downhill gains speed with zero power
  assert.ok(solveSpeed(0, { ...PHYS, grade: -6 }) > 8);
  assert.ok(solveSpeed(0, PHYS) < 1e-6);
});

test('SpeedModel lags then settles on the steady-state speed', () => {
  const m = new SpeedModel(PHYS);
  const first = m.step(250, 0, 1);
  assert.ok(first < 3, 'cannot jump to full speed in one second');
  for (let i = 0; i < 400; i++) m.step(250, 0, 1);
  assert.ok(Math.abs(m.v - solveSpeed(250, PHYS)) < 0.05);
  // stop pedalling: speed decays, never negative
  for (let i = 0; i < 2000; i++) m.step(0, 0, 1);
  assert.ok(m.v >= 0 && m.v < 1);
});

function gpx(points) {
  return (
    '<?xml version="1.0"?><gpx><trk><name>Test &amp; Climb</name><trkseg>' +
    points.map((p) => `<trkpt lat="${p.lat}" lon="${p.lon}"><ele>${p.ele}</ele></trkpt>`).join('') +
    '</trkseg></trk></gpx>'
  );
}

test('GPX parse + route: distance, grade and gain on a 5% climb', () => {
  // ~2 km due north: 0.018 degrees of latitude is ~2002 m
  const pts = [];
  for (let i = 0; i <= 180; i++) {
    const lat = 40 + i * 0.0001;
    const dist = i * 11.12;
    pts.push({ lat, lon: -105.3, ele: 1600 + dist * 0.05 + (i % 2 ? 0.8 : -0.8) });
  }
  const raw = parseGpx(gpx(pts));
  assert.equal(raw.name, 'Test & Climb');
  assert.equal(raw.pts.length, 181);
  const r = buildRoute(raw);
  assert.ok(Math.abs(r.total - 2000) < 30, `total ${r.total}`);
  const mid = gradeAt(r, 1000);
  assert.ok(Math.abs(mid - 5) < 0.6, `grade ${mid}`);
  assert.ok(Math.abs(r.gain - 100) < 12, `gain ${r.gain}`);
  assert.ok(eleAt(r, 2000) > eleAt(r, 0));
  const fit = fitMap(r);
  assert.ok(fit.pts.length >= 2 && fit.pts.every(([x, y]) => x >= 0 && x <= 300 && y >= 0 && y <= 200));
});

test('GPX without elevation is treated as flat', () => {
  const t = '<gpx><rte><name>R</name><rtept lat="40" lon="-105"/><rtept lat="40.01" lon="-105"/></rte></gpx>';
  const r = buildRoute(parseGpx(t));
  assert.ok(Math.abs(gradeAt(r, 300)) < 0.01);
});

test('FTP formulas', () => {
  // 8 minutes of ramp steps 100..240 then best minute 260
  const p = [];
  for (let s = 0; s < 9; s++) for (let i = 0; i < 60; i++) p.push(100 + s * 20);
  const r = rampResult(p);
  assert.equal(r.best, 260);
  assert.equal(r.ftp, 195);
  assert.equal(rampResult(new Array(30).fill(200)), null);
  assert.equal(cogganResult(new Array(3600).fill(240)).ftp, 240);
  assert.equal(cogganResult(new Array(3000).fill(240)), null);
  const e1 = new Array(480).fill(300);
  const e2 = new Array(480).fill(280);
  const c = ctsResult(e1, e2);
  assert.equal(c.ftp, 270); // 90% of the HIGHER effort, not the average
  assert.equal(ctsResult(e1, new Array(100).fill(280)), null);
});

const OPTS = { warmupMin: 1, warmupW: 100, coolMin: 1, coolW: 80, rampStart: 100, rampStep: 20, ftp: 200 };

test('ramp runner: detects failure, counts down, can be cancelled', () => {
  const run = new TestRunner('ramp', OPTS);
  // warm-up
  for (let i = 0; i < 60; i++) run.tick({ power: 100, cadence: 90 });
  assert.equal(run.phase, 'test');
  assert.deepEqual(run.control(), { mode: 'erg', watts: 100 });
  // ride 8 minutes holding target
  for (let t = 0; t < 480; t++) run.tick({ power: run.rampTarget(), cadence: 90 });
  assert.equal(run.rampTarget(), 260);
  // a brief stumble then recovery cancels the countdown
  let events = [];
  for (let i = 0; i < 12; i++) events.push(...run.tick({ power: 120, cadence: 60 }));
  assert.ok(events.some((e) => e.startsWith('failing')));
  assert.equal(run.phase, 'test');
  // collapse for good
  let ended = false;
  for (let i = 0; i < 40 && !ended; i++) {
    const ev = run.tick({ power: 40, cadence: 20 });
    if (ev.includes('phase:cooldown')) ended = true;
  }
  assert.ok(ended, 'test should end after the countdown');
  assert.equal(run.phase, 'cooldown');
  const res = run.result();
  assert.ok(res.ok);
  assert.ok(res.ftp > 150 && res.ftp < 200, `ftp ${res.ftp}`);
});

test('ramp runner: keepGoing cancels the countdown and grants a grace period', () => {
  const run = new TestRunner('ramp', OPTS);
  run.skip(); // straight to test
  for (let t = 0; t < 120; t++) run.tick({ power: run.rampTarget(), cadence: 90 });
  let ev = [];
  for (let i = 0; i < 10 && !ev.some((e) => e.startsWith('failing')); i++) ev = run.tick({ power: 20, cadence: 20 });
  assert.ok(ev.some((e) => e.startsWith('failing')));
  assert.ok(run.keepGoing());
  for (let i = 0; i < 10; i++) run.tick({ power: 20, cadence: 20 });
  assert.equal(run.phase, 'test', 'grace period holds off detection');
});

test('skipping the test early gives no result for a short ramp', () => {
  const run = new TestRunner('ramp', OPTS);
  run.skip();
  for (let t = 0; t < 30; t++) run.tick({ power: 100, cadence: 90 });
  run.skip();
  assert.equal(run.phase, 'cooldown');
  assert.equal(run.result().ok, false);
});

test('CTS runner: efforts, recovery, then cool-down; result uses the higher effort', () => {
  const run = new TestRunner('cts', { ...OPTS, warmupMin: 1, coolMin: 1 });
  run.skip();
  assert.equal(run.seg.label, 'Effort 1');
  for (let i = 0; i < 480; i++) run.tick({ power: 300, cadence: 95 });
  assert.equal(run.seg.label, 'Recovery');
  assert.deepEqual(run.control(), { mode: 'erg', watts: 80 });
  for (let i = 0; i < 600; i++) run.tick({ power: 80, cadence: 85 });
  assert.equal(run.seg.label, 'Effort 2');
  for (let i = 0; i < 480; i++) run.tick({ power: 280, cadence: 95 });
  assert.equal(run.phase, 'cooldown');
  assert.equal(run.result().ftp, 270);
  for (let i = 0; i < 60; i++) run.tick({ power: 80, cadence: 80 });
  assert.ok(run.done);
});

test('Coggan runner: result is the hour average; early skip is no result', () => {
  const run = new TestRunner('coggan', OPTS);
  run.skip();
  for (let i = 0; i < 3600; i++) run.tick({ power: 240, cadence: 90 });
  assert.equal(run.phase, 'cooldown');
  assert.equal(run.result().ftp, 240);
  const r2 = new TestRunner('coggan', OPTS);
  r2.skip();
  for (let i = 0; i < 1000; i++) r2.tick({ power: 240, cadence: 90 });
  r2.skip();
  assert.equal(r2.result().ok, false);
});

test('result sanity note when far from the current FTP', () => {
  const run = new TestRunner('coggan', { ...OPTS, ftp: 150 });
  run.skip();
  for (let i = 0; i < 3600; i++) run.tick({ power: 240, cadence: 90 });
  const r = run.result();
  assert.ok(r.warn && r.delta === 90);
});

test('FTMS: parse a real-world Indoor Bike Data packet', () => {
  const bytes = Uint8Array.from([0x44, 0x02, 0x9c, 0x09, 0x5c, 0x00, 0x4f, 0x00, 0x50]);
  const d = parseIndoorBikeData(new DataView(bytes.buffer));
  assert.ok(Math.abs(d.speedKph - 24.6) < 1e-9);
  assert.equal(d.cadence, 46);
  assert.equal(d.power, 79);
  assert.equal(d.hr, 80);
});

test('FTMS: truncated packets do not throw', () => {
  const d = parseIndoorBikeData(new DataView(Uint8Array.from([0x44, 0x02, 0x9c]).buffer));
  assert.equal(d.power, null);
});

test('FTMS: command encoding', () => {
  assert.deepEqual([...Cmd.targetPower(250)], [0x05, 0xfa, 0x00]);
  assert.deepEqual([...Cmd.targetPower(-1)], [0x05, 0xff, 0xff]);
  assert.deepEqual([...Cmd.simulation({ grade: 4.5, crr: 0.004, cw: 0.196 })], [0x11, 0, 0, 0xc2, 0x01, 40, 20]);
  assert.deepEqual([...Cmd.simulation({ grade: -2 })].slice(3, 5), [0x38, 0xff]);
  assert.deepEqual([...Cmd.requestControl()], [0]);
  const r = parseResponse(new DataView(Uint8Array.from([0x80, 0x05, 0x01]).buffer));
  assert.ok(r.ok && r.op === 5);
  assert.equal(parseResponse(new DataView(Uint8Array.from([0x80, 0x11, 0x05]).buffer)).text, 'control not permitted');
});

test('RunningStats: average, kJ, NP and TSS', () => {
  const s = new RunningStats();
  for (let i = 0; i < 3600; i++) s.push(200);
  assert.equal(s.avg, 200);
  assert.ok(Math.abs(s.kj - 720) < 1e-6);
  const l = s.load(200);
  assert.ok(Math.abs(l.IF - 1) < 1e-6 && Math.abs(l.tss - 100) < 1e-6);
});

test('Session on the simulator: records a ride and builds valid TCX', () => {
  const trainer = new SimTrainer({ riderMax: 270 });
  const s = new Session({ trainer, phys: PHYS, kind: 'free', name: 'Free Ride' });
  s.startMs = Date.now();
  s.state = 'running';
  s.setControl({ mode: 'sim', grade: 3 });
  for (let i = 0; i < 300; i++) s.step();
  assert.equal(s.rec.power.length, 300);
  assert.ok(s.dist > 500);
  assert.ok(s.stats.avg > 100);
  s.lap('Hard');
  for (let i = 0; i < 60; i++) s.step();
  const ride = s.toRide();
  const xml = buildTcx(ride);
  writeFileSync(join(tmpdir(), 'cima-sample.tcx'), xml);
  assert.ok(xml.startsWith('<?xml'));
  assert.equal((xml.match(/<Lap /g) || []).length, 2);
  assert.equal((xml.match(/<Trackpoint>/g) || []).length, 360);
  assert.ok(/<ns3:Watts>\d+<\/ns3:Watts>/.test(xml));
  assert.ok(tcxFilename(ride).endsWith('Free Ride.tcx'));
  // A Free Ride from before the kinds has no Cima block, so Cima leaves its kind for the rider.
  assert.equal(cimaKind(ride), null);
  assert.ok(!xml.includes('cima:'));
});

test('Session ERG test run end-to-end on the simulator (ramp)', () => {
  const trainer = new SimTrainer({ riderMax: 270 });
  const runner = new TestRunner('ramp', OPTS);
  const s = new Session({ trainer, phys: PHYS, kind: 'ramp', name: 'Ramp Test', runner });
  s.startMs = Date.now();
  s.state = 'running';
  s._apply(true);
  let n = 0;
  while (!runner.done && n < 4000) {
    s.step();
    n++;
  }
  assert.ok(runner.done, 'runner should finish');
  const res = runner.result();
  assert.ok(res.ok, JSON.stringify(res));
  assert.ok(res.ftp > 170 && res.ftp < 205, `ftp ${res.ftp}`);
  const ride = s.toRide();
  assert.ok(ride.laps.length >= 3, 'laps for warm-up, ramp, cool-down');
  assert.ok(ride.result.ok);
  const xml = buildTcx(ride);
  writeFileSync(join(tmpdir(), 'cima-ramp.tcx'), xml);
  // Cima's block carries the kind, the protocol and the result the TCX doesn't otherwise hold.
  assert.ok(xml.includes('<cima:Kind>FTP Test</cima:Kind><cima:Protocol>Ramp</cima:Protocol>'));
  assert.ok(xml.includes(`<cima:FtpResult>${res.ftp}</cima:FtpResult><cima:FtpEffort>${Math.round(res.value)}</cima:FtpEffort>`));
  assert.ok(xml.indexOf('</Creator><Extensions><cima:Ride ') > 0, 'the block follows Creator, as the schema orders them');
});

test('Session on a route follows the grade and stops at the end', () => {
  const pts = [];
  for (let i = 0; i <= 90; i++) pts.push({ lat: 40 + i * 0.0001, lon: -105.3, ele: 1600 + i * 0.5 });
  const route = buildRoute(parseGpx(gpx(pts)));
  const trainer = new SimTrainer({ riderMax: 300 });
  const s = new Session({ trainer, phys: PHYS, kind: 'route', name: route.name, route });
  s.state = 'running';
  s.startMs = Date.now();
  let ended = false;
  s.on('routeend', () => (ended = true));
  for (let i = 0; i < 600 && !ended; i++) s.step();
  assert.ok(ended);
  assert.ok(s.dist <= route.total + 1e-6);
  assert.ok(s.rec.lat.length === s.rec.power.length);
  assert.ok(s.stats.climb > 20);
});

test('momentum lowers inertia without changing steady-state speed', () => {
  const slow = new SpeedModel({ ...PHYS, momentum: 1 });
  const snappy = new SpeedModel({ ...PHYS, momentum: 0.5 });
  let a, b;
  for (let i = 0; i < 20; i++) { a = slow.step(200, 0, 1); b = snappy.step(200, 0, 1); }
  assert.ok(b > a, 'snappy model gets up to speed sooner');
  for (let i = 0; i < 600; i++) { a = slow.step(200, 0, 1); b = snappy.step(200, 0, 1); }
  assert.ok(Math.abs(a - b) < 0.05);
  const c1 = slow.step(0, 0, 1); const c2 = snappy.step(0, 0, 1);
  for (let i = 0; i < 20; i++) { slow.step(0, 0, 1); snappy.step(0, 0, 1); }
  assert.ok(snappy.v < slow.v, 'snappy model coasts down sooner');
});

test('spiral catch eases the target when cadence collapses and recovers', () => {
  const sent = [];
  let cad = 80;
  const trainer = { latest: () => ({ power: 150, cadence: cad, ts: Date.now() }), setErg: (w) => sent.push(w), setSim() {}, setResistance() {} };
  const s = new Session({ trainer, phys: { ...PHYS, lowCad: 40 }, kind: 'free', name: 'Free Ride' });
  const ev = [];
  s.on('ease', (e) => ev.push(e));
  s.startMs = Date.now();
  s.state = 'running';
  s.setControl({ mode: 'erg', watts: 200 });
  for (let i = 0; i < 5; i++) s.step();
  assert.equal(s.ergCur, 200);
  cad = 30;
  for (let i = 0; i < 6; i++) s.step();
  assert.deepEqual(ev, [true]);
  assert.equal(s.ergCur, 100);
  cad = 80;
  for (let i = 0; i < 4; i++) s.step();
  assert.deepEqual(ev, [true, false]);
  for (let i = 0; i < 15; i++) s.step();
  assert.equal(s.ergCur, 200);
  const r = s.toRide().rec;
  assert.equal(r.mode.length, r.power.length);
  assert.equal(r.mode[0], 'erg');
});

test('Interval Training: Work and Rest laps alternate and land in the TCX with its kind', () => {
  const trainer = new SimTrainer({ riderMax: 270 });
  const s = new Session({ trainer, phys: PHYS, kind: 'interval', name: 'Interval Training' });
  s.startMs = Date.now();
  s.state = 'running';
  s.setControl({ mode: 'erg', watts: 120 });
  for (let i = 0; i < 60; i++) s.step();
  assert.equal(s.inWork, false);
  const names = [];
  for (let k = 0; k < 2; k++) {
    names.push(s.toggleWork());
    assert.equal(s.inWork, true);
    for (let i = 0; i < 30; i++) s.step();
    names.push(s.toggleWork());
    for (let i = 0; i < 20; i++) s.step();
  }
  assert.deepEqual(names, ['Work 1', 'Rest 1', 'Work 2', 'Rest 2']);
  const ride = s.toRide();
  const xml = buildTcx(ride);
  const laps = [...xml.matchAll(/<\/Track><Notes>([^<]*)<\/Notes>/g)].map((m) => m[1]);
  assert.deepEqual(laps, ['Warm-up', 'Work 1', 'Rest 1', 'Work 2', 'Rest 2']);
  assert.ok(xml.includes('<cima:Kind>Interval Training</cima:Kind></cima:Ride>'), 'no FTP fields on a ride that is not a test');
  assert.ok(tcxFilename(ride).endsWith('Interval Training.tcx'));
});

test('a lap marked in the same second renames the last lap instead of leaving an empty one', () => {
  const trainer = new SimTrainer({ riderMax: 270 });
  const s = new Session({ trainer, phys: PHYS, kind: 'interval', name: 'Interval Training' });
  s.state = 'running';
  assert.equal(s.toggleWork(), 'Work 1');
  assert.deepEqual(s.laps, [{ start: 0, name: 'Work 1' }]);
  for (let i = 0; i < 5; i++) s.step();
  s.toggleWork();
  assert.equal(s.toggleWork(), 'Work 2');
  assert.deepEqual(s.laps.map((l) => l.name), ['Work 1', 'Work 2']);
});

test('Simulated Route and Conditioning say their kind; the file name keeps the route', () => {
  const pts = [];
  for (let i = 0; i <= 30; i++) pts.push({ lat: 40 + i * 0.0001, lon: -105.3, ele: 1600 + i * 0.5 });
  const route = buildRoute(parseGpx(gpx(pts)));
  const trainer = new SimTrainer({ riderMax: 300 });
  const s = new Session({ trainer, phys: PHYS, kind: 'route', name: 'Simulated Route · Kolob Canyon', route });
  s.state = 'running';
  s.startMs = Date.now();
  for (let i = 0; i < 40; i++) s.step();
  const ride = s.toRide();
  assert.equal(cimaKind(ride), 'Simulated Route');
  assert.ok(buildTcx(ride).includes('<Notes>Simulated Route · Kolob Canyon</Notes>'));
  assert.ok(tcxFilename(ride).endsWith(' Simulated Route - Kolob Canyon.tcx'), tcxFilename(ride));
  assert.equal(cimaKind({ kind: 'conditioning' }), 'Conditioning');
  assert.equal(cimaKind({ kind: 'cts' }), 'FTP Test');
});

test('Training Plan: 8 weeks of 3 rides, each target in its zone at FTP 194', () => {
  assert.equal(PLAN.length, 8);
  assert.ok(PLAN.every((w) => w.rides.length === 3));
  assert.equal(new Set(RIDES.map((r) => r.id)).size, 24);
  assert.deepEqual(RIDES.filter((r) => r.kind === 'ramp').map((r) => r.id), ['w4-3', 'w8-3']);
  for (const r of [...RIDES, ANYTIME]) {
    if (r.kind === 'ramp') continue;
    const min = seconds(r.steps) / 60;
    assert.ok(min >= 35 && min <= 60, `${r.id} ${r.name} is ${min} min`);
    assert.equal(r.steps[r.steps.length - 1].label, 'Cool-down', r.id);
  }
  const at = (id, label) => stepsAt(rideById(id), 194).find((s) => s.label === label);
  assert.deepEqual([at('w1-1', 'Work 1').watts, at('w1-1', 'Work 1').zone], [185, 4]);
  assert.deepEqual([at('w1-1', 'Rest 1').watts, at('w1-1', 'Rest 1').zone], [95, 1]);
  assert.deepEqual([at('w1-3', 'Work 1').watts, at('w1-3', 'Work 1').zone], [215, 5]);
  assert.deepEqual([at('w2-2', 'Tempo 1').watts, at('w2-2', 'Tempo 1').zone], [160, 3]);
  assert.deepEqual([at('w2-2', 'Endurance').watts, at('w2-2', 'Endurance').zone], [130, 2]);
  assert.deepEqual([at('w4-1', 'Recovery').watts, at('w4-1', 'Recovery').zone], [100, 1]);
  assert.deepEqual([at('w4-2', 'Opener 1').watts, at('w4-2', 'Opener 1').zone], [225, 5]);
  assert.equal(rideById('w2-1').name, 'Threshold 3 × 10 min');
  assert.equal(rideName(rideById('w2-1')), 'Week 2 · Threshold 3 × 10 min');
  assert.equal(rideName(ANYTIME), 'Recovery Ride');
  // The Ramp Test is drawn one step past where the FTP came from: 194 W is 75% of 259 W.
  const r = rampSteps({ warmupMin: 10, warmupW: 105, coolMin: 5, coolW: 80, rampStart: 100, rampStep: 20 }, 194);
  assert.deepEqual(r.filter((s) => s.label === 'Ramp').map((s) => s.watts), [100, 120, 140, 160, 180, 200, 220, 240, 260, 280]);
  assert.equal(nextRide({}).id, 'w1-1');
  assert.equal(nextRide({ 'w1-1': [1], 'w1-2': [] }).id, 'w1-2');
  assert.equal(nextRide(Object.fromEntries(RIDES.map((x) => [x.id, [1]]))), null);
});

test('WorkoutRunner: sets each target, marks the laps, checks off at the cool-down', () => {
  const ride = rideById('w1-1'); // Threshold 3 × 8 min: 47 min
  const runner = new WorkoutRunner(ride, 194);
  const trainer = new SimTrainer({ riderMax: 270 });
  const s = new Session({ trainer, phys: PHYS, kind: ride.kind, name: rideName(ride), runner, planId: ride.id });
  const events = [];
  s.on('event', (e) => events.push(e));
  s.startMs = Date.now();
  s.state = 'running';
  s._apply(true);
  let n = 0;
  while (!runner.done && n < 4000) {
    s.step();
    n++;
  }
  assert.equal(n, 47 * 60);
  assert.deepEqual(
    s.laps.map((l) => `${l.start} ${l.name}`),
    ['0 Warm-up', '600 Work 1', '1080 Rest 1', '1320 Work 2', '1800 Rest 2', '2040 Work 3', '2520 Cool-down'],
  );
  assert.equal(events.filter((e) => e === 'phase:cooldown').length, 1);
  assert.equal(events[events.length - 1], 'done');
  assert.equal(s.rec.target[100], 95);
  assert.equal(s.rec.target[400], 125);
  assert.equal(s.rec.target[700], 185);
  assert.equal(s.rec.target[1200], 95);
  assert.deepEqual(runner.control(), { mode: 'sim', grade: 0 }, 'free spin once the workout is over');
  const ride2 = s.toRide();
  const xml = buildTcx(ride2);
  const laps = [...xml.matchAll(/<\/Track><Notes>([^<]*)<\/Notes>/g)].map((m) => m[1]);
  assert.equal(laps.filter((l) => /^Work \d+$/.test(l)).length, 3, 'Cima counts three work intervals');
  assert.ok(xml.includes('<cima:Kind>Interval Training</cima:Kind></cima:Ride>'));
  assert.ok(xml.includes('<Notes>Week 1 · Threshold 3 × 8 min</Notes>'));
  assert.ok(tcxFilename(ride2).endsWith(' Week 1 - Threshold 3 x 8 min.tcx'), tcxFilename(ride2));
});

test('WorkoutRunner: −/+ 5 W changes only the current step; skip moves on', () => {
  const runner = new WorkoutRunner(rideById('w1-3'), 194); // VO2 max 5 × 3 min
  assert.deepEqual(runner.skip(), ['step:1']); // second warm-up step: same lap
  const ev = runner.skip();
  assert.deepEqual(ev, ['step:2', 'seg:Work 1']);
  assert.equal(runner.target(), 215);
  runner.adjust(-5);
  runner.adjust(-5);
  assert.equal(runner.target(), 205);
  assert.equal(runner.control().watts, 205);
  for (let i = 0; i < 180; i++) runner.tick();
  assert.equal(runner.seg.label, 'Rest 1');
  assert.equal(runner.target(), 95, 'the next step is back on its own target');
  runner.adjust(-500);
  assert.equal(runner.target(), 30, 'never below 30 W');
  assert.equal(runner.elapsed, 10 * 60 + 3 * 60, 'skipped steps count as passed on the shape');
  while (!runner.done) runner.skip();
  assert.equal(runner.remaining(), 0);
  assert.deepEqual(runner.skip(), []);
});

test('Conditioning workouts keep their kind; the Recovery Ride has no week', () => {
  const runner = new WorkoutRunner(ANYTIME, 194);
  const trainer = new SimTrainer({ riderMax: 270 });
  const s = new Session({ trainer, phys: PHYS, kind: ANYTIME.kind, name: rideName(ANYTIME), runner });
  s.startMs = Date.now();
  s.state = 'running';
  s._apply(true);
  for (let i = 0; i < 6 * 60; i++) s.step();
  assert.equal(s.planId, null);
  assert.deepEqual(s.laps.map((l) => l.name), ['Warm-up', 'Recovery']);
  assert.ok(buildTcx(s.toRide()).includes('<cima:Kind>Conditioning</cima:Kind>'));
});
