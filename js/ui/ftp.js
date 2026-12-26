// FTP Test picker.
import { ctx } from '../ctx.js';
import { $, $$ } from './dom.js';
import { TESTS, TestRunner } from '../core/ftp.js';
import { testOptions } from '../core/settings.js';
import { ensureTrainer } from './connect.js';

const BACK = '<svg width="10" height="16" viewBox="0 0 10 16" fill="none" stroke="#E8ECEF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2 L2 8 L8 14"/></svg>';

export function mount(root) {
  const s = () => ctx.settings;
  let kind = 'ramp';
  const info = {
    ramp: { tag: () => `+${s().rampStep} W / min`, text: () => `Steps up ${s().rampStep} W every minute until you can no longer hold the target. FTP is 75% of your best minute.` },
    coggan: { tag: () => '60 min', text: () => 'One hour as hard as you can hold evenly. FTP is your average power for the hour.' },
    cts: { tag: () => '2 x 8 min', text: () => 'Two 8-minute all-out efforts with 10 minutes of easy riding between them. FTP is 90% of your better effort.' },
  };

  root.innerHTML = `<section class="screen scroll">
    <div class="hdr"><div style="display:flex;align-items:center;gap:6px"><button class="back" id="back" aria-label="Back">${BACK}</button><h1>FTP Test</h1></div></div>
    <div style="font-size:14px;color:var(--muted)">Warm-up and cool-down are built into every test.</div>
    <div class="tile" style="padding:10px 16px"><div class="lbl">Current FTP</div><div class="num" style="font-size:30px;margin-top:2px" id="cur"></div></div>
    <div class="list" id="picks" style="gap:10px"></div>
    <div class="panel stepper" style="padding:8px 8px 8px 16px"><div class="l">WARM-UP</div><div class="c"><div class="v" id="wv"></div><button data-k="warmupMin" data-d="-1">&#8722;</button><button data-k="warmupMin" data-d="1">+</button></div></div>
    <div class="panel stepper" style="padding:8px 8px 8px 16px"><div class="l">COOL-DOWN</div><div class="c"><div class="v" id="cv"></div><button data-k="coolMin" data-d="-1">&#8722;</button><button data-k="coolMin" data-d="1">+</button></div></div>
    <button class="btn primary" id="go" style="flex:none;margin-top:4px"></button>
  </section>`;

  function paint() {
    const f = s().ftp;
    $(root, '#cur').innerHTML = f ? `${f}<span class="unit"> W</span>` : '<span class="muted" style="font-size:20px">Not set yet</span>';
    $(root, '#picks').innerHTML = Object.keys(TESTS)
      .map(
        (k) =>
          `<button class="pick ${k === kind ? 'on' : ''}" data-k="${k}"><div class="row"><div class="nm">${TESTS[k].name}</div><div class="tag">${info[k].tag()}</div></div><div class="ds">${info[k].text()}</div></button>`,
      )
      .join('');
    $$(root, '.pick').forEach(
      (b) =>
        (b.onclick = () => {
          kind = b.dataset.k;
          paint();
        }),
    );
    $(root, '#wv').innerHTML = `${s().warmupMin}<span class="unit"> min</span>`;
    $(root, '#cv').innerHTML = `${s().coolMin}<span class="unit"> min</span>`;
    $(root, '#go').textContent = `Start ${TESTS[kind].name}`;
  }
  $$(root, '.stepper button').forEach(
    (b) =>
      (b.onclick = async () => {
        const k = b.dataset.k;
        const lim = k === 'warmupMin' ? [3, 30] : [1, 20];
        await ctx.patchSettings({ [k]: Math.max(lim[0], Math.min(lim[1], s()[k] + Number(b.dataset.d))) });
        paint();
      }),
  );
  $(root, '#go').onclick = () => {
    if (!ensureTrainer()) return;
    ctx.begin({ kind, name: TESTS[kind].name, runner: new TestRunner(kind, testOptions(s())) });
    ctx.nav('test/' + kind);
  };
  $(root, '#back').onclick = () => ctx.nav('home');
  paint();
}
