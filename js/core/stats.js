// Incremental ride statistics.
import { RollingWindow, NormalizedPower } from './signal.js';

export class RunningStats {
  constructor() {
    this.n = 0; // seconds recorded
    this.sum = 0; // watt-seconds
    this.cnt = 0; // seconds with a power value
    this.max = 0;
    this.np = new NormalizedPower();
    this.w30 = new RollingWindow(30);
    this.w60 = new RollingWindow(60);
    this.best60 = null;
    this.climb = 0;
    this.lastEle = null;
  }
  push(p, ele = null) {
    this.n++;
    if (p != null) {
      this.sum += p;
      this.cnt++;
      if (p > this.max) this.max = p;
    }
    this.np.push(p);
    this.w30.push(p);
    this.w60.push(p);
    if (this.w60.complete) {
      const m = this.w60.mean();
      if (this.best60 == null || m > this.best60) this.best60 = m;
    }
    if (ele != null) {
      if (this.lastEle != null && ele > this.lastEle) this.climb += ele - this.lastEle;
      this.lastEle = ele;
    }
  }
  get avg() {
    return this.cnt ? this.sum / this.cnt : null;
  }
  /** Work in kilojoules. */
  get kj() {
    return this.sum / 1000;
  }
  get avg30() {
    return this.w30.mean();
  }
  get npValue() {
    return this.np.value ?? this.avg;
  }
  /** Intensity factor and TSS against an FTP (null if no FTP). */
  load(ftp) {
    if (!ftp || this.npValue == null) return null;
    const IF = this.npValue / ftp;
    const tss = ((this.n * this.npValue * IF) / (ftp * 3600)) * 100;
    return { IF, tss };
  }
}
