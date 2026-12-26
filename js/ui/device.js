// Screen wake lock and audio cues.
let lock = null;
let want = false;
const listeners = new Set();

export const wake = {
  state: 'off', // 'on' | 'unsupported' | 'off'
  onChange(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  async acquire() {
    want = true;
    if (!('wakeLock' in navigator)) {
      wake.state = 'unsupported';
      listeners.forEach((f) => f(wake.state));
      return;
    }
    try {
      lock = await navigator.wakeLock.request('screen');
      wake.state = 'on';
      lock.addEventListener('release', () => {
        wake.state = 'off';
        listeners.forEach((f) => f(wake.state));
      });
    } catch {
      wake.state = 'unsupported';
    }
    listeners.forEach((f) => f(wake.state));
  },
  async release() {
    want = false;
    try {
      await lock?.release();
    } catch {}
    lock = null;
    wake.state = 'off';
    listeners.forEach((f) => f(wake.state));
  },
};

// The lock is dropped whenever the page is hidden; take it back when it returns.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && want && !lock) wake.acquire();
});

let actx = null;
export const audio = {
  /** Call from a tap so iOS allows sound later. */
  unlock() {
    try {
      actx ||= new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === 'suspended') actx.resume();
    } catch {}
  },
  beep(freq = 880, ms = 160, vol = 0.18) {
    if (!actx) return;
    try {
      const o = actx.createOscillator();
      const g = actx.createGain();
      o.frequency.value = freq;
      g.gain.value = vol;
      o.connect(g);
      g.connect(actx.destination);
      o.start();
      o.stop(actx.currentTime + ms / 1000);
    } catch {}
  },
  /** Three short beeps then a long one, for the start of an effort. */
  go() {
    [0, 300, 600].forEach((d) => setTimeout(() => audio.beep(740, 120), d));
    setTimeout(() => audio.beep(1100, 450), 900);
  },
};
