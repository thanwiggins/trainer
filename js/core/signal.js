// Smoothing, rolling windows and averages. Pure functions, no DOM.

/** Fixed-size rolling window that tolerates missing (null) samples. */
export class RollingWindow {
  constructor(n) {
    this.n = n;
    this.buf = new Array(n).fill(null);
    this.i = 0;
    this.sum = 0;
    this.cnt = 0;
    this.len = 0;
  }
  push(v) {
    const old = this.buf[this.i];
    if (old != null) {
      this.sum -= old;
      this.cnt--;
    }
    this.buf[this.i] = v;
    if (v != null) {
      this.sum += v;
      this.cnt++;
    }
    this.i = (this.i + 1) % this.n;
    if (this.len < this.n) this.len++;
  }
  /** True once n samples have been pushed. */
  get full() {
    return this.len >= this.n;
  }
  /** True when the window is full and has no gaps. */
  get complete() {
    return this.len >= this.n && this.cnt === this.n;
  }
  mean() {
    return this.cnt ? this.sum / this.cnt : null;
  }
}

/** Mean of the non-null values, or null. */
export function mean(arr) {
  let s = 0;
  let c = 0;
  for (const v of arr) {
    if (v != null) {
      s += v;
      c++;
    }
  }
  return c ? s / c : null;
}

/**
 * Best rolling average over `n` consecutive samples, windows containing a gap are skipped.
 * Returns { best, end } where end is the index of the last sample of the best window, or null.
 */
export function bestRolling(arr, n) {
  if (arr.length < n) return null;
  let sum = 0;
  let nulls = 0;
  let best = -Infinity;
  let end = -1;
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i];
    if (v == null) nulls++;
    else sum += v;
    if (i >= n) {
      const o = arr[i - n];
      if (o == null) nulls--;
      else sum -= o;
    }
    if (i >= n - 1 && nulls === 0 && sum / n > best) {
      best = sum / n;
      end = i;
    }
  }
  return end < 0 ? null : { best, end };
}

/** Incremental Normalized Power (30 s rolling mean, 4th-power mean, 4th root). */
export class NormalizedPower {
  constructor() {
    this.w = new RollingWindow(30);
    this.s4 = 0;
    this.k = 0;
  }
  push(p) {
    this.w.push(p);
    if (this.w.complete) {
      const m = this.w.mean();
      this.s4 += m * m * m * m;
      this.k++;
    }
  }
  get value() {
    return this.k ? Math.pow(this.s4 / this.k, 0.25) : null;
  }
}

/** Exponential moving average. */
export class Ema {
  constructor(alpha) {
    this.a = alpha;
    this.v = null;
  }
  push(x) {
    if (x == null) return this.v;
    this.v = this.v == null ? x : this.v + this.a * (x - this.v);
    return this.v;
  }
}

/** Shrink an array to at most `max` points by averaging buckets. */
export function downsample(arr, max) {
  if (arr.length <= max) return arr.slice();
  const out = [];
  const size = arr.length / max;
  for (let i = 0; i < max; i++) {
    const a = Math.floor(i * size);
    const b = Math.max(a + 1, Math.floor((i + 1) * size));
    let s = 0;
    let c = 0;
    for (let j = a; j < b && j < arr.length; j++) {
      if (arr[j] != null) {
        s += arr[j];
        c++;
      }
    }
    out.push(c ? s / c : null);
  }
  return out;
}

/** Reject physically impossible power spikes. */
export function cleanPower(p) {
  if (p == null || !Number.isFinite(p)) return null;
  if (p < 0 || p > 2500) return null;
  return p;
}

/** Centered moving average with edge clamping. */
export function smoothMA(arr, radius) {
  const n = arr.length;
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    let c = 0;
    for (let j = i - radius; j <= i + radius; j++) {
      s += arr[Math.min(n - 1, Math.max(0, j))];
      c++;
    }
    out[i] = s / c;
  }
  return out;
}
