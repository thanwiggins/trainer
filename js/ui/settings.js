import { ctx } from '../ctx.js';
import { store, kvDel } from '../core/store.js';
import { POSITIONS, currentBike } from '../core/settings.js';
import { $, esc, confirmTap, toast } from './dom.js';

const BACK = '<svg width="10" height="16" viewBox="0 0 10 16" fill="none" stroke="#E8ECEF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2 L2 8 L8 14"/></svg>';

export function mount(root) {
  const s = ctx.settings;
  const bike = currentBike(s);
  const num = (id, label, val, attrs = '', hint = '') =>
    `<div class="field"><label for="${id}">${label}${hint ? `<small>${hint}</small>` : ''}</label><input id="${id}" type="number" inputmode="decimal" value="${val ?? ''}" ${attrs}></div>`;

  root.innerHTML = `<section class="screen scroll">
    <div class="hdr"><div style="display:flex;align-items:center;gap:6px"><button class="back" id="back" aria-label="Back">${BACK}</button><h1>Settings</h1></div></div>
    <div class="sect">Rider and bike</div>
    <div class="panel" style="padding:6px 16px">
      ${num('riderLb', 'Rider weight (lb)', s.riderLb, 'min="60" max="400" step="1"', 'Used for the speed shown, not for trainer resistance')}
      ${num('kitLb', 'Kit and bottles (lb)', s.kitLb, 'min="0" max="30" step="0.5"')}
      <div class="field"><label for="bike">Bike</label><select id="bike">${s.bikes.map((b) => `<option value="${b.id}" ${b.id === s.bikeId ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></div>
      ${num('bikeLb', 'Bike weight (lb)', bike.lb, 'min="10" max="80" step="0.5"')}
      <div class="field"><label for="pos">Riding position<small>Sets aerodynamic drag</small></label><select id="pos">${Object.entries(POSITIONS).map(([k, v]) => `<option value="${k}" ${k === s.position ? 'selected' : ''}>${v.label}</option>`).join('')}</select></div>
      ${num('crr', 'Rolling resistance', s.crr, 'min="0.002" max="0.015" step="0.0005"', 'Sent to the trainer in slope mode')}
    </div>
    <div class="sect">Training</div>
    <div class="panel" style="padding:6px 16px">
      ${num('ftp', 'FTP (W)', s.ftp, 'min="50" max="600" step="1"', 'Leave empty until you have tested')}
      ${num('warmupW', 'Warm-up power (W)', s.warmupW, 'min="40" max="400" step="5" placeholder="auto"', 'Empty = automatic (55% of FTP, or 100 W)')}
      ${num('coolW', 'Cool-down power (W)', s.coolW, 'min="30" max="300" step="5" placeholder="auto"', 'Empty = automatic (40% of FTP, or 80 W)')}
      ${num('rampStart', 'Ramp start (W)', s.rampStart, 'min="40" max="300" step="5"')}
      ${num('rampStep', 'Ramp step (W per min)', s.rampStep, 'min="5" max="40" step="5"')}
    </div>
    <div class="sect">Feel</div>
    <div class="panel" style="padding:6px 16px">
      ${num('momentum', 'Momentum', s.momentum, 'min="0.2" max="1" step="0.1"', '1 = real road, lower = speed reacts faster. Display only')}
      ${num('lowCad', 'Low cadence limit (rpm)', s.lowCad, 'min="20" max="70" step="5"', 'Target power eases off if cadence stays below this')}
    </div>
    <div class="sect">Diagnostics</div>
    <button class="btn" id="log" style="flex:none">Trainer log</button>
    <button class="btn" id="wipe" style="flex:none">Delete all saved data</button>
    <div class="drop" style="padding:6px 0 4px">Everything is stored on this phone only.</div>
  </section>`;

  const val = (id) => {
    const v = $(root, '#' + id).value;
    return v === '' ? null : Number(v);
  };
  const save = (patch) => ctx.patchSettings(patch);
  const bind = (id, key, fn = (v) => v) => ($(root, '#' + id).onchange = () => save({ [key]: fn(val(id)) }));

  bind('riderLb', 'riderLb', (v) => v || 135);
  bind('kitLb', 'kitLb', (v) => v ?? 0);
  bind('crr', 'crr', (v) => v || 0.004);
  bind('ftp', 'ftp');
  bind('warmupW', 'warmupW');
  bind('coolW', 'coolW');
  bind('rampStart', 'rampStart', (v) => v || 100);
  bind('rampStep', 'rampStep', (v) => v || 20);
  bind('momentum', 'momentum', (v) => Math.min(1, Math.max(0.2, v || 0.5)));
  bind('lowCad', 'lowCad', (v) => Math.min(70, Math.max(20, v || 40)));
  $(root, '#pos').onchange = (e) => save({ position: e.target.value });
  $(root, '#bike').onchange = async (e) => {
    await save({ bikeId: e.target.value });
    $(root, '#bikeLb').value = currentBike(ctx.settings).lb;
  };
  $(root, '#bikeLb').onchange = () => {
    const lb = val('bikeLb');
    if (!lb) return;
    save({ bikes: ctx.settings.bikes.map((b) => (b.id === ctx.settings.bikeId ? { ...b, lb } : b)) });
  };

  $(root, '#log').onclick = () =>
    ctx.openSheet(
      `<h2>Trainer log</h2><div class="logbox">${esc(ctx.logs.join('\n') || 'Nothing logged yet.')}</div><button class="btn" id="x">Close</button>`,
      (sh) => (sh.querySelector('#x').onclick = () => ctx.closeSheet()),
    );
  confirmTap($(root, '#wipe'), 'Tap again to delete everything', async () => {
    await Promise.all([store.clear('rides'), store.clear('routes'), kvDel('draft')]);
    toast('Saved rides and routes deleted');
  });
  $(root, '#back').onclick = () => ctx.nav('home');
}
