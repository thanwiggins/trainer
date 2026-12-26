// A ride: owns the 1 Hz recording grid, derived speed/distance, trainer control and (optionally) a test runner.
import { SpeedModel } from './physics.js';
import { RunningStats } from './stats.js';
import { RollingWindow, cleanPower } from './signal.js';
import { gradeAt, eleAt, latAt, lonAt } from './route.js';
import { clamp } from './units.js';

const CHART_LEN = 300;
const MAX_ERG_STEP = 10; // W per second, eases target changes so the trainer does not lurch
const MAX_GRADE_SLEW = 1; // % per second on route rides
const EASE_DOWN_STEP = 40; // W per second when easing off a stalled target
const EASE_FACTOR = 0.5; // eased target as a share of the real one
const EASE_MIN_W = 40;

export class Session {
  /**
   * @param o { trainer, phys, kind, name, route?, runner?, control?, onDraft?, planId? }
   */
  constructor(o) {
    this.trainer = o.trainer;
    this.phys = o.phys;
    this.kind = o.kind;
    this.name = o.name;
    this.route = o.route || null;
    this.runner = o.runner || null;
    this.planId = o.planId || null; // the Training Plan ride this is, if any
    this.onDraft = o.onDraft || null;
    this.id = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    this.state = 'idle'; // idle | running | paused | done
    this.warp = o.trainer.warp || 1;
    this.control = o.control || { mode: 'sim', grade: 0 };

    this.rec = { wall: [], power: [], cad: [], speed: [], dist: [], grade: [], mode: [], target: [] };
    if (this.route) Object.assign(this.rec, { alt: [], lat: [], lon: [] });
    // Interval Training opens on its warm-up; Work and Rest laps follow (toggleWork).
    this.laps = [{ start: 0, name: this.runner ? this.runner.seg.label : this.kind === 'interval' ? 'Warm-up' : this.name }];

    this.model = new SpeedModel(this.phys);
    this.stats = new RunningStats();
    this.w3 = new RollingWindow(3);
    this.w5 = new RollingWindow(5);
    this.chart = { p: [], c: [] };
    this.phaseSeries = []; // 5 s power per second within the current runner phase
    this.phaseTarget = []; // ERG target per second within the current runner phase (null when free)
    this.t = 0;
    this.dist = 0;
    this.speed = 0;
    this.grade = 0;
    this.routeGrade = 0;
    this.lastP = null;
    this.cur = { power: null, cadence: null, stale: true };
    this.pausedMs = 0;
    this.startMs = 0;
    this._frac = 0;
    this._last = 0;
    this._timer = null;
    this._routeEnded = false;
    this.ergCur = null;
    this.easing = false; // spiral-of-death catch active
    this._low = 0;
    this._ok = 0;
    this.sent = { mode: null, grade: null, at: 0, res: null };
    this.listeners = {};
  }

  on(ev, fn) {
    (this.listeners[ev] ||= []).push(fn);
    return () => (this.listeners[ev] = this.listeners[ev].filter((f) => f !== fn));
  }
  emit(ev, d) {
    (this.listeners[ev] || []).forEach((f) => f(d));
  }

  start() {
    this.startMs = Date.now();
    this.state = 'running';
    this._last = performance.now();
    this._apply(true);
    this._timer = setInterval(() => this._beat(), 250);
  }
  pause() {
    if (this.state === 'running') this.state = 'paused';
  }
  resume() {
    if (this.state === 'paused') this.state = 'running';
  }
  lap(name) {
    const at = this.rec.power.length;
    const last = this.laps[this.laps.length - 1];
    // A lap marked in the same second as the last one renames it rather than leaving an empty lap.
    if (last.start === at) last.name = name || last.name;
    else this.laps.push({ start: at, name: name || `Lap ${this.laps.length + 1}` });
  }

  /** Interval Training: true while the current lap is a Work lap. */
  get inWork() {
    return /^Work \d+$/.test(this.laps[this.laps.length - 1].name);
  }

  /**
   * Interval Training: start the next Work or Rest lap, alternating (Rest n follows Work n), so
   * the TCX names every work interval and Cima can count them. Returns the new lap's name.
   */
  toggleWork() {
    const work = this.laps.filter((l) => /^Work \d+$/.test(l.name)).length;
    const name = this.inWork ? `Rest ${work}` : `Work ${work + 1}`;
    this.lap(name);
    return name;
  }
  finish() {
    if (this.state === 'done') return;
    this.state = 'done';
    clearInterval(this._timer);
    this._timer = null;
    this.trainer.setSim?.({ grade: 0, crr: this.phys.crr, cw: this.phys.cw });
  }

