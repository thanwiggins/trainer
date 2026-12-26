// Training Plan (#/plan): the 8 weeks of rides, each checked off once ridden to its cool-down, then
// the Recovery Ride for any day and Reset. A ride opens a sheet with its shape and steps, Start, and
// Mark done / Unmark. Rides start as WorkoutRunner rides (#/workout); a Ramp Test day starts the
// Trainer's own Ramp Test.
import { ctx } from '../ctx.js';
import { $, $$, esc, toast, confirmTap } from './dom.js';
import { outlineSvg } from './charts.js';
import { clock } from '../core/units.js';
import { PLAN, RIDES, ANYTIME, KIND_NAMES, rideById, rideName, stepsAt, rampSteps, seconds, loadDone, markDone, unmark, resetPlan, nextRide } from '../core/plan.js';
import { WorkoutRunner } from '../core/workout.js';
import { TestRunner } from '../core/ftp.js';
import { testOptions } from '../core/settings.js';
import { ensureTrainer } from './connect.js';

const BACK = '<svg width="10" height="16" viewBox="0 0 10 16" fill="none" stroke="#E8ECEF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2 L2 8 L8 14"/></svg>';
const CHECK = '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 7.5 L5.8 10.5 L11.5 3.8"/></svg>';

export async function mount(root) {
  let done = await loadDone().catch(() => ({}));
  const ftp = ctx.settings.ftp;
  const F = ftp || 200; // shapes only, when no FTP is set yet

  const stepsOf = (r) => (r.kind === 'ramp' ? rampSteps(testOptions(ctx.settings), ftp) : stepsAt(r, F));
  const topOf = (steps) => Math.max(F * 1.25, ...steps.map((s) => s.watts));
  const minutes = (r) => (r.kind === 'ramp' ? `about ${Math.round(seconds(stepsOf(r)) / 60)} min` : `${Math.round(seconds(r.steps) / 60)} min`);
  const count = (r) => done[r.id]?.length || 0;

  function item(r, next) {
    const n = count(r);
    const steps = stepsOf(r);
    const check = r.week ? `<span class="chk${n ? ' on' : ''}" aria-label="${n ? `Done${n > 1 ? ` ${n} times` : ''}` : 'Not done'}">${n ? CHECK : ''}</span>${n > 1 ? `<span class="x">×${n}</span>` : ''}` : '';
    return `<button class="ride${r === next ? ' next' : ''}" data-id="${r.id}">
      <span class="mini">${outlineSvg(steps, topOf(steps))}</span>
      <span class="tx"><span class="t">${esc(r.name)}</span><span class="s">${r === next ? '<b>Next</b> · ' : ''}${KIND_NAMES[r.kind]} · ${minutes(r)}</span></span>${check}</button>`;
  }

  function paint() {
    const scroller = $(root, '.screen');
    const y = scroller ? scroller.scrollTop : 0;
    const n = RIDES.filter((r) => count(r)).length;
    const next = nextRide(done);
    root.innerHTML = `<section class="screen scroll">
      <div class="hdr"><div style="display:flex;align-items:center;gap:6px"><button class="back" id="back" aria-label="Back">${BACK}</button><h1>Training Plan</h1></div>${ftp ? `<div class="num">${ftp}<span class="unit"> W FTP</span></div>` : ''}</div>
      <div class="plan-prog"><div class="lbl">${n} of ${RIDES.length} done</div><div class="bar"><i style="width:${(n / RIDES.length) * 100}%"></i></div></div>
      ${ftp ? '' : '<div class="panel" style="font-size:14px;color:var(--soft)">Run a Ramp Test or set your FTP in Settings to see the watts.</div>'}
      ${PLAN.map(
        (w) =>
          `<div class="wk"><div class="wk-h"><span>Week ${w.week}</span><span>${w.rides.filter((r) => count(r)).length} of ${w.rides.length}</span></div>${w.rides.map((r) => item(r, next)).join('')}</div>`,
      ).join('')}
      <div class="wk"><div class="wk-h"><span>Anytime</span></div>${item(ANYTIME, null)}</div>
      <button class="link" id="reset">Reset plan</button>
    </section>`;
    $(root, '.screen').scrollTop = y;
    $(root, '#back').onclick = () => ctx.nav('home');
    $$(root, '.ride').forEach((b) => (b.onclick = () => preview(rideById(b.dataset.id))));
    confirmTap($(root, '#reset'), 'Tap again to reset the plan', async () => {
      done = await resetPlan();
      paint();
      toast('Plan reset');
    });
  }

  function preview(r) {
    const n = count(r);
    const steps = stepsOf(r);
    const zc = (z) => `<span class="zc" style="background:var(--z${z})">Z${z}</span>`;
    const target = (s) => (ftp ? `${s.watts} W` : `${Math.round(s.pct * 100)}%`);
    let rows;
    if (r.kind === 'ramp') {
      const o = testOptions(ctx.settings);
      const [wu, cd] = [steps[0], steps[steps.length - 1]];
      rows = [
        `<div class="st">${zc(wu.zone)}<span>Warm-up</span><span class="d">${clock(wu.s)}</span><span class="w">${wu.watts} W</span></div>`,
        `<div class="st"><span class="zc ramp"></span><span>Ramp from ${o.rampStart} W</span><span class="d">+${o.rampStep} W/min</span><span class="w"></span></div>`,
        `<div class="st">${zc(cd.zone)}<span>Cool-down</span><span class="d">${clock(cd.s)}</span><span class="w">${cd.watts} W</span></div>`,
      ];
    } else {
      rows = steps.map((s) => `<div class="st">${zc(s.zone)}<span>${esc(s.label)}</span><span class="d">${clock(s.s)}</span><span class="w">${target(s)}</span></div>`);
    }
    const canStart = r.kind === 'ramp' || !!ftp;
    ctx.openSheet(
      `<h2>${esc(r.name)}</h2>
      <p>${r.week ? `Week ${r.week} · ` : ''}${KIND_NAMES[r.kind]} · ${minutes(r)}${n ? ` · Done${n > 1 ? ` ×${n}` : ''}` : ''}</p>
      <div class="outline-big">${outlineSvg(steps, topOf(steps))}</div>
      <div class="steps">${rows.join('')}</div>
      <div class="btns">${r.week ? `<button class="btn" id="mark">${n ? 'Unmark' : 'Mark done'}</button>` : ''}<button class="btn primary wide" id="go"${canStart ? '' : ' disabled'}>Start</button></div>`,
      (sheet) => {
        const mark = $(sheet, '#mark');
        if (mark)
          mark.onclick = async () => {
            done = n ? await unmark(r.id) : await markDone(r.id);
            ctx.closeSheet();
            paint();
          };
        $(sheet, '#go').onclick = () => start(r);
      },
    );
  }

  function start(r) {
    if (ctx.rideActive) {
      toast('Finish the ride in progress first');
      return;
    }
    if (!ensureTrainer()) return;
    const planId = r.week ? r.id : null;
    if (r.kind === 'ramp') {
      ctx.begin({ kind: 'ramp', name: rideName(r), runner: new TestRunner('ramp', testOptions(ctx.settings)), planId });
      ctx.nav('test/ramp');
      return;
    }
    ctx.begin({ kind: r.kind, name: rideName(r), runner: new WorkoutRunner(r, ftp), planId });
    ctx.nav('workout');
  }

  paint();
}
