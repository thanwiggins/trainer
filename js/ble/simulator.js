// A fake trainer with the same interface as Trainer, so every screen can be tested without pedalling.
// A simulated rider follows ERG targets until they exceed `riderMax`, then fades, which is what
// triggers the ramp-test failure detection.

function noise(s) {
  return (Math.random() + Math.random() + Math.random() - 1.5) * (2 * s) / 1.5;
}

export class SimTrainer {
  constructor({ warp = 1, riderMax = 270 } = {}) {
    this.kind = 'sim';
    this.status = 'connected';
    this.deviceName = 'Simulator';
    this.warp = warp;
    this.riderMax = riderMax;
    this.listeners = {};
    this.control = { mode: 'sim', grade: 0 };
    this.effort = 0.62;
    this.p = 0;
    this.c = 0;
    this.t = 0;
    this.powerRange = { min: 0, max: 1000, inc: 1 };
  }
  on(ev, fn) {
    (this.listeners[ev] ||= []).push(fn);
    return () => (this.listeners[ev] = this.listeners[ev].filter((f) => f !== fn));
  }
  emit(ev, d) {
    (this.listeners[ev] || []).forEach((f) => f(d));
  }
  log(m) {
    this.emit('log', m);
  }
  disconnect() {
    this.status = 'disconnected';
    this.emit('status', 'disconnected');
  }

  /** Advance the rider model by dt seconds (the session calls this once per ride-second). */
  tick(dt = 1) {
    this.t += dt;
    const c = this.control;
    let target;
    let cadTarget = 88;
    if (c.mode === 'erg') {
      if (c.watts > this.riderMax) {
        // can no longer hold the target: power and cadence fall away
        target = Math.max(0, this.p - 30);
        cadTarget = Math.max(0, this.c - 7);
      } else {
        target = c.watts;
        cadTarget = 90 + Math.sin(this.t / 40) * 3;
      }
    } else if (c.mode === 'res') {
      target = this.riderMax * (0.45 + c.pct / 250);
    } else {
      const base = this.riderMax * this.effort;
      target = Math.min(this.riderMax * 1.05, Math.max(0, base + (c.grade || 0) * 4 + Math.sin(this.t / 25) * 12));
      cadTarget = 88 - (c.grade || 0) * 0.8 + Math.sin(this.t / 30) * 3;
    }
    this.p += (target - this.p) * 0.6;
    this.c += (cadTarget - this.c) * 0.4;
    this.p = Math.max(0, this.p);
  }

  latest() {
    const p = Math.max(0, Math.round(this.p + (this.p > 5 ? noise(3) : 0)));
    const cad = this.c < 5 ? 0 : Math.round(this.c + noise(1.5));
    return { power: p, cadence: cad, speedKph: null, ts: Date.now() };
  }

  setErg(watts) {
    this.control = { mode: 'erg', watts };
    this.log(`ERG ${Math.round(watts)} W`);
  }
  setSim({ grade = 0, effort }) {
    this.control = { mode: 'sim', grade };
    if (effort != null) this.effort = effort;
    this.log(`Slope ${grade.toFixed(1)}%`);
  }
  setResistance(pct) {
    this.control = { mode: 'res', pct };
    this.log(`Resistance ${Math.round(pct)}%`);
  }
  async stopControl() {}
  setEffort(e) {
    this.effort = e;
  }
}
