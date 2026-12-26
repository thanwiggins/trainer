// Shared application context: settings, the active trainer and ride, storage helpers, sheet and navigation.
import { loadSettings, saveSettings, physicsFor } from './core/settings.js';
import { Session } from './core/session.js';
import { store, kvPut, kvDel } from './core/store.js';
import { markDone } from './core/plan.js';
import { wake, audio } from './ui/device.js';
import { toast } from './ui/dom.js';

export const ctx = {
  settings: null,
  trainer: null,
  session: null,
  bus: new EventTarget(),
  logs: [],

  async init() {
    this.settings = await loadSettings();
  },

  nav(path) {
    if (location.hash === '#/' + path) window.dispatchEvent(new HashChangeEvent('hashchange'));
    else location.hash = '#/' + path;
  },

  log(msg) {
    const t = new Date().toTimeString().slice(0, 8);
    this.logs.push(`${t}  ${msg}`);
    if (this.logs.length > 300) this.logs.shift();
  },

  emit(name, detail) {
    this.bus.dispatchEvent(new CustomEvent(name, { detail }));
  },
  on(name, fn) {
    const h = (e) => fn(e.detail);
    this.bus.addEventListener(name, h);
    return () => this.bus.removeEventListener(name, h);
  },

  async patchSettings(patch) {
    this.settings = { ...this.settings, ...patch };
    await saveSettings(this.settings);
    this.emit('settings', this.settings);
  },

  setTrainer(t) {
    if (this.trainer && this.trainer !== t) this.trainer.disconnect?.();
    this.trainer = t;
    t.on('log', (m) => this.log(m));
    t.on('status', (s) => {
      this.log('Trainer status: ' + s);
      this.emit('trainer', s);
    });
    this.emit('trainer', t.status);
  },

  get connected() {
    return !!this.trainer && this.trainer.status === 'connected';
  },

  get rideActive() {
    return !!this.session && this.session.state !== 'done';
  },

  /** Start a ride/test. Takes a tap's worth of user gesture for audio and wake lock. */
  begin(opts) {
    audio.unlock();
    wake.acquire().then(() => {
      if (wake.state !== 'on') toast('This browser cannot keep the screen awake. Set Auto-Lock to Never in iPhone Settings > Display for long rides.', 8000);
    });
    const session = new Session({
      trainer: this.trainer,
      phys: physicsFor(this.settings),
      onDraft: (ride) => kvPut('draft', ride).catch(() => {}),
      ...opts,
    });
    this.session = session;
    // A Training Plan ride checks off when it reaches its cool-down; a test only when it gave a result.
    if (session.planId) {
      let marked = false;
      session.on('event', (e) => {
        if (e !== 'phase:cooldown' || marked) return;
        const r = session.runner?.result?.();
        if (r && !r.ok) return;
        marked = true;
        markDone(session.planId)
          .then(() => session.emit('plandone'))
          .catch(() => toast('Could not check this ride off the plan'));
      });
    }
    session.start();
    this.emit('session', session);
    return session;
  },

  /** Stop recording, save to history (if long enough) and return the saved ride (or null). */
  async end(session = this.session) {
    if (!session) return null;
    const wasDone = session.state === 'done';
    session.finish();
    wake.release();
    this.trainer?.stopControl?.();
    let ride = null;
    if (!wasDone) {
      if (session.stats.n >= 30) {
        ride = session.toRide();
        await store.put('rides', ride);
      }
      await kvDel('draft').catch(() => {});
    }
    if (this.session === session) this.session = null;
    this.emit('session', null);
    return ride;
  },

  // ---- bottom sheet ----
  openSheet(html, bind) {
    const sheet = document.getElementById('sheet');
    sheet.innerHTML = html;
    sheet.classList.add('show');
    document.getElementById('backdrop').classList.add('show');
    bind?.(sheet);
  },
  closeSheet() {
    document.getElementById('sheet').classList.remove('show');
    document.getElementById('backdrop').classList.remove('show');
  },
};

document.getElementById('backdrop').addEventListener('click', () => ctx.closeSheet());
