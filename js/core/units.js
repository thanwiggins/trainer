// All internal data is SI (metres, seconds, watts, kg). Convert only for display.
export const LB = 0.45359237;
export const MI = 1609.344;
export const FT = 0.3048;

export const lbToKg = (lb) => lb * LB;
export const mToMi = (m) => m / MI;
export const mToFt = (m) => m / FT;
export const mpsToMph = (v) => (v * 3600) / MI;

/** 75 -> "1:15", 3725 -> "1:02:05" */
export function clock(sec) {
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export const round = (v) => Math.round(v);
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
