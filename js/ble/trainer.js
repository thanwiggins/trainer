// Real Bluetooth trainer (FTMS over Web Bluetooth). Works in Bluefy and other Web Bluetooth browsers.
import { UUID, Cmd, OP, parseIndoorBikeData, parseResponse } from './ftms-protocol.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Trainer {
  constructor() {
    this.kind = 'ble';
    this.status = 'disconnected'; // disconnected | connecting | connected | reconnecting
    this.deviceName = '';
    this.warp = 1;
    this.listeners = {};
    this.last = null; // { power, cadence, speedKph, ts }
    this.device = null;
    this.userDisconnect = false;
    this.queue = Promise.resolve();
    this.lastControl = null; // re-applied after a reconnect
    this.powerRange = null;
    this.resRange = null;
    this.controlGranted = false;
    this._lastRetry = 0;
  }

  on(ev, fn) {
    (this.listeners[ev] ||= []).push(fn);
    return () => (this.listeners[ev] = this.listeners[ev].filter((f) => f !== fn));
  }
  emit(ev, data) {
    (this.listeners[ev] || []).forEach((f) => {
      try {
        f(data);
      } catch (e) {
        console.error(e);
      }
    });
  }
  log(msg) {
    this.emit('log', msg);
  }
  setStatus(s) {
    this.status = s;
    this.emit('status', s);
  }

  static supported() {
    return typeof navigator !== 'undefined' && !!navigator.bluetooth;
  }

  /** Must be called from a tap (browsers require a user gesture to open the device picker). */
  async connect() {
    if (!Trainer.supported()) throw new Error('Web Bluetooth is not available in this browser. Open this page in Bluefy.');
    this.userDisconnect = false;
    this.setStatus('connecting');
    try {
      this.device = await navigator.bluetooth.requestDevice({
        filters: [{ services: [UUID.service] }],
      });
      this.deviceName = this.device.name || 'Trainer';
      this.device.addEventListener('gattserverdisconnected', () => this._onDisconnected());
      await this._open();
    } catch (e) {
      this.setStatus('disconnected');
      throw e;
    }
  }

  async _open() {
    this.log('Connecting to GATT');
    const server = await this.device.gatt.connect();
    const svc = await server.getPrimaryService(UUID.service);
    this.ibd = await svc.getCharacteristic(UUID.indoorBikeData);
    this.ibd.addEventListener('characteristicvaluechanged', (e) => this._onData(e.target.value));
    await this.ibd.startNotifications();
    this.cp = await svc.getCharacteristic(UUID.controlPoint).catch(() => null);
    if (this.cp) {
      this.cp.addEventListener('characteristicvaluechanged', (e) => this._onResponse(e.target.value));
      await this.cp.startNotifications().catch((e) => this.log('Control point notifications failed: ' + e.message));
    }
    await this._readRanges(svc);
    this.controlGranted = false;
    this.setStatus('connected');
    this.log('Connected: ' + this.deviceName);
    if (this.cp) {
      await this._write(Cmd.requestControl(), 'request control');
      await this._write(Cmd.start(), 'start');
      if (this.lastControl) await this._reapply();
    }
  }

  async _readRanges(svc) {
    try {
      const c = await svc.getCharacteristic(UUID.powerRange);
      const v = await c.readValue();
      this.powerRange = { min: v.getInt16(0, true), max: v.getInt16(2, true), inc: v.getUint16(4, true) };
      this.log(`Power range ${this.powerRange.min}-${this.powerRange.max} W`);
    } catch {
      this.powerRange = null;
    }
    try {
      const c = await svc.getCharacteristic(UUID.resistanceRange);
      const v = await c.readValue();
      this.resRange = { min: v.getInt16(0, true) * 0.1, max: v.getInt16(2, true) * 0.1, inc: v.getUint16(4, true) * 0.1 };
      this.log(`Resistance range ${this.resRange.min}-${this.resRange.max}`);
    } catch {
      this.resRange = null;
    }
  }

  _onData(dv) {
    let d;
    try {
      d = parseIndoorBikeData(dv);
    } catch (e) {
      this.log('Bad data packet: ' + e.message);
      return;
    }
    if (d.power == null && d.cadence == null) return;
    this.last = { power: d.power, cadence: d.cadence, speedKph: d.speedKph, ts: Date.now() };
    this.emit('data', this.last);
  }

  _onResponse(dv) {
    const r = parseResponse(dv);
    if (!r) return;
    if (r.op === OP.requestControl && r.ok) this.controlGranted = true;
    this.log(`Trainer replied to 0x${r.op.toString(16)}: ${r.text}`);
    if (!r.ok) {
      this.emit('commandfail', r);
      // Control can be dropped by the trainer: ask for it again and retry the last command,
      // at most once every 5 s so a trainer that keeps refusing cannot cause a write storm.
      const now = Date.now();
      if (r.result === 5 && r.op !== OP.requestControl && this.lastControl && now - (this._lastRetry || 0) > 5000) {
        this._lastRetry = now;
        this._write(Cmd.requestControl(), 'request control').then(() => this._reapply());
      }
    }
  }

  _onDisconnected() {
    this.log('Bluetooth disconnected');
    this.last = null;
    if (this.userDisconnect) {
      this.setStatus('disconnected');
      return;
    }
    this._reconnect();
  }

  async _reconnect() {
    if (this.status === 'reconnecting') return;
    this.setStatus('reconnecting');
    for (let i = 0; i < 12 && !this.userDisconnect; i++) {
      await sleep(Math.min(8000, 1200 * (i + 1)));
      try {
        await this._open();
        this.log('Reconnected');
        return;
      } catch (e) {
        this.log('Reconnect attempt failed: ' + (e.message || e));
      }
    }
    if (!this.userDisconnect) this.setStatus('disconnected');
  }

  disconnect() {
    this.userDisconnect = true;
    try {
      this.device?.gatt?.disconnect();
    } catch {}
    this.setStatus('disconnected');
  }

  latest() {
    return this.last;
  }

  // Control point writes must be serialised: only one GATT operation may be in flight.
  _write(bytes, label) {
    if (!this.cp) return Promise.resolve();
    this.queue = this.queue
      .then(async () => {
        if (this.status !== 'connected') return;
        try {
          if (this.cp.writeValueWithResponse) await this.cp.writeValueWithResponse(bytes);
          else await this.cp.writeValue(bytes);
        } catch (e) {
          this.log(`Write failed (${label}): ${e.message || e}`);
        }
      })
      .catch(() => {});
    return this.queue;
  }

  async _reapply() {
    const c = this.lastControl;
    if (!c) return;
    if (c.mode === 'erg') await this._write(Cmd.targetPower(c.watts), 'target power');
    else if (c.mode === 'sim') await this._write(Cmd.simulation(c), 'simulation');
    else if (c.mode === 'res') await this._sendResistance(c.pct);
  }

  setErg(watts) {
    let w = Math.round(watts);
    if (this.powerRange) w = Math.max(this.powerRange.min, Math.min(this.powerRange.max, w));
    this.lastControl = { mode: 'erg', watts: w };
    return this._write(Cmd.targetPower(w), 'target power');
  }

  setSim({ grade = 0, crr = 0.004, cw = 0.2, wind = 0 }) {
    this.lastControl = { mode: 'sim', grade, crr, cw, wind };
    return this._write(Cmd.simulation({ grade, crr, cw, wind }), 'simulation');
  }

  setResistance(pct) {
    this.lastControl = { mode: 'res', pct };
    return this._sendResistance(pct);
  }

  _sendResistance(pct) {
    const r = this.resRange || { min: 0, max: 10 };
    const level = r.min + ((r.max - r.min) * pct) / 100;
    return this._write(Cmd.targetResistance(level / 0.1), 'target resistance');
  }

  async stopControl() {
    this.lastControl = null;
    await this._write(Cmd.stop(), 'stop');
  }
}
