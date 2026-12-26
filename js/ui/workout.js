// A Training Plan workout in progress (#/workout). The WorkoutRunner sets each step's target and
// marks the laps; this screen shows where the ride is in the workout, the step's target with −/+
// 5 W (this step only), its time left and the next step, and beeps through the last 3 seconds of a
// step and on each new one.
import { ctx } from '../ctx.js';
import { $, setText, num, tile, confirmTap, toast, esc } from './dom.js';
import { last5Markup, paintLast5, outlineSvg } from './charts.js';
import { clock } from '../core/units.js';
import { zoneOf, rideName } from '../core/plan.js';
import { audio } from './device.js';

const BACK = '<svg width="10" height="16" viewBox="0 0 10 16" fill="none" stroke="#E8ECEF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2 L2 8 L8 14"/></svg>';

export function mount(root) {
  const session = ctx.session;
  if (!ctx.rideActive || session.runner?.kind !== 'workout') {
    ctx.nav('plan');
    return;
  }
  const run = session.runner;
  const w = run.workout;
  const steps = run.steps;
  const top = Math.max(...steps.map((s) => s.watts)) * 1.08;

  // "Work 2 of 3", "Tempo 1 of 2"; a lap without a number keeps its name.
  const title = (label) => {
    const m = /^(.*) \d+$/.exec(label);
    if (!m) return label;
    const n = new Set(steps.filter((s) => new RegExp(`^${m[1]} \\d+$`).test(s.label)).map((s) => s.label)).size;
    return `${label} of ${n}`;
  };

  root.innerHTML = `<section class="screen">
    <div class="hdr"><div style="display:flex;align-items:center;gap:6px;min-width:0"><button class="back" id="back" aria-label="Back">${BACK}</button><div style="min-width:0"><h1 class="ell">${esc(w.name)}</h1><div class="sub" id="sub"></div></div></div><div class="clock" id="clk">00:00</div></div>
    <div class="track">${outlineSvg(steps, top)}<div class="nowline" id="now"></div></div>
    <div class="panel hero-card">
      <div class="top"><div class="lbl" style="letter-spacing:.12em" id="sl"></div><div class="r" id="sz"></div></div>
      <div class="tgt"><button class="stepbtn" data-d="-5" aria-label="5 W easier">&#8722;</button><div class="bigval"><span id="tw"></span><small> W</small></div><button class="stepbtn" data-d="5" aria-label="5 W harder">+</button></div>
      <div class="steprow"><span class="num" id="rem"></span><div class="progress"><i id="spi"></i></div></div>
      <div class="note" id="nx"></div>
    </div>
    <div class="banner" id="ease"><span>Easing off. Spin up to bring the power back.</span></div>
    <div class="grid3">${tile('Power', 'pw', { big: 30, color: 'var(--red)' })}${tile('Cadence', 'cd', { big: 30, color: 'var(--cyan)' })}${tile('Lap avg', 'la', { big: 30 })}</div>
    <div class="chart flex" style="min-height:110px"><div class="lbl">LAST 5 MIN</div>${last5Markup({ style: 'top:30px;height:calc(100% - 38px)' })}</div>
    <div class="btns" id="bar"></div>
  </section>`;

  const T = (id, v) => setText($(root, id), v);

  /** Average power of the lap so far. */
  function lapAvg() {
    const p = session.rec.power;
    let sum = 0;
    let n = 0;
    for (let i = session.laps[session.laps.length - 1].start; i < p.length; i++) {
      if (p[i] != null) {
        sum += p[i];
        n++;
      }
    }
    return n ? sum / n : null;
  }

  let beeped = '';
  function paint(s) {
    T('#clk', clock(s.t));
    T('#sub', `${w.week ? `Week ${w.week} · ` : ''}${clock(run.total - run.elapsed)} to go`);
    $(root, '#now').style.left = `calc(8px + (100% - 18px) * ${run.elapsed / run.total})`;
    if (run.done) {
      T('#sl', 'WORKOUT COMPLETE');
      T('#sz', '');
      T('#tw', '\u2014');
      T('#rem', '00:00');
      T('#nx', '');
      $(root, '#spi').style.width = '100%';
    } else {
      const seg = run.seg;
      const tgt = run.target();
      const z = zoneOf(tgt, run.ftp);
      T('#sl', title(seg.label).toUpperCase());
      T('#sz', `Z${z.z} ${z.name}${run.adj ? ` · ${run.adj > 0 ? '+' : '\u2212'}${Math.abs(run.adj)} W` : ''}`);
      T('#tw', String(tgt));
      const rem = run.remaining();
      T('#rem', clock(rem));
      $(root, '#spi').style.width = `${(run.t / seg.s) * 100}%`;
      const nx = run.next;
      T('#nx', nx ? `Next: ${nx.label}, ${nx.watts} W for ${clock(nx.s)}` : '');
      // the last 3 seconds of a step count down
      const key = `${run.i}:${rem}`;
      if (nx && rem >= 1 && rem <= 3 && s.state === 'running' && key !== beeped) {
        beeped = key;
        audio.beep(740, 120);
      }
    }
    T('#pw', num(s.p3));
    T('#cd', num(s.cadence));
    T('#la', num(lapAvg()));
    $(root, '#ease').classList.toggle('show', !!s.easing);
    paintLast5(root, session);
  }

  function renderBar() {
    const bar = $(root, '#bar');
    bar.innerHTML = `<button class="btn" id="pause">${session.state === 'paused' ? 'Resume' : 'Pause'}</button>${run.done ? '' : '<button class="btn" id="skip">Skip step</button>'}<button class="btn primary" id="fin" style="flex:1.3">Finish ride</button>`;
    $(root, '#pause').onclick = () => {
      if (session.state === 'paused') session.resume();
      else session.pause();
      renderBar();
    };
    const skip = $(root, '#skip');
    if (skip) confirmTap(skip, 'Tap again', () => session.skipPhase());
    confirmTap($(root, '#fin'), 'Tap again to finish', finish);
  }

  async function finish() {
    const ride = await ctx.end(session);
    if (ride) ctx.nav('summary/' + ride.id);
    else {
      toast('Ride was too short to save');
      ctx.nav('plan');
    }
  }

  root.querySelectorAll('.tgt .stepbtn').forEach((b) => (b.onclick = () => session.adjustTarget(Number(b.dataset.d))));
  $(root, '#back').onclick = () => ctx.nav('home');

  const off = [
    session.on('second', paint),
    session.on('event', (e) => {
      if (e.startsWith('step:')) {
        audio.beep(1100, 450);
        toast(`${run.seg.label}: ${run.target()} W`);
      } else if (e === 'done') {
        audio.beep(660, 500);
        toast('Workout complete');
        renderBar();
      }
    }),
    session.on('plandone', () => toast(`Checked off: ${rideName(w)}`, 4000)),
    session.on('ease', (on) => $(root, '#ease').classList.toggle('show', on)),
    session.on('gap', (sec) => toast(`App was in the background for ${Math.round(sec)} s`)),
  ];

  renderBar();
  paint(session.snap());
  return () => off.forEach((f) => f());
}