  /** Free-ride control: { mode:'sim', grade } | { mode:'erg', watts } | { mode:'res', pct }. */
  setControl(c) {
    this.control = c;
    this._apply(true);
  }

  _beat() {
    const now = performance.now();
    const dt = now - this._last;
    this._last = now;
    if (this.state === 'paused') {
      this.pausedMs += dt;
      return;
    }
    if (this.state !== 'running') return;
    if (dt > 10000 && this.warp === 1) {
      // the page was in the background (timers frozen, Bluetooth data lost): do not invent samples
      this.pausedMs += dt;
      this.emit('gap', dt / 1000);
      return;
    }
    this._frac += (dt / 1000) * this.warp;
    while (this._frac >= 1 && this.state === 'running') {
      this._frac -= 1;
      this.step();
    }
  }

  /** Record one second. Public so tests can drive the session without timers. */
  step() {
    this.trainer.tick?.(1);
    const raw = this.trainer.latest();
    let p = null;
    let c = null;
    let stale = true;
    if (raw && Date.now() - raw.ts < 4000) {
      stale = false;
      p = cleanPower(raw.power);
      if (p == null && raw.power != null) p = this.lastP; // rejected spike: hold the last good value
      c = raw.cadence;
    }
    this.lastP = p ?? this.lastP;
    if (stale) this.lastP = null;
    this.cur = { power: p, cadence: c, stale };

    // grade for physics and the trainer
    const want = this._desired();
    if (this.route && !this.runner) {
      const target = gradeAt(this.route, this.dist);
      this.routeGrade += clamp(target - this.routeGrade, -MAX_GRADE_SLEW, MAX_GRADE_SLEW);
      this.grade = this.routeGrade;
    } else {
      this.grade = want.mode === 'sim' ? want.grade || 0 : 0;
    }
    this._spiral(want, p, c, stale);
    this.speed = this.model.step(p ?? 0, this.grade, 1);
    this.dist += this.speed;
    if (this.route) this.dist = Math.min(this.dist, this.route.total);

    const alt = this.route ? eleAt(this.route, this.dist) : null;
    this.rec.wall.push(this.t * 1000 + this.pausedMs);
    this.rec.power.push(p);
    this.rec.cad.push(c);
    this.rec.speed.push(this.speed);
    this.rec.dist.push(this.dist);
    this.rec.grade.push(Math.round(this.grade * 10) / 10);
    this.rec.mode.push(want.mode);
    this.rec.target.push(want.mode === 'erg' ? this.ergCur ?? want.watts : want.mode === 'res' ? want.pct : null);
    if (this.route) {
      this.rec.alt.push(alt);
      this.rec.lat.push(latAt(this.route, this.dist));
      this.rec.lon.push(lonAt(this.route, this.dist));
    }
    this.stats.push(p, alt);
    this.w3.push(p);
    this.w5.push(p);
    const p5 = this.w5.mean();
    this.chart.p.push(p5);
    this.chart.c.push(c);
    if (this.chart.p.length > CHART_LEN) {
      this.chart.p.shift();
      this.chart.c.shift();
    }
    this.t++;

    if (this.runner) this._runnerEvents(this.runner.tick({ power: p, cadence: c }));
    this.phaseSeries.push(p5);

    if (this.route && !this._routeEnded && this.dist >= this.route.total - 1) {
      this._routeEnded = true;
      this.emit('routeend');
    }

    this._apply(false);
    this.phaseTarget.push(this.sent.mode === 'erg' ? this.sent.watts : null);
    if (this.t % 15 === 0 && this.onDraft) this.onDraft(this.toRide());
    this.emit('second', this.snap());
  }

  /**
   * Spiral-of-death catch. In target-power (ERG) the trainer raises resistance to hold watts, so if
   * cadence sags the load climbs and cadence falls further. When cadence stays below the threshold
   * for 3 s (or power sits well under target at low cadence) the target drops to half until the
   * rider is spinning again, then climbs back at the normal easing rate. The Ramp Test's test phase
   * has its own failure rules and is left alone.
   */
  _spiral(want, p, c, stale) {
    const exempt = this.runner && this.runner.kind === 'ramp' && this.runner.phase === 'test';
    if (want.mode !== 'erg' || exempt || stale || this.state !== 'running') {
      this._low = 0;
      this._ok = 0;
      if (this.easing) {
        this.easing = false;
        this.emit('ease', false);
      }
      return;
    }
    const thr = this.phys.lowCad ?? 40;
    const goal = Math.round(want.watts);
    if (!this.easing) {
      const cadLow = c != null && c < thr;
      const pLow = p != null && p < 0.7 * goal && c != null && c < thr + 15;
      this._low = cadLow || pLow ? this._low + 1 : 0;
      if (this._low >= 3) {
        this.easing = true;
        this._low = 0;
        this._ok = 0;
        this.emit('ease', true);
      }
    } else {
      this._ok = c != null && c >= thr + 10 ? this._ok + 1 : 0;
      if (this._ok >= 3) {
        this.easing = false;
        this._ok = 0;
        this.emit('ease', false);
      }
    }
  }

