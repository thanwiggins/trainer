// User settings and the physics / test parameters derived from them.
import { kvGet, kvPut } from './store.js';
import { lbToKg } from './units.js';
import { windCoeff } from './physics.js';

export const POSITIONS = {
  hoods: { label: 'Hoods', cda: 0.32 },
  drops: { label: 'Drops', cda: 0.28 },
  tops: { label: 'Tops, upright', cda: 0.4 },
};

export const DEFAULTS = {
  riderLb: 135,
  kitLb: 3,
  bikes: [
    { id: 'allez', name: 'Specialized Allez', lb: 22 },
    { id: 'ozark', name: 'Ozark Trail G1 Explorer', lb: 31 },
  ],
  bikeId: 'allez',
  position: 'hoods',
  crr: 0.004,
  eff: 0.975,
  rho: 1.225,
  ftp: null,
  warmupMin: 10,
  coolMin: 5,
  warmupW: null, // null = automatic
  coolW: null,
  rampStart: 100,
  rampStep: 20,
  momentum: 0.5, // 1 = real-road inertia, lower = snappier displayed speed
  lowCad: 40, // rpm: below this in Target power the trainer eases off (spiral-of-death catch)
};

export async function loadSettings() {
  const saved = (await kvGet('settings')) || {};
  return { ...DEFAULTS, ...saved };
}
export const saveSettings = (s) => kvPut('settings', s);

export const currentBike = (s) => s.bikes.find((b) => b.id === s.bikeId) || s.bikes[0];

/** Physics parameters (SI) for the speed model and the trainer simulation. */
export function physicsFor(s) {
  const mass = lbToKg(s.riderLb + s.kitLb + currentBike(s).lb);
  const cda = POSITIONS[s.position]?.cda ?? 0.32;
  return { mass, cda, crr: s.crr, rho: s.rho, eff: s.eff, cw: windCoeff(s.rho, cda), momentum: s.momentum, lowCad: s.lowCad };
}

const to5 = (w) => Math.round(w / 5) * 5;

export function warmupWatts(s) {
  if (s.warmupW) return s.warmupW;
  return s.ftp ? Math.max(60, to5(s.ftp * 0.55)) : 100;
}
export function coolWatts(s) {
  if (s.coolW) return s.coolW;
  return s.ftp ? Math.max(50, to5(s.ftp * 0.4)) : 80;
}

export function testOptions(s) {
  return {
    warmupMin: s.warmupMin,
    warmupW: warmupWatts(s),
    coolMin: s.coolMin,
    coolW: coolWatts(s),
    recoverW: coolWatts(s),
    rampStart: s.rampStart,
    rampStep: s.rampStep,
    ftp: s.ftp,
  };
}
