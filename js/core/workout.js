// Runs a Training Plan workout by itself: the ERG target of each step, and a new lap whenever the
// lap name changes (Warm-up, Work 1, Rest 1, …, Cool-down), so Cima counts an Interval Training
// ride's Work laps. It has TestRunner's shape (seg, phase, control, tick, skip, remaining, result),
// so the Session drives both the same way.
//
// Events from tick() and skip(): 'step:<i>' on every new step, 'seg:<lap>' when the lap changes
// (the Session starts the lap), 'phase:cooldown' on reaching the cool-down (where a plan ride
// checks off) and 'done' after the last step, when the trainer is let go to free spin.
import { stepsAt } from './plan.js';

const MIN_W = 30;

export class WorkoutRunner {
  constructor(workout, ftp) {
    this.kind = 'workout';
    this.workout = workout;
    this.ftp = ftp;
    this.steps = stepsAt(workout, ftp);
    this.total = this.steps.reduce((a, s) => a + s.s, 0);
    this.i = 0;
    this.t = 0; // seconds into the current step
    this.adj = 0; // W added to this step's target by the rider
    this.done = false;
  }

  get seg() {
    return this.steps[Math.min(this.i, this.steps.length - 1)];
  }
  get next() {
    return this.done ? null : this.steps[this.i + 1] || null;
  }
  get phase() {
    return this.done || this.seg.label === 'Cool-down' ? 'cooldown' : 'main';
  }
  /** Planned seconds behind: every earlier step plus this one so far. */
  get elapsed() {
    if (this.done) return this.total;
    let a = this.t;
    for (let k = 0; k < this.i; k++) a += this.steps[k].s;
    return a;
  }

  target() {
    return this.done ? null : Math.max(MIN_W, this.seg.watts + this.adj);
  }
  control() {
    return this.done ? { mode: 'sim', grade: 0 } : { mode: 'erg', watts: this.target() };
  }
  remaining() {
    return this.done ? 0 : Math.max(0, this.seg.s - this.t);
  }

  /** Make this step `d` W harder (or easier); the next step starts on its own target. */
  adjust(d) {
    if (!this.done) this.adj = Math.max(MIN_W - this.seg.watts, this.adj + d);
  }

  /** Advance one second. */
  tick() {
    const ev = [];
    if (this.done) return ev;
    this.t++;
    if (this.t >= this.seg.s) this._enter(this.i + 1, ev);
    return ev;
  }

  /** Move on to the next step now. */
  skip() {
    const ev = [];
    if (!this.done) this._enter(this.i + 1, ev);
    return ev;
  }

  result() {
    return null;
  }

  _enter(i, ev) {
    const prev = this.seg;
    this.t = 0;
    this.adj = 0;
    if (i >= this.steps.length) {
      this.done = true;
      ev.push('done');
      return;
    }
    this.i = i;
    const s = this.steps[i];
    ev.push('step:' + i);
    if (s.label !== prev.label) ev.push('seg:' + s.label);
    if (s.label === 'Cool-down' && prev.label !== 'Cool-down') ev.push('phase:cooldown');
  }
}