  _runnerEvents(events) {
    for (const e of events) {
      if (e.startsWith('seg:')) {
        this.laps.push({ start: this.rec.power.length, name: e.slice(4) });
        this.emit('segment', e.slice(4));
      }
      if (e === 'phase:test' || e === 'phase:cooldown') {
        this.phaseSeries = [];
        this.phaseTarget = [];
      }
      this.emit('event', e);
      if (e === 'done') this.emit('done');
    }
  }

  /** Skip the current test phase (warm-up -> test, test -> cool-down, cool-down -> done). */
  skipPhase() {
    if (!this.runner) return;
    this._runnerEvents(this.runner.skip());
    this._apply(true);
    this.emit('second', this.snap());
  }

  /** A Training Plan workout: make the current step `d` W harder (or easier), right away. */
  adjustTarget(d) {
    if (!this.runner?.adjust) return;
    this.runner.adjust(d);
    this._apply(true);
    this.emit('second', this.snap());
  }

  _desired() {
    if (this.runner) return this.runner.control();
    if (this.route) return { mode: 'sim', grade: this.routeGrade };
    return this.control;
  }

  /** Push the desired control to the trainer, only when something changed. */
  _apply(force) {
    const want = this._desired();
    const tr = this.trainer;
    const now = Date.now();
    if (want.mode === 'erg') {
      let goal = Math.round(want.watts);
      if (this.easing) goal = Math.min(goal, Math.max(EASE_MIN_W, Math.round(goal * EASE_FACTOR)));
      if (this.sent.mode !== 'erg' || this.ergCur == null) this.ergCur = goal;
      else this.ergCur += clamp(goal - this.ergCur, this.easing ? -EASE_DOWN_STEP : -MAX_ERG_STEP, MAX_ERG_STEP);
      if (force || this.sent.mode !== 'erg' || this.sent.watts !== this.ergCur) {
        tr.setErg(this.ergCur);
        this.sent = { mode: 'erg', watts: this.ergCur, at: now };
      }
    } else if (want.mode === 'sim') {
      const g = Math.round((want.grade || 0) * 10) / 10;
      const changed = this.sent.mode !== 'sim' || Math.abs(g - this.sent.grade) >= 0.1;
      if (force || changed || now - this.sent.at > 5000) {
        tr.setSim({ grade: g, crr: this.phys.crr, cw: this.phys.cw, effort: want.effort ?? 0.62 });
        this.sent = { mode: 'sim', grade: g, at: now };
      }
      this.ergCur = null;
    } else if (want.mode === 'res') {
      if (force || this.sent.mode !== 'res' || this.sent.res !== want.pct) {
        tr.setResistance(want.pct);
        this.sent = { mode: 'res', res: want.pct, at: now };
      }
      this.ergCur = null;
    }
  }

  snap() {
    const st = this.stats;
    return {
      t: this.t,
      state: this.state,
      power: this.cur.power,
      p3: this.w3.mean(),
      cadence: this.cur.cadence,
      stale: this.cur.stale,
      speed: this.speed,
      dist: this.dist,
      grade: this.grade,
      mode: this._desired().mode,
      easing: this.easing,
      avgP: st.avg,
      avg30: st.avg30,
      kj: st.kj,
      np: st.npValue,
      max: st.max,
      climb: st.climb,
      best60: st.best60,
    };
  }

  toRide() {
    const st = this.stats;
    return {
      id: this.id,
      kind: this.kind,
      name: this.name,
      startMs: this.startMs,
      durationS: st.n,
      distM: this.dist,
      rec: this.rec,
      laps: this.laps,
      summary: { avgP: st.avg, np: st.npValue, kj: st.kj, maxP: st.max, climbM: st.climb, best60: st.best60 },
      result: this.runner ? this.runner.result() : null,
    };
  }
}
