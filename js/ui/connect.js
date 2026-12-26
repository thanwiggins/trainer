// Trainer connection sheet: real Bluetooth trainer or the built-in simulator.
import { ctx } from '../ctx.js';
import { Trainer } from '../ble/trainer.js';
import { SimTrainer } from '../ble/simulator.js';
import { esc, toast } from './dom.js';

const STATUS_TEXT = {
  disconnected: 'Not connected',
  connecting: 'Connecting\u2026',
  connected: 'Connected',
  reconnecting: 'Connection lost, reconnecting\u2026',
};

export function trainerLabel() {
  const t = ctx.trainer;
  if (!t) return { text: 'Tap to connect trainer', cls: '' };
  if (t.status === 'connected') return { text: `${t.deviceName} connected`, cls: 'on' };
  if (t.status === 'connecting') return { text: 'Connecting\u2026', cls: 'warn' };
  if (t.status === 'reconnecting') return { text: 'Reconnecting\u2026', cls: 'warn' };
  return { text: 'Tap to connect trainer', cls: '' };
}

export function openConnect(message = '') {
  const t = ctx.trainer;
  const supported = Trainer.supported();
  const st = t ? STATUS_TEXT[t.status] : STATUS_TEXT.disconnected;
  const connected = ctx.connected;
  const sim = connected && t.kind === 'sim';
  const warp = sim ? t.warp : 1;
  const riderMax = sim ? t.riderMax : 270;

  ctx.openSheet(
    `<h2>Trainer</h2>
     ${message ? `<p>${esc(message)}</p>` : ''}
     <p>${esc(st)}${connected ? ': ' + esc(t.deviceName) : ''}</p>
     ${
       supported
         ? ''
         : '<p style="color:var(--amber)">Bluetooth is not available in this browser. Open this page in Bluefy to connect a real trainer. The simulator below works anywhere.</p>'
     }
     ${
       connected
         ? '<button class="btn" id="disc">Disconnect</button>'
         : `<button class="btn primary" id="conn" ${supported ? '' : 'disabled'}>Connect trainer</button>`
     }
     <div class="lbl" style="margin-top:6px">Simulator (for testing)</div>
     <p>A fake rider that produces power and cadence, so every screen can be tried without pedalling. Speed multiplies the clock: a 60 minute test takes 1 minute at 60x.</p>
     <div class="seg" id="warp">
       ${[1, 10, 60].map((w) => `<button data-w="${w}" class="${w === warp ? 'on' : ''}">${w}x</button>`).join('')}
     </div>
     <div class="field"><label>Rider's limit<small>Ramp tests end when the target passes this</small></label><input id="rmax" type="number" inputmode="numeric" value="${riderMax}" min="100" max="600"></div>
     <button class="btn" id="simgo">${sim ? 'Restart simulator' : 'Use simulator'}</button>
     <button class="btn" id="close">Close</button>`,
    (sheet) => {
      let w = warp;
      sheet.querySelectorAll('#warp button').forEach((b) =>
        b.addEventListener('click', () => {
          w = Number(b.dataset.w);
          sheet.querySelectorAll('#warp button').forEach((x) => x.classList.toggle('on', x === b));
        }),
      );
      sheet.querySelector('#close').onclick = () => ctx.closeSheet();
      const conn = sheet.querySelector('#conn');
      if (conn)
        conn.onclick = async () => {
          try {
            const tr = new Trainer();
            ctx.setTrainer(tr);
            ctx.closeSheet();
            await tr.connect();
            toast(`${tr.deviceName} connected`);
          } catch (e) {
            if (e?.name === 'NotFoundError') toast('No trainer chosen');
            else toast(e?.message || 'Could not connect');
            ctx.log('Connect failed: ' + (e?.message || e));
          }
        };
      const disc = sheet.querySelector('#disc');
      if (disc)
        disc.onclick = () => {
          ctx.trainer.disconnect();
          ctx.closeSheet();
        };
      sheet.querySelector('#simgo').onclick = () => {
        const max = Math.max(100, Math.min(600, Number(sheet.querySelector('#rmax').value) || 270));
        const s = new SimTrainer({ warp: w, riderMax: max });
        ctx.setTrainer(s);
        ctx.closeSheet();
        toast(`Simulator on, ${w}x`);
      };
    },
  );
}

/** Returns true if a trainer is ready; otherwise opens the sheet and returns false. */
export function ensureTrainer() {
  if (ctx.connected) return true;
  openConnect(ctx.trainer?.status === 'reconnecting' ? 'Reconnecting to the trainer, try again in a moment.' : 'Connect a trainer to start.');
  return false;
}
