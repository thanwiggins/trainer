// The 8-week Training Plan: three rides a week, every target a share of FTP so the watts follow the
// FTP in Settings (a Ramp Test that saves its result moves the later weeks up). Weeks 4 and 8 are
// light and end on a Ramp Test. A ride checks off when it reaches its cool-down (a Ramp Test when it
// gives a result); a ride can be ridden again, and each time is kept. The checks live on this phone
// (kv 'plan'); Reset clears them and leaves Ride History alone. The Recovery Ride below the weeks
// never checks off.
import { kvGet, kvPut } from './store.js';

// Coggan's seven power zones as shares of FTP, the ones Cima shades its rides by.
export const ZONES = [
  { z: 1, name: 'Recovery', hi: 0.55 },
  { z: 2, name: 'Endurance', hi: 0.75 },
  { z: 3, name: 'Tempo', hi: 0.9 },
  { z: 4, name: 'Threshold', hi: 1.05 },
  { z: 5, name: 'VO2 max', hi: 1.2 },
  { z: 6, name: 'Anaerobic', hi: 1.5 },
  { z: 7, name: 'Neuromuscular', hi: Infinity },
];
export const zoneOf = (w, ftp) => ZONES.find((z) => w < z.hi * ftp) || ZONES[6];

export const KIND_NAMES = { interval: 'Interval Training', conditioning: 'Conditioning', ramp: 'FTP Test' };

const to5 = (w) => Math.round(w / 5) * 5;

// A step: `min` minutes at `pct` of FTP. Steps that share a label are one lap.
const S = (min, pct, label) => ({ s: min * 60, pct, label });
const WARM = [S(5, 0.5, 'Warm-up'), S(5, 0.65, 'Warm-up')];
const COOL = [S(5, 0.45, 'Cool-down')];

/** n efforts with easy riding between: Work 1, Rest 1, Work 2, … (the laps Cima counts as work). */
function reps(n, min, pct, restMin) {
  const out = [];
  for (let i = 1; i <= n; i++) {
    out.push(S(min, pct, `Work ${i}`));
    if (i < n) out.push(S(restMin, 0.5, `Rest ${i}`));
  }
  return out;
}

const threshold = (n, min, pct) => ({
  kind: 'interval',
  name: `Threshold ${n} × ${min} min`,
  steps: [...WARM, ...reps(n, min, pct, min >= 15 ? 5 : 4), ...COOL],
});

const vo2 = (n, min, pct) => ({ kind: 'interval', name: `VO2 max ${n} × ${min} min`, steps: [...WARM, ...reps(n, min, pct, 3), ...COOL] });

/** Z2 with Z3 tempo blocks: `blocks` is [[minutes, share of FTP], …]. */
function endurance(blocks) {
  let n = 0;
  const main = blocks.map(([min, pct]) => S(min, pct, pct >= 0.75 ? `Tempo ${++n}` : 'Endurance'));
  const tempo = main.filter((s) => s.pct >= 0.75);
  return {
    kind: 'conditioning',
    name: tempo.length ? `Endurance + tempo ${tempo.length} × ${tempo[0].s / 60} min` : 'Endurance',
    steps: [...WARM, ...main, ...COOL],
  };
}

const recovery = () => ({ kind: 'conditioning', name: 'Recovery Ride', steps: [S(5, 0.45, 'Warm-up'), S(25, 0.52, 'Recovery'), S(5, 0.45, 'Cool-down')] });

/** Two days before a test: Z2 with three 1-minute Z5 efforts, to arrive fresh but sharp. */
const openers = () => ({
  kind: 'conditioning',
  name: 'Openers',
  steps: [...WARM, S(15, 0.68, 'Endurance'), ...[1, 2, 3].flatMap((i) => [S(1, 1.15, `Opener ${i}`), S(2, 0.5, `Easy ${i}`)]), S(5, 0.68, 'Endurance'), ...COOL],
});

/** The Trainer's own Ramp Test (its steps come from Settings: see rampSteps). */
const ramp = () => ({ kind: 'ramp', name: 'Ramp Test', steps: [] });

