// Interval Training and Conditioning (#/free/interval, #/free/conditioning): slope (simulation),
// target power (ERG) or resistance. They differ in name (which goes in the TCX, so Cima knows the
// kind), the control they open on, and laps: Interval Training marks Work and Rest laps (Work 1,
// Rest 1, …) where Conditioning has a plain Lap button. `free` is a Free Ride started before the
// kinds existed, kept so it can still be resumed.
import { ctx } from '../ctx.js';
import { $, $$, setText, num, tile, confirmTap, toast } from './dom.js';
import { last5Markup, paintLast5 } from './charts.js';
import { clock, mToMi, mpsToMph, clamp } from '../core/units.js';
import { ensureTrainer } from './connect.js';

const BACK = '<svg width="10" height="16" viewBox="0 0 10 16" fill="none" stroke="#E8ECEF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2 L2 8 L8 14"/></svg>';

const RIDES = {
  interval: { name: 'Interval Training', mode: 'erg' },
  conditioning: { name: 'Conditioning', mode: 'sim' },
  free: { name: 'Free Ride', mode: 'sim' },
};

export function mount(root, param) {
  const kind = RIDES[param] ? param : ctx.rideActive && ctx.session.kind === 'free' ? 'free' : 'conditioning';
  const R = RIDES[kind];
  const intervals = kind === 'interval';
  const ftp = ctx.settings.ftp;
  const ui = { mode: R.mode, slope: 0, watts: ftp ? Math.round((ftp * 0.6) / 5) * 5 : 150, res: 40 };
  // A Training Plan workout has an Interval Training or Conditioning kind too, but runs on its own screen.
  let session = ctx.rideActive && ctx.session.kind === kind && !ctx.session.runner ? ctx.session : null;
  if (session) {
    const c = session.control;
    ui.mode = c.mode;
    if (c.mode === 'sim') ui.slope = c.grade;
    if (c.mode === 'erg') ui.watts = c.watts;
    if (c.mode === 'res') ui.res = c.pct;
  }

  root.innerHTML = `<section class="screen">
    <div class="hdr"><div style="display:flex;align-items:center;gap:6px;min-width:0"><button class="back" id="back" aria-label="Back">${BACK}</button><div style="min-width:0"><h1 style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${R.name}</h1>${intervals ? '<div class="sub" id="lapnm">Warm-up</div>' : ''}</div></div><div class="clock" id="clk">00:00</div></div>
    <div class="seg" id="tabs"><button data-m="sim">Slope</button><button data-m="erg">Target power</button><button data-m="res">Resistance</button></div>
    <div class="panel" id="ctl" style="display:flex;flex-direction:column;gap:14px"></div>
    <div class="banner" id="ease"><span>Easing off. Spin up to bring the power back.</span></div>
    <div class="grid3">${tile('Power', 'pw', { big: 34, color: 'var(--red)' })}${tile('Cadence', 'cd', { big: 34, color: 'var(--cyan)' })}${tile('Speed', 'sp', { big: 34 })}</div>
    <div class="chart flex"><div class="lbl">LAST 5 MIN</div>${last5Markup({ style: 'top:30px;height:calc(100% - 38px)' })}</div>
    <div class="grid3">${tile('Avg power', 'av', { unit: 'W' })}${tile('Distance', 'di', { unit: 'mi', value: '0.0' })}${tile('Energy', 'kj', { unit: 'kJ', value: '0' })}</div>
    <div class="btns" id="bar"></div>
  </section>`;

  const control = () => (ui.mode === 'sim' ? { mode: 'sim', grade: ui.slope } : ui.mode === 'erg' ? { mode: 'erg', watts: ui.watts } : { mode: 'res', pct: ui.res });
  const push = () => {
    if (session) session.setControl(control());
  };

  const presets = () => {
    if (ui.mode === 'sim') return [0, 2, 4, 6, 8, 10];
    if (ui.mode === 'res') return [0, 20, 40, 60, 80, 100];
    return ftp ? [0.5, 0.6, 0.75, 0.9, 1.0, 1.1].map((f) => Math.round((ftp * f) / 5) * 5) : [100, 150, 200, 250, 300, 350];
  };

  function renderCtl() {
    const m = ui.mode;
    const label = m === 'sim' ? 'SLOPE' : m === 'erg' ? 'TARGET POWER' : 'RESISTANCE';
    const val = m === 'sim' ? `${ui.slope >= 0 ? '+' : '\u2212'}${Math.abs(ui.slope).toFixed(1)}<small>%</small>` : m === 'erg' ? `${ui.watts}<small> W</small>` : `${ui.res}<small>%</small>`;
    const cur = m === 'sim' ? ui.slope : m === 'erg' ? ui.watts : ui.res;
    $(root, '#ctl').innerHTML = `<div class="lbl" style="letter-spacing:.12em">${label}</div>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
        <button class="stepbtn" data-d="-1" aria-label="Decrease">&#8722;</button><div class="bigval" style="font-size:${m === 'erg' ? 60 : 68}px">${val}</div><button class="stepbtn" data-d="1" aria-label="Increase">+</button></div>
      <div class="presets">${presets().map((p) => `<button data-p="${p}" class="${Math.abs(p - cur) < 0.01 ? 'on' : ''}">${p}</button>`).join('')}</div>`;
    $$(root, '#ctl .stepbtn').forEach((b) => (b.onclick = () => step(Number(b.dataset.d))));
    $$(root, '#ctl .presets button').forEach((b) => (b.onclick = () => set(Number(b.dataset.p))));
    $$(root, '#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.m === ui.mode));
  }
  function set(v) {
    if (ui.mode === 'sim') ui.slope = clamp(Math.round(v * 2) / 2, -10, 20);
    else if (ui.mode === 'erg') ui.watts = clamp(Math.round(v / 5) * 5, 30, 800);
    else ui.res = clamp(Math.round(v / 5) * 5, 0, 100);
    renderCtl();
    push();
  }
  function step(d) {
    if (ui.mode === 'sim') set(ui.slope + d * 0.5);
    else set((ui.mode === 'erg' ? ui.watts : ui.res) + d * 5);
  }
  $$(root, '#tabs button').forEach(
    (b) =>
      (b.onclick = () => {
        ui.mode = b.dataset.m;
        renderCtl();
        push();
      }),
  );

  function renderBar() {
    const bar = $(root, '#bar');
    if (!session) {
      bar.innerHTML = '<button class="btn primary" id="start">Start ride</button>';
      $(root, '#start').onclick = () => {
        if (!ensureTrainer()) return;
        session = ctx.begin({ kind, name: R.name, control: control() });
        attach();
        renderBar();
      };
      return;
    }
    // Interval Training's lap button says which lap a tap starts: Work from the warm-up or a rest, Rest from a work interval.
    const lapLabel = intervals ? (session.inWork ? 'Rest' : 'Work') : 'Lap';
    bar.innerHTML = `<button class="btn" id="pause">${session.state === 'paused' ? 'Resume' : 'Pause'}</button><button class="btn${intervals && !session.inWork ? ' primary' : ''}" id="lap">${lapLabel}</button><button class="btn primary" id="fin" style="flex:1.3">Finish ride</button>`;
    $(root, '#pause').onclick = () => {
      if (session.state === 'paused') session.resume();
      else session.pause();
      renderBar();
    };
    $(root, '#lap').onclick = () => {
      if (!intervals) {
        session.lap();
        toast('Lap marked');
        return;
      }
      toast(session.toggleWork());
      renderBar();
      paintLap();
    };
    confirmTap($(root, '#fin'), 'Tap again to finish', finish);
  }

  async function finish() {
    const ride = await ctx.end(session);
    if (ride) ctx.nav('summary/' + ride.id);
    else {
      toast('Ride was too short to save');
      ctx.nav('home');
    }
  }

  let off = [];
  function attach() {
    paint(session.snap());
    off.push(session.on('second', paint));
    off.push(session.on('ease', (on) => $(root, '#ease').classList.toggle('show', on)));
    off.push(session.on('gap', (s) => toast(`App was in the background for ${Math.round(s)} s`)));
  }
  // Interval Training: the current lap and how long it has run, e.g. "Work 2 · 1:23".
  function paintLap() {
    if (!intervals || !session) return;
    const lap = session.laps[session.laps.length - 1];
    setText($(root, '#lapnm'), `${lap.name} · ${clock(session.rec.power.length - lap.start)}`);
  }
  function paint(s) {
    setText($(root, '#clk'), clock(s.t));
    paintLap();
    setText($(root, '#pw'), num(s.p3));
    setText($(root, '#cd'), num(s.cadence));
    setText($(root, '#sp'), num(mpsToMph(s.speed), 1));
    setText($(root, '#sp').closest('.tile').querySelector('.lbl'), s.mode === 'sim' ? 'Speed' : 'Flat speed');
    $(root, '#ease').classList.toggle('show', !!s.easing);
    setText($(root, '#av'), num(s.avgP));
    setText($(root, '#di'), num(mToMi(s.dist), 1));
    setText($(root, '#kj'), num(s.kj));
    paintLast5(root, session);
  }

  $(root, '#back').onclick = () => ctx.nav('home');
  renderCtl();
  renderBar();
  if (session) attach();
  return () => off.forEach((f) => f());
}
