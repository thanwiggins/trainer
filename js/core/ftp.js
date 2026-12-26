// FTP test plans, failure detection and result formulas.
// Protocols checked against published descriptions:
//   Ramp:   FTP = 75% of best 1-minute power (partial last step counts, soft-pedalling afterwards does not).
//   Coggan: FTP = average power over the full 60 minutes.
//   CTS:    two 8-minute all-out efforts, 10 minutes easy between; FTP = 90% of the HIGHER average.
import { RollingWindow, bestRolling, mean } from './signal.js';

export const TESTS = {
  ramp: { name: 'Ramp Test' },
  coggan: { name: 'Coggan Test' },
  cts: { name: 'CTS Field Test' },
};

export const CTS_EFFORT_S = 8 * 60;
export const CTS_RECOVERY_S = 10 * 60;
export const COGGAN_S = 60 * 60;

export function rampResult(powers) {
  const b = bestRolling(powers, 60);
  if (!b) return null;
  return { best: b.best, ftp: Math.round(b.best * 0.75) };
}

export function cogganResult(powers) {
  if (powers.length < COGGAN_S) return null;
  const avg = mean(powers);
  return avg == null ? null : { avg, ftp: Math.round(avg) };
}

export function ctsResult(e1, e2) {
  if (e1.length < CTS_EFFORT_S || e2.length < CTS_EFFORT_S) return null;
  const a1 = mean(e1);
  const a2 = mean(e2);
  if (a1 == null || a2 == null) return null;
  return { a1, a2, better: Math.max(a1, a2), ftp: Math.round(0.9 * Math.max(a1, a2)) };
}

/** Build the ordered list of segments for a test. */
export function makePlan(kind, o) {
  const plan = [{ phase: 'warmup', label: 'Warm-up', dur: o.warmupMin * 60, erg: o.warmupW }];
  if (kind === 'ramp') plan.push({ phase: 'test', label: 'Ramp', dur: Infinity, ramp: true });
  else if (kind === 'coggan') plan.push({ phase: 'test', label: 'Coggan', dur: COGGAN_S, free: true });
  else {
    plan.push({ phase: 'test', label: 'Effort 1', dur: CTS_EFFORT_S, free: true, effort: 1 });
    plan.push({ phase: 'test', label: 'Recovery', dur: CTS_RECOVERY_S, erg: o.recoverW });
    plan.push({ phase: 'test', label: 'Effort 2', dur: CTS_EFFORT_S, free: true, effort: 2 });
  }
  plan.push({ phase: 'cooldown', label: 'Cool-down', dur: o.coolMin * 60, erg: o.coolW });
  return plan;
}

export class TestRunner {
  /**
   * @param kind 'ramp' | 'coggan' | 'cts'
   * @param o { warmupMin, warmupW, coolMin, coolW, recoverW, rampStart, rampStep, ftp }
   */
  constructor(kind, o) {
    this.kind = kind;
    this.o = { rampStart: 100, rampStep: 20, recoverW: o.coolW, ...o };
    this.plan = makePlan(kind, this.o);
    this.i = 0;
    this.t = 0; // seconds into the current segment
    this.testT = 0; // seconds spent in test-phase segments
    this.testP = []; // every test-phase sample (ramp / coggan)
    this.eff = { 1: [], 2: [] };
    this.done = false;
    this.endedBy = null; // 'fail' | 'skip' | 'complete'
    this.res = null; // computed once when the test phase ends
    // ramp failure detection state
    this.w6 = new RollingWindow(6);
    this.w3 = new RollingWindow(3);
    this.cadLow = 0;
    this.countdown = null;
    this.grace = 0;
    this.recoverOk = 0;
    this.rampBest = new RollingWindow(60);
    this.rampBestVal = null;
  }

  get seg() {
    return this.plan[Math.min(this.i, this.plan.length - 1)];
  }
  get phase() {
    return this.done ? 'cooldown' : this.seg.phase;
  }

  rampTarget(t = this.t) {
    return this.o.rampStart + Math.floor(t / 60) * this.o.rampStep;
  }

  /** What the trainer should be doing right now. */
  control() {
    const s = this.seg;
    if (this.done) return { mode: 'sim', grade: 0 };
    if (s.ramp) return { mode: 'erg', watts: this.rampTarget() };
    if (s.free) return { mode: 'sim', grade: 0, effort: 0.92 };
    return { mode: 'erg', watts: s.erg };
  }

  /** Time remaining in the current segment (null if open-ended). */
  remaining() {
    const s = this.seg;
    return Number.isFinite(s.dur) ? Math.max(0, s.dur - this.t) : null;
  }

  _enter(i, events) {
    this.i = i;
    this.t = 0;
    const s = this.plan[i];
    if (!s) return;
    events.push('seg:' + s.label);
  }

  _endTest(how, events) {
    this.endedBy = how;
    this.res = this._computeResult();
    // jump to the cool-down segment
    const cd = this.plan.findIndex((s) => s.phase === 'cooldown');
    this.countdown = null;
    this._enter(cd, events);
    events.push('phase:cooldown');
  }

