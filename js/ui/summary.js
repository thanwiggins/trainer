// Ride summary (after a ride, or opened from Ride History).
import { ctx } from '../ctx.js';
import { store } from '../core/store.js';
import { openExport } from './export.js';
import { $, num, tile, toast, confirmTap, esc, seriesPath, niceMax, maxOf } from './dom.js';
import { clock, mToMi, mToFt } from '../core/units.js';
import { downsample } from '../core/signal.js';

const BACK = '<svg width="10" height="16" viewBox="0 0 10 16" fill="none" stroke="#E8ECEF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2 L2 8 L8 14"/></svg>';

export async function mount(root, id) {
  const ride = await store.get('rides', id);
  if (!ride) {
    toast('Ride not found');
    ctx.nav('history');
    return;
  }
  const sm = ride.summary || {};
  const ftp = ctx.settings.ftp;
  const when = new Date(ride.startMs).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  let load = '';
  if (ftp && sm.np) {
    const IF = sm.np / ftp;
    const tss = (ride.durationS * sm.np * IF) / (ftp * 3600) * 100;
    load = `NP ${Math.round(sm.np)} W, IF ${IF.toFixed(2)}, TSS ${Math.round(tss)}`;
  } else if (sm.np) load = `Normalized power ${Math.round(sm.np)} W`;
  const res = ride.result;
  const resLine = res?.ok ? `<div class="note" style="font-size:13px;color:var(--soft);margin-top:10px">FTP result ${res.ftp} W. ${esc(res.text)}</div>` : '';

  root.innerHTML = `<section class="screen scroll">
    <div class="hdr"><div style="display:flex;align-items:center;gap:6px;min-width:0"><button class="back" id="back" aria-label="Back">${BACK}</button><div style="min-width:0"><h1>${esc(ride.name)}</h1><div class="sub">${esc(when)}</div></div></div></div>
    <div class="panel hero-card"><div class="top"><div class="lbl" style="letter-spacing:.12em">AVERAGE POWER</div><div class="r">${esc(load)}</div></div>
      <div class="big"><span class="n sm">${num(sm.avgP)}</span><span class="w">W</span></div>${resLine}</div>
    <div class="grid3">${tile('Time', 't1', { big: 21, value: clock(ride.durationS) })}${tile('Distance', 't2', { big: 21, unit: 'mi', value: mToMi(ride.distM || 0).toFixed(1) })}${tile('Energy', 't3', { big: 21, unit: 'kJ', value: num(sm.kj) })}</div>
    <div class="grid3">${tile('Max power', 't4', { big: 21, unit: 'W', value: num(sm.maxP) })}${tile('Best 1 min', 't5', { big: 21, unit: 'W', value: num(sm.best60) })}${tile('Climbed', 't6', { big: 21, unit: 'ft', value: num(mToFt(sm.climbM || 0)) })}</div>
    <div class="chart" style="height:200px;flex:none"><div class="lbl">POWER</div>
      <svg class="plot" viewBox="0 0 100 100" preserveAspectRatio="none" style="top:34px;height:calc(100% - 46px)" aria-hidden="true"><path d="M0 25 H100 M0 50 H100 M0 75 H100" stroke="#1B2128" stroke-width="1" vector-effect="non-scaling-stroke" fill="none"/><path id="pa" fill="#db0000" fill-opacity="0.2"/><path id="pl" fill="none" stroke="#db0000" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg></div>
    <div class="btns" style="margin-top:8px"><button class="btn" id="del" style="flex:.7">Delete</button><button class="btn" id="tcx">Download TCX</button><button class="btn primary" id="done" style="flex:.8">Done</button></div>
  </section>`;

  // shrink to at most 200 points so a long ride reads cleanly
  const vals = downsample(ride.rec.power, Math.min(200, ride.rec.power.length));
  const yMax = niceMax(maxOf(vals));
  const { line, area } = seriesPath(vals, vals.length, yMax);
  $(root, '#pa').setAttribute('d', area);
  $(root, '#pl').setAttribute('d', line);

  $(root, '#back').onclick = () => history.length > 1 ? history.back() : ctx.nav('home');
  $(root, '#done').onclick = () => ctx.nav('home');
  $(root, '#tcx').onclick = () => openExport(ride);
  confirmTap($(root, '#del'), 'Tap again', async () => {
    await store.del('rides', ride.id);
    toast('Ride deleted');
    ctx.nav('history');
  });
}