export const PLAN = [
  [threshold(3, 8, 0.95), endurance([[45, 0.68]]), vo2(5, 3, 1.12)],
  [threshold(3, 10, 0.95), endurance([[5, 0.68], [10, 0.83], [10, 0.68], [10, 0.83], [10, 0.68]]), vo2(6, 3, 1.12)],
  [threshold(3, 12, 0.95), endurance([[5, 0.68], [15, 0.83], [5, 0.68], [15, 0.83], [5, 0.68]]), vo2(5, 4, 1.12)],
  [recovery(), openers(), ramp()],
  [threshold(2, 15, 0.97), endurance([[5, 0.68], [10, 0.85], [5, 0.68], [10, 0.85], [5, 0.68], [10, 0.85]]), vo2(6, 3, 1.15)],
  [threshold(2, 18, 0.97), endurance([[3, 0.68], [12, 0.85], [3, 0.68], [12, 0.85], [3, 0.68], [12, 0.85]]), vo2(5, 4, 1.15)],
  [threshold(2, 20, 0.97), endurance([[2, 0.68], [20, 0.85], [2, 0.68], [20, 0.85], [1, 0.68]]), vo2(5, 5, 1.1)],
  [recovery(), openers(), ramp()],
].map((rides, w) => ({ week: w + 1, rides: rides.map((r, i) => ({ ...r, id: `w${w + 1}-${i + 1}`, week: w + 1 })) }));

/** Every plan ride in order. */
export const RIDES = PLAN.flatMap((w) => w.rides);

/** The Recovery Ride for any day: not part of the weeks, never checked off. */
export const ANYTIME = { ...recovery(), id: 'recovery', week: null };

export const rideById = (id) => (id === ANYTIME.id ? ANYTIME : RIDES.find((r) => r.id === id) || null);

/** The name a ride is saved under, which Cima shows: "Week 2 · Threshold 3 × 10 min". */
export const rideName = (r) => (r.week ? `Week ${r.week} · ${r.name}` : r.name);

/** A workout's steps with their watts (to the nearest 5) and zone at `ftp`. */
export function stepsAt(workout, ftp) {
  return workout.steps.map((s) => {
    const watts = to5(s.pct * ftp);
    return { ...s, watts, zone: zoneOf(watts, ftp).z };
  });
}

/**
 * The Ramp Test drawn as steps, from the test options in Settings: the warm-up, the ramp up to one
 * step past where `ftp` came from (75% of the best minute), and the cool-down.
 */
export function rampSteps(o, ftp) {
  const f = ftp || 200;
  const top = Math.ceil(f / 0.75 / o.rampStep) * o.rampStep + o.rampStep;
  const steps = [{ s: o.warmupMin * 60, watts: o.warmupW, label: 'Warm-up' }];
  for (let w = o.rampStart; w <= top; w += o.rampStep) steps.push({ s: 60, watts: w, label: 'Ramp' });
  steps.push({ s: o.coolMin * 60, watts: o.coolW, label: 'Cool-down' });
  return steps.map((s) => ({ ...s, zone: zoneOf(s.watts, f).z }));
}

export const seconds = (steps) => steps.reduce((a, s) => a + s.s, 0);

// ---- progress: { [ride id]: [time done (ms), …] } ----
const KEY = 'plan';

export async function loadDone() {
  return (await kvGet(KEY))?.done || {};
}
const saveDone = (done) => kvPut(KEY, { done });

export async function markDone(id, at = Date.now()) {
  const done = await loadDone();
  done[id] = [...(done[id] || []), at];
  await saveDone(done);
  return done;
}

export async function unmark(id) {
  const done = await loadDone();
  delete done[id];
  await saveDone(done);
  return done;
}

export async function resetPlan() {
  await saveDone({});
  return {};
}

/** The first plan ride not done yet, or null once all are. */
export const nextRide = (done) => RIDES.find((r) => !done[r.id]?.length) || null;
