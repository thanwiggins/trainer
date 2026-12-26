// Power -> speed physics for a rider on a virtual road.
export const G = 9.80665;

/** Wind-resistance coefficient the trainer wants (kg/m): 0.5 * rho * CdA. */
export const windCoeff = (rho, cda) => 0.5 * rho * cda;

/** Total resisting force (N) at ground speed v (m/s). grade in percent. */
export function resistForce(v, { mass, cda, crr, rho, grade = 0 }) {
  const th = Math.atan(grade / 100);
  const aero = 0.5 * rho * cda * v * Math.abs(v);
  const roll = crr * mass * G * Math.cos(th);
  const grav = mass * G * Math.sin(th);
  return aero + roll + grav;
}

/** Steady-state speed (m/s) for rider power P (W). One positive root, found by bisection. */
export function solveSpeed(P, pr) {
  const pw = Math.max(0, P) * pr.eff;
  const f = (v) => resistForce(v, pr) * v - pw;
  let lo = 0;
  let hi = 60;
  if (f(hi) < 0) return hi;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) > 0) hi = mid;
    else lo = mid;
  }
  return (lo + hi) / 2;
}

/**
 * Speed with realistic inertia: integrates kinetic energy so speed lags power the way a
 * real bike does, and settles to solveSpeed() in steady state.
 */
export class SpeedModel {
  constructor(pr) {
    this.pr = pr; // { mass, cda, crr, rho, eff }
    this.v = 0;
  }
  step(P, grade, dt = 1) {
    const { mass, eff } = this.pr;
    // momentum 1 = real-road inertia; lower = snappier (speed follows power sooner, coasts down sooner)
    const meff = mass * (this.pr.momentum ?? 1) + 0.5;
    const n = Math.max(1, Math.ceil(dt / 0.25));
    const h = dt / n;
    let E = 0.5 * meff * this.v * this.v;
    for (let i = 0; i < n; i++) {
      const v = Math.sqrt((2 * E) / meff);
      E += (eff * Math.max(0, P) - resistForce(v, { ...this.pr, grade }) * v) * h;
      if (E < 0) E = 0;
    }
    this.v = Math.sqrt((2 * E) / meff);
    return this.v;
  }
}
