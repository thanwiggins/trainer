// FTP test run screen: warm-up, test and cool-down for Ramp, Coggan and CTS Field tests.
import { ctx } from '../ctx.js';
import { $, setText, num, tile, confirmTap, toast, seriesPath, niceMax, maxOf } from './dom.js';
import { TESTS, CTS_EFFORT_S, CTS_RECOVERY_S, COGGAN_S } from '../core/ftp.js';
import { clock } from '../core/units.js';
import { openExport } from './export.js';
import { audio } from './device.js';

const GRID = '<path d="M0 25 H100 M0 50 H100 M0 75 H100" stroke="#1B2128" stroke-width="1" vector-effect="non-scaling-stroke" fill="none"/>';

export function mount(root, kind) {
  const session = ctx.session;
  if (!ctx.rideActive || !session.runner || session.kind !== kind) {
    ctx.nav('ftp');
    return;
  }
  const runner = session.runner;
  const name = TESTS[kind].name;
  const CTS_X = 2 * CTS_EFFORT_S + CTS_RECOVERY_S;
  let layout = '';
  let off = [];

  root.innerHTML = `<section class="screen">
    <div class="hdr"><h1>${name}</h1><div class="clock" id="clk">00:00</div></div>
    <div class="phases" id="phases"></div>
    <div class="banner" id="ease"><span>Easing off. Spin up to bring the power back.</span></div>
    <div class="banner" id="banner"><span id="bmsg"></span><button id="keep">Keep going</button></div>
    <div id="body" style="display:flex;flex-direction:column;gap:12px;flex:1;min-height:0"></div>
    <div class="btns" id="bar"></div>
  </section>`;

  const phaseOrder = ['warmup', 'test', 'cooldown'];
  const phaseNames = { warmup: 'Warm-up', test: 'Test', cooldown: 'Cool-down' };

  function renderPhases() {
    const cur = phaseOrder.indexOf(runner.phase);
    $(root, '#phases').innerHTML = phaseOrder
      .map((p, i) => `<div class="${i < cur ? 'done' : i === cur ? 'now' : ''}"><div class="bar"></div><div class="nm">${phaseNames[p]}</div></div>`)
      .join('');
  }

  const key = () => `${runner.phase}:${runner.seg.label}:${runner.done ? 'd' : ''}`;

  function renderBody() {
    const ph = runner.phase;
    const seg = runner.seg;
    let hero;
    let tiles;
    let chartLabel = 'POWER';
    let extra = '';
    const heroCard = (label) =>
      `<div class="panel hero-card"><div class="top"><div class="lbl" style="letter-spacing:.12em" id="hl">${label}</div><div class="r" id="hr"></div></div><div class="big"><span class="n" id="hn">\u2014</span><span class="w" id="hu">W</span></div><div class="progress" id="hp"><i id="hpi"></i></div><div class="note" id="hnote" style="display:none"></div></div>`;

    if (ph === 'warmup') {
      hero = heroCard('WARM-UP REMAINING');
      tiles = `<div class="grid2">${tile('Your power', 'pw', { big: 34, color: 'var(--red)', unit: 'W' })}${tile('Cadence', 'cd', { big: 34, color: 'var(--cyan)', unit: 'rpm' })}</div>`;
    } else if (ph === 'cooldown') {
      hero = heroCard('YOUR FTP');
      tiles = `<div class="grid2">${tile('Cool-down left', 'cl', { big: 28 })}${tile('Target', 'tg', { big: 28, unit: 'W' })}</div>`;
    } else if (kind === 'ramp') {
      hero = heroCard('STEP 1 TARGET');
      tiles = `<div class="grid2">${tile('Your power', 'pw', { big: 34, unit: 'W' })}${tile('Cadence', 'cd', { big: 34, color: 'var(--cyan)', unit: 'rpm' })}</div>`;
      chartLabel = 'RAMP';
      extra = `<div class="grid2">${tile('Best 1 min', 'b1', { big: 22, unit: 'W' })}${tile('FTP if you stop now', 'fs', { big: 22, color: 'var(--red)', unit: 'W' })}</div>`;
    } else if (kind === 'coggan') {
      hero = heroCard('AVERAGE POWER');
      tiles = `<div class="grid3">${tile('Now', 'pw', { big: 28, unit: 'W' })}${tile('30 s avg', 'a30', { big: 28, unit: 'W' })}${tile('Cadence', 'cd', { big: 28, color: 'var(--cyan)', unit: 'rpm' })}</div>`;
      chartLabel = 'TEST POWER';
    } else if (seg.label === 'Recovery') {
      hero = heroCard('RECOVERY');
      tiles = `<div class="grid3">${tile('Now', 'pw', { big: 28, unit: 'W' })}${tile('Target', 'tg', { big: 28, unit: 'W' })}${tile('Effort 1', 'e1', { big: 28, unit: 'W' })}</div>`;
    } else {
      hero = heroCard(seg.label.toUpperCase() + ' OF 2');
      tiles = `<div class="grid3">${tile('Now', 'pw', { big: 28, unit: 'W' })}${tile('This effort', 'ef', { big: 28, color: 'var(--red)', unit: 'W' })}${tile('Effort 1', 'e1', { big: 28, unit: 'W' })}</div>`;
    }
    const band = kind === 'cts' && ph === 'test' ? `<rect x="${(CTS_EFFORT_S / CTS_X) * 100}" y="0" width="${(CTS_RECOVERY_S / CTS_X) * 100}" height="100" fill="#2A323B" fill-opacity="0.35"/>` : '';
    $(root, '#body').innerHTML = `${hero}${tiles}
      <div class="chart flex"><div class="lbl">${chartLabel}</div>
        <svg class="plot" viewBox="0 0 100 100" preserveAspectRatio="none" style="top:34px;height:calc(100% - 46px)" aria-hidden="true">${GRID}${band}
          <path id="tg-l" fill="none" stroke="#4A5560" stroke-width="2" stroke-dasharray="3 4" vector-effect="non-scaling-stroke"/>
          <path id="pa" fill="#db0000" fill-opacity="0.22"/>
          <path id="pl" fill="none" stroke="#db0000" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>
        <div class="nowline" id="now"></div></div>${extra}`;
    renderPhases();
    renderBar();
  }

  function renderBar() {
    const bar = $(root, '#bar');
    const ph = runner.phase;
    const pauseLbl = session.state === 'paused' ? 'Resume' : 'Pause';
    if (ph === 'warmup') {
      bar.innerHTML = `<button class="btn" id="pause">${pauseLbl}</button><button class="btn primary wide" id="skip">Skip warm-up</button>`;
      $(root, '#skip').onclick = () => session.skipPhase();
    } else if (ph === 'test') {
      bar.innerHTML = `<button class="btn" id="pause">${pauseLbl}</button><button class="btn primary wide" id="skip">Skip to cool-down</button>`;
      if (kind === 'ramp') $(root, '#skip').onclick = () => session.skipPhase();
      else confirmTap($(root, '#skip'), 'Tap again to skip', () => session.skipPhase());
    } else {
      bar.innerHTML = `<button class="btn" id="tcx">Download TCX</button><button class="btn primary wide" id="save">${runner.result()?.ok ? 'Save result' : 'Finish'}</button>`;
      $(root, '#tcx').onclick = () => openExport(session.toRide());
      $(root, '#save').onclick = save;
    }
    const pb = $(root, '#pause');
    if (pb)
      pb.onclick = () => {
        if (session.state === 'paused') session.resume();
        else session.pause();
        renderBar();
      };
  }

  async function save() {
    const res = runner.result();
    if (res?.ok) {
      await ctx.patchSettings({ ftp: res.ftp });
      toast(`FTP set to ${res.ftp} W`);
    }
    const ride = await ctx.end(session);
    ctx.nav(ride ? 'summary/' + ride.id : 'home');
  }

  const T = (id, v) => setText($(root, id), v);

  function paint(s) {
    if (key() !== layout) {
      layout = key();
      renderBody();
    }
    T('#clk', clock(s.t));
    const ph = runner.phase;
    const seg = runner.seg;
    const live = runner.live();
    const rem = runner.remaining();
    const p3 = s.p3;
    T('#pw', num(p3));
    T('#cd', num(s.cadence));

    // hero
    let progress = 0;
    if (ph === 'warmup') {
      T('#hn', clock(rem));
      T('#hu', '');
      T('#hr', `target ${seg.erg} W`);
      progress = runner.t / seg.dur;
    } else if (ph === 'cooldown') {
      const res = runner.result();
      T('#hl', res?.ok ? 'YOUR FTP' : 'RESULT');
      T('#cl', runner.done ? '00:00' : clock(rem));
      T('#tg', String(seg.erg));
      const hp = $(root, '#hp');
      if (hp) hp.style.display = 'none';
      if (res?.ok) {
        T('#hn', String(res.ftp));
        T('#hr', res.delta == null ? 'First result' : `${res.delta >= 0 ? '+' : '\u2212'}${Math.abs(res.delta)} W from ${ctx.settings.ftp} W`);
        const n = $(root, '#hnote');
        n.style.display = 'block';
        n.textContent = res.text;
        const wn = res.warn;
        if (wn) {
          n.textContent += '. ' + wn;
          n.classList.add('warn');
        }
      } else {
        T('#hn', '\u2014');
        T('#hu', '');
        T('#hr', 'No result');
        const n = $(root, '#hnote');
        n.style.display = 'block';
        n.textContent = res?.reason || 'Test ended early.';
      }
    } else if (kind === 'ramp') {
      const step = Math.floor(runner.t / 60);
      const target = runner.rampTarget();
      T('#hl', `STEP ${step + 1} TARGET`);
      T('#hn', String(target));
      T('#hr', `next +${runner.o.rampStep} W in ${clock(60 - (runner.t % 60))}`);
      progress = (runner.t % 60) / 60;
      T('#b1', num(live.bestMinute));
      T('#fs', num(live.ftpIfStop));
    } else if (kind === 'coggan') {
      T('#hn', num(live.avg));
      T('#hr', `${clock(rem)} left`);
      progress = runner.t / COGGAN_S;
      T('#a30', num(s.avg30));
    } else if (seg.label === 'Recovery') {
      T('#hn', clock(rem));
      T('#hr', `target ${seg.erg} W`);
      T('#hu', '');
      progress = runner.t / seg.dur;
      T('#tg', String(seg.erg));
      T('#e1', num(live.a1));
      const n = $(root, '#hnote');
      if (n) {
        n.style.display = 'block';
        n.textContent = 'Ride easy. Effort 2 starts when the timer ends.';
      }
    } else {
      T('#hn', clock(rem));
      T('#hu', '');
      T('#hr', `${clock(seg.dur)} effort`);
      progress = runner.t / seg.dur;
      const eff = runner.eff[seg.effort];
      T('#ef', eff.length ? num(eff.reduce((a, v) => a + (v || 0), 0) / eff.length) : '\u2014');
      T('#e1', seg.effort === 2 ? num(live.a1) : '\u2014');
    }
    const pi = $(root, '#hpi');
    if (pi) pi.style.width = `${Math.min(100, progress * 100)}%`;

    // chart
    const series = session.phaseSeries;
    let xMax;
    if (ph === 'test' && kind === 'cts') xMax = CTS_X;
    else if (ph === 'test' && kind === 'coggan') xMax = COGGAN_S;
    else if (ph === 'test') xMax = Math.max(1200, Math.ceil(series.length * 1.15));
    else xMax = Number.isFinite(seg.dur) ? seg.dur : 1200;
    const tgtVals = session.phaseTarget;
    const yMax = niceMax(Math.max(maxOf(series), maxOf(tgtVals), seg.erg || 0));
    const { line, area } = seriesPath(series, xMax, yMax);
    $(root, '#pa').setAttribute('d', area);
    $(root, '#pl').setAttribute('d', line);
    let tl = '';
    if (seg.erg != null && ph !== 'test') tl = `M0 ${100 - Math.min(1, seg.erg / yMax) * 100} H100`;
    else if (seg.erg != null) tl = `M0 ${100 - Math.min(1, seg.erg / yMax) * 100} H100`;
    else if (seg.ramp) tl = seriesPath(tgtVals, xMax, yMax).line;
    $(root, '#tg-l').setAttribute('d', tl);
    $(root, '#now').style.left = `${Math.min(100, (series.length / Math.max(1, xMax - 1)) * 100)}%`;
  }

  // events
  const banner = $(root, '#banner');
  off.push(
    session.on('event', (e) => {
      if (e.startsWith('failing:')) {
        const n = Number(e.slice(8));
        banner.classList.add('show');
        setText($(root, '#bmsg'), n > 0 ? `Test ending in ${n}` : 'Test ended');
        audio.beep(520, 120);
      } else if (e === 'failcancel') {
        banner.classList.remove('show');
        toast('Carrying on');
      } else if (e === 'phase:test') {
        audio.go();
        toast(`${name} started`);
      } else if (e === 'phase:cooldown') {
        banner.classList.remove('show');
        audio.beep(660, 500);
        const r = runner.result();
        toast(r?.ok ? `FTP result: ${r.ftp} W` : 'No FTP result from this test', 4500);
      } else if (e === 'seg:Effort 2') audio.go();
      else if (e === 'seg:Recovery') audio.beep(660, 400);
      else if (e === 'done') toast('Cool-down complete');
    }),
  );
  off.push(session.on('ease', (on) => $(root, '#ease').classList.toggle('show', on)));
  off.push(session.on('second', paint));
  off.push(session.on('gap', (sec) => toast(`App was in the background for ${Math.round(sec)} s`)));
  $(root, '#keep').onclick = () => runner.keepGoing() && banner.classList.remove('show');

  paint(session.snap());
  return () => off.forEach((f) => f());
}
