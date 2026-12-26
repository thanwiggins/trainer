// Simulated Route: import GPX, pick a route, ride it with grade sent to the trainer. The ride is
// named "Simulated Route · <route name>" so the TCX says its kind (and Cima reads it from there).
import { ctx } from '../ctx.js';
import { store } from '../core/store.js';
import { parseGpx, buildRoute, fitMap, profile } from '../core/route.js';
import { $, setText, num, tile, confirmTap, toast, esc, seriesPath, maxOf } from './dom.js';
import { last5Markup, paintLast5 } from './charts.js';
import { clock, mToMi, mToFt, mpsToMph } from '../core/units.js';
import { ensureTrainer } from './connect.js';
import { audio } from './device.js';

const BACK = '<svg width="10" height="16" viewBox="0 0 10 16" fill="none" stroke="#E8ECEF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2 L2 8 L8 14"/></svg>';

export async function mount(root, param) {
  if (param === 'live' && ctx.rideActive && ctx.session.kind === 'route') return rideView(root, ctx.session.route, ctx.session);
  if (param && param !== 'live') {
    const route = await store.get('routes', param);
    if (route) return rideView(root, route, null);
    toast('Route not found');
  }
  return selectView(root);
}

async function selectView(root) {
  const routes = (await store.all('routes')).sort((a, b) => b.addedMs - a.addedMs);
  root.innerHTML = `<section class="screen scroll">
    <div class="hdr"><div style="display:flex;align-items:center;gap:6px"><button class="back" id="back" aria-label="Back">${BACK}</button><h1>Simulated Route</h1></div></div>
    <div class="panel">
      <div style="font-size:15px;font-weight:600">Import a GPX route</div>
      <div style="font-size:13px;color:var(--muted);margin:6px 0 14px;line-height:1.45">On RideWithGPS, open a route, choose Export, then GPX Track. Pick the downloaded file here.</div>
      <label class="btn primary" style="display:flex;align-items:center;justify-content:center;width:100%">Choose GPX file<input id="file" type="file" hidden></label>
    </div>
    <div class="sect">Saved routes</div>
    <div class="list" id="list">${
      routes.length
        ? routes
            .map(
              (r) =>
                `<div style="display:flex;gap:8px"><button class="item" data-id="${r.id}" style="flex:1"><div><div class="t">${esc(r.name)}</div><div class="s">${mToMi(r.total).toFixed(1)} mi, ${Math.round(mToFt(r.gain))} ft climbing</div></div><div class="r">Ride</div></button><button class="btn" data-del="${r.id}" style="flex:none;width:52px;height:auto" aria-label="Delete route">&times;</button></div>`,
            )
            .join('')
        : '<div class="empty">No routes yet.</div>'
    }</div>
  </section>`;
  $(root, '#back').onclick = () => ctx.nav('home');
  $(root, '#file').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const route = buildRoute(parseGpx(await f.text()));
      route.id = 'rt' + Date.now().toString(36);
      route.addedMs = Date.now();
      if (route.name === 'Route') route.name = f.name.replace(/\.[^.]+$/, '');
      await store.put('routes', route);
      ctx.nav('route/' + route.id);
    } catch (err) {
      toast(err.message || 'Could not read that file', 5000);
    }
  };
  root.querySelectorAll('[data-id]').forEach((b) => (b.onclick = () => ctx.nav('route/' + b.dataset.id)));
  root.querySelectorAll('[data-del]').forEach(
    (b) =>
      (b.onclick = async () => {
        if (b.dataset.arm !== '1') {
          b.dataset.arm = '1';
          b.textContent = 'Sure?';
          b.style.width = '70px';
          setTimeout(() => {
            b.dataset.arm = '';
            b.innerHTML = '&times;';
            b.style.width = '52px';
          }, 3000);
          return;
        }
        await store.del('routes', b.dataset.del);
        ctx.nav('route');
      }),
  );
}