  skip() {
    const events = [];
    if (this.done) return events;
    const s = this.seg;
    if (s.phase === 'warmup') {
      this._enter(this.i + 1, events);
      events.push('phase:test');
    } else if (s.phase === 'test') {
      this._endTest('skip', events);
    } else {
      this.done = true;
      events.push('done');
    }
    return events;
  }

  keepGoing() {
    if (this.countdown != null) {
      this.countdown = null;
      this.grace = 20;
      this.recoverOk = 0;
      return true;
    }
    return false;
  }

  /** Advance one second. `s` = { power, cadence } (either may be null). */
  tick(s) {
    const events = [];
    if (this.done) return events;
    const seg = this.seg;
    const p = s.power;

    if (seg.phase === 'test') {
      this.testT++;
      if (seg.ramp || this.kind === 'coggan') this.testP.push(p);
      if (seg.effort) this.eff[seg.effort].push(p);
      if (seg.ramp) {
        this.rampBest.push(p);
        if (this.rampBest.complete) {
          const m = this.rampBest.mean();
          if (this.rampBestVal == null || m > this.rampBestVal) this.rampBestVal = m;
        }
        this._detectFailure(s, events);
      }
    }

    // the ramp may have ended inside _detectFailure (jumped to cool-down)
    if (this.seg.phase === 'cooldown' && seg.phase === 'test') {
      return events;
    }

    this.t++;
    if (Number.isFinite(seg.dur) && this.t >= seg.dur) {
      const next = this.i + 1;
      if (next >= this.plan.length) {
        this.done = true;
        events.push('done');
      } else if (this.plan[next].phase === 'cooldown') {
        this._endTest(this.kind === 'ramp' ? 'skip' : 'complete', events);
      } else {
        this._enter(next, events);
        if (this.plan[next].phase === 'test' && seg.phase === 'warmup') events.push('phase:test');
      }
    }
    return events;
  }

  _detectFailure(s, events) {
    const target = this.rampTarget();
    const p = s.power;
    this.w6.push(p);
    this.w3.push(p);
    this.cadLow = s.cadence != null && s.cadence < 40 ? this.cadLow + 1 : 0;
    if (this.grace > 0) this.grace--;
    const stepT = this.t % 60;

    if (this.countdown != null) {
      const stopped = this.cadLow >= 3;
      if (this.w3.complete && this.w3.mean() >= 0.92 * target && !stopped) this.recoverOk++;
      else this.recoverOk = 0;
      if (this.recoverOk >= 3) {
        this.keepGoing();
        events.push('failcancel');
        return;
      }
      this.countdown--;
      events.push('failing:' + this.countdown);
      if (this.countdown <= 0) this._endTest('fail', events);
      return;
    }

    if (this.grace > 0 || this.t < 45) return;
    const lowPower = stepT >= 8 && this.w6.cnt >= 5 && this.w6.mean() < 0.8 * target;
    const stopped = this.cadLow >= 5;
    if (lowPower || stopped) {
      this.countdown = 5;
      this.recoverOk = 0;
      events.push('failing:5');
    }
  }

  _computeResult() {
    if (this.kind === 'ramp') {
      const r = rampResult(this.testP);
      return r ? { ok: true, ftp: r.ftp, value: r.best, text: `75% of your best minute, ${Math.round(r.best)} W` } : { ok: false, reason: 'Needs at least one full minute of ramp.' };
    }
    if (this.kind === 'coggan') {
      const r = cogganResult(this.testP);
      return r ? { ok: true, ftp: r.ftp, value: r.avg, text: `Average power for the hour, ${Math.round(r.avg)} W` } : { ok: false, reason: 'The full 60 minutes were not completed.' };
    }
    const r = ctsResult(this.eff[1], this.eff[2]);
    return r
      ? { ok: true, ftp: r.ftp, value: r.better, text: `90% of your better effort, ${Math.round(r.better)} W (${Math.round(r.a1)} and ${Math.round(r.a2)} W)` }
      : { ok: false, reason: 'Both 8-minute efforts need to be completed.' };
  }

  /** Result once the test phase has ended, plus a sanity note against the current FTP. */
  result() {
    if (!this.res) return null;
    const r = { ...this.res };
    const cur = this.o.ftp;
    if (r.ok && cur) {
      r.delta = r.ftp - cur;
      const pct = Math.abs(r.delta) / cur;
      if (pct > 0.25) r.warn = `That is ${Math.round(pct * 100)}% away from your current FTP. Check before saving.`;
    }
    return r;
  }

  /** Live numbers shown while the test is running. */
  live() {
    if (this.kind === 'ramp') {
      return { bestMinute: this.rampBestVal, ftpIfStop: this.rampBestVal == null ? null : Math.round(this.rampBestVal * 0.75) };
    }
    if (this.kind === 'coggan') {
      const seg = this.seg;
      return { avg: seg.phase === 'test' || this.res ? mean(this.testP) : null };
    }
    const a1 = this.eff[1].length ? mean(this.eff[1]) : null;
    const a2 = this.eff[2].length ? mean(this.eff[2]) : null;
    return { a1, a2 };
  }
}
