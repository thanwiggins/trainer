import { ctx } from '../ctx.js';
import { store, kvGet, kvDel } from '../core/store.js';
import { LOGO_SVG, $, setText, toast, esc } from './dom.js';
import { clock } from '../core/units.js';
import { openConnect, trainerLabel } from './connect.js';
import { RIDES, loadDone, nextRide, rideName } from '../core/plan.js';

const CHEV = '<svg width="10" height="16" viewBox="0 0 10 16" fill="none" stroke="#8E98A4" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 2 L8 8 L2 14"/></svg>';

const item = (id, title, sub) => `<button class="menu-btn" id="${id}"><span><span class="t">${title}</span><span class="s">${sub}</span></span>${CHEV}</button>`;

// Where a ride in progress resumes. The kinds match Cima's Training kinds (FTP Test is the three
// tests); `free` is a Free Ride started before the kinds, still resumable after an update.
const SESSION_ROUTE = {
  interval: 'free/interval',
  conditioning: 'free/conditioning',
  free: 'free',
  route: 'route/live',
  ramp: 'test/ramp',
  coggan: 'test/coggan',
  cts: 'test/cts',
};

export async function mount(root) {
  // The Training Plan item names the next ride to do.
  const next = nextRide(await loadDone().catch(() => ({})));
  root.innerHTML = `<section class="screen home">
    <button class="pill" id="pill"><span class="dot" id="dot"></span><span id="pilltext"></span></button>
    <div class="hero">${LOGO_SVG('#E8ECEF', '#db0000', '#0B0D10', 270, 180)}<h1 class="brand">Cima Trainer</h1></div>
    <div id="notice"></div>
    <div class="menu">
      ${item('m-plan', 'Training Plan', esc(next ? 'Next: ' + rideName(next) : `All ${RIDES.length} rides done`))}
      ${item('m-ftp', 'FTP Test', 'Ramp, Coggan or CTS Field')}
      ${item('m-int', 'Interval Training', 'Work and Rest laps, target power')}
      ${item('m-con', 'Conditioning', 'Slope, target power or resistance')}
      ${item('m-route', 'Simulated Route', 'Follow a GPX route')}
      ${item('m-hist', 'Ride History', 'Saved rides and TCX downloads')}
    </div>
    <button class="link" id="m-set">Settings</button>
  </section>`;

  const paintPill = () => {
    const l = trainerLabel();
    $(root, '#dot').className = 'dot ' + l.cls;
    setText($(root, '#pilltext'), l.text);
  };
  paintPill();
  const offT = ctx.on('trainer', paintPill);
  $(root, '#pill').onclick = () => openConnect();
  $(root, '#m-plan').onclick = () => ctx.nav('plan');
  $(root, '#m-route').onclick = () => ctx.nav('route');
  $(root, '#m-int').onclick = () => ctx.nav('free/interval');
  $(root, '#m-con').onclick = () => ctx.nav('free/conditioning');
  $(root, '#m-ftp').onclick = () => ctx.nav('ftp');
  $(root, '#m-hist').onclick = () => ctx.nav('history');
  $(root, '#m-set').onclick = () => ctx.nav('settings');

  // A ride in progress, or one recovered after the page was closed mid-ride.
  const notice = $(root, '#notice');
  let tick = null;
  const s = ctx.session;
  if (ctx.rideActive) {
    notice.innerHTML = `<div class="panel" style="display:flex;align-items:center;justify-content:space-between;gap:10px"><div><div class="lbl">Ride in progress</div><div class="num" id="rt" style="font-size:24px;margin-top:2px">${clock(s.t)}</div></div><button class="btn primary" id="resume" style="flex:none;width:120px;height:44px">Resume</button></div>`;
    $(root, '#resume').onclick = () => ctx.nav(s.runner?.kind === 'workout' ? 'workout' : SESSION_ROUTE[s.kind] || 'free/conditioning');
    tick = setInterval(() => setText($(root, '#rt'), clock(s.t)), 1000);
  } else {
    const draft = await kvGet('draft').catch(() => null);
    if (draft && draft.rec?.power?.length >= 60) {
      notice.innerHTML = `<div class="panel"><div class="lbl">Unsaved ride found</div><div style="font-size:14px;color:var(--soft);margin:6px 0 12px">${draft.name}, ${clock(draft.durationS)}. The page was closed before it was saved.</div><div class="btns"><button class="btn" id="dis" style="height:44px">Discard</button><button class="btn primary" id="sav" style="height:44px">Save it</button></div></div>`;
      $(root, '#dis').onclick = async () => {
        await kvDel('draft');
        notice.innerHTML = '';
      };
      $(root, '#sav').onclick = async () => {
        draft.name = draft.name + ' (recovered)';
        await store.put('rides', draft);
        await kvDel('draft');
        toast('Saved to Ride History');
        ctx.nav('summary/' + draft.id);
      };
    }
  }

  return () => {
    offT();
    clearInterval(tick);
  };
}