function rideView(root, route, existing) {
  let session = existing;
  const fit = fitMap(route);
  const prof = profile(route, 160);
  const pMin = Math.min(...prof);
  const pMax = Math.max(...prof);
  const span = Math.max(20, pMax - pMin);
  const yMin = pMin - span * 0.12;
  const yMax = pMax + span * 0.12;
  const fullPath = 'M' + fit.pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(' L');
  const start = fit.pts[0];
  const end = fit.pts[fit.pts.length - 1];
  const profBase = seriesPath(prof, prof.length, yMax, yMin);

  root.innerHTML = `<section class="screen">
    <div class="hdr"><div style="display:flex;align-items:center;gap:6px;min-width:0"><button class="back" id="back" aria-label="Back">${BACK}</button><div style="min-width:0"><h1 style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(route.name)}</h1><div class="sub" id="sub">0.0 of ${mToMi(route.total).toFixed(1)} mi</div></div></div><div class="clock" id="clk">00:00</div></div>
    <div class="power-hero"><div><div class="lbl" style="letter-spacing:.12em">POWER</div><div><span class="p" id="pw">\u2014</span><span class="pw">W</span></div></div>
      <div class="side"><div><span class="v cyan" id="cd">\u2014</span><span class="u">rpm</span></div><div><span class="v" id="sp">\u2014</span><span class="u">mph</span></div></div></div>
    <div class="chart" style="flex:1;min-height:130px"><svg viewBox="0 0 300 200" width="100%" height="100%" role="img" aria-label="Route map">
      <path d="M0 50 H300 M0 100 H300 M0 150 H300 M75 0 V200 M150 0 V200 M225 0 V200" stroke="#1B2128" stroke-width="1" fill="none"/>
      <path d="${fullPath}" fill="none" stroke="#3A434D" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
      <path id="done" d="" fill="none" stroke="#db0000" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
      <rect x="${end[0] - 5}" y="${end[1] - 5}" width="10" height="10" rx="2" fill="#E8ECEF"/>
      <circle id="halo" cx="${start[0]}" cy="${start[1]}" r="13" fill="#db0000" fill-opacity="0.18"/>
      <circle id="dot" cx="${start[0]}" cy="${start[1]}" r="6.5" fill="#db0000" stroke="#0B0D10" stroke-width="2.5"/></svg>
      <div class="lbl" style="letter-spacing:.12em">ROUTE</div><div class="corner" id="left">${mToMi(route.total).toFixed(1)} mi left</div></div>
    <div class="chart" style="height:98px"><div class="lbl">ELEVATION</div><div class="corner num red" id="gr" style="font-size:20px;top:6px">0.0%</div>
      <svg class="plot" viewBox="0 0 100 100" preserveAspectRatio="none" style="bottom:0;height:72px" aria-hidden="true"><path d="${profBase.area}" fill="#1D242C"/><path id="pa" fill="#db0000" fill-opacity="0.45"/><path d="${profBase.line}" fill="none" stroke="#5B6672" stroke-width="2" vector-effect="non-scaling-stroke"/><path id="pl" fill="none" stroke="#db0000" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>
      <div id="epos" style="position:absolute;left:0;bottom:0;width:2px;height:72px;background:var(--red)"></div></div>
    <div class="chart" style="height:78px"><div class="lbl" style="top:8px">LAST 5 MIN</div>${last5Markup({ cadence: true, style: 'bottom:6px;height:52px' })}</div>
    <div class="grid3">${tile('Avg power', 'av', { unit: 'W' })}${tile('Climbed', 'cl', { unit: 'ft', value: '0' })}${tile('Energy', 'kj', { unit: 'kJ', value: '0' })}</div>
    <div class="btns" id="bar"></div>
  </section>`;

  function renderBar() {
    const bar = $(root, '#bar');
    if (!session) {
      bar.innerHTML = '<button class="btn primary" id="start">Start ride</button>';
      $(root, '#start').onclick = () => {
        if (!ensureTrainer()) return;
        session = ctx.begin({ kind: 'route', name: `Simulated Route · ${route.name}`, route });
        attach();
        renderBar();
      };
      return;
    }
    bar.innerHTML = `<button class="btn" id="pause">${session.state === 'paused' ? 'Resume' : 'Pause'}</button><button class="btn" id="lap">Lap</button><button class="btn primary" id="fin" style="flex:1.3">Finish ride</button>`;
    $(root, '#pause').onclick = () => {
      if (session.state === 'paused') session.resume();
      else session.pause();
      renderBar();
    };
    $(root, '#lap').onclick = () => {
      session.lap();
      toast('Lap marked');
    };
    confirmTap($(root, '#fin'), 'Tap again to finish', async () => {
      const ride = await ctx.end(session);
      if (ride) ctx.nav('summary/' + ride.id);
      else {
        toast('Ride was too short to save');
        ctx.nav('home');
      }
    });
  }

  function paint(s) {
    const idx = Math.round(s.dist / route.step);
    let k = 0;
    while (k < fit.idx.length && fit.idx[k] <= idx) k++;
    const pts = fit.pts.slice(0, k);
    const cur = fit.at(s.dist);
    if (pts.length) $(root, '#done').setAttribute('d', 'M' + pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(' L') + ` L${cur[0].toFixed(1)} ${cur[1].toFixed(1)}`);
    for (const id of ['#dot', '#halo']) {
      $(root, id).setAttribute('cx', cur[0]);
      $(root, id).setAttribute('cy', cur[1]);
    }
    const frac = Math.min(1, s.dist / route.total);
    const kp = Math.max(1, Math.round(frac * (prof.length - 1)) + 1);
    const sp = seriesPath(prof.slice(0, kp), prof.length, yMax, yMin);
    $(root, '#pa').setAttribute('d', sp.area);
    $(root, '#pl').setAttribute('d', sp.line);
    $(root, '#epos').style.left = `${frac * 100}%`;
    setText($(root, '#clk'), clock(s.t));
    setText($(root, '#sub'), `${mToMi(s.dist).toFixed(1)} of ${mToMi(route.total).toFixed(1)} mi`);
    setText($(root, '#left'), `${mToMi(Math.max(0, route.total - s.dist)).toFixed(1)} mi left`);
    setText($(root, '#pw'), num(s.p3));
    setText($(root, '#cd'), num(s.cadence));
    setText($(root, '#sp'), num(mpsToMph(s.speed), 1));
    setText($(root, '#gr'), `${s.grade >= 0 ? '+' : '\u2212'}${Math.abs(s.grade).toFixed(1)}%`);
    setText($(root, '#av'), num(s.avgP));
    setText($(root, '#cl'), num(mToFt(s.climb)));
    setText($(root, '#kj'), num(s.kj));
    paintLast5(root, session);
  }

  let off = [];
  function attach() {
    paint(session.snap());
    off.push(session.on('second', paint));
    off.push(session.on('gap', (s) => toast(`App was in the background for ${Math.round(s)} s`)));
    off.push(
      session.on('routeend', () => {
        toast('Route complete. Tap Finish ride to save.', 6000);
        audio.beep(1000, 400);
      }),
    );
  }

  $(root, '#back').onclick = () => ctx.nav(session ? 'home' : 'route');
  renderBar();
  if (session) attach();
  return () => off.forEach((f) => f());
}
