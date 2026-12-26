import { ctx } from '../ctx.js';
import { store } from '../core/store.js';
import { $, esc, num } from './dom.js';
import { clock, mToMi } from '../core/units.js';

const BACK = '<svg width="10" height="16" viewBox="0 0 10 16" fill="none" stroke="#E8ECEF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2 L2 8 L8 14"/></svg>';

export async function mount(root) {
  const rides = (await store.all('rides')).sort((a, b) => b.startMs - a.startMs);
  root.innerHTML = `<section class="screen scroll">
    <div class="hdr"><div style="display:flex;align-items:center;gap:6px"><button class="back" id="back" aria-label="Back">${BACK}</button><h1>Ride History</h1></div></div>
    <div class="list">${
      rides.length
        ? rides
            .map((r) => {
              const d = new Date(r.startMs).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
              const res = r.result?.ok ? `, FTP ${r.result.ftp} W` : '';
              return `<button class="item" data-id="${r.id}"><div><div class="t">${esc(r.name)}</div><div class="s">${esc(d)}, ${clock(r.durationS)}, ${mToMi(r.distM || 0).toFixed(1)} mi${res}</div></div><div class="r">${num(r.summary?.avgP)} W</div></button>`;
            })
            .join('')
        : '<div class="empty">No rides saved yet.<br>Finished rides appear here, ready to download as TCX.</div>'
    }</div>
  </section>`;
  $(root, '#back').onclick = () => ctx.nav('home');
  root.querySelectorAll('[data-id]').forEach((b) => (b.onclick = () => ctx.nav('summary/' + b.dataset.id)));
}
