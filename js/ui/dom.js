// Small DOM and SVG helpers shared by all screens.
import { clamp } from '../core/units.js';

export const $ = (root, sel) => root.querySelector(sel);
export const $$ = (root, sel) => [...root.querySelectorAll(sel)];

export function setText(el, txt) {
  if (el && el.textContent !== txt) el.textContent = txt;
}

/** "214" or an em dash for missing values. */
export const num = (v, digits = 0) => (v == null || !Number.isFinite(v) ? '\u2014' : v.toFixed(digits));

export const LOGO_SVG = (stroke = '#E8ECEF', mountain = '#E8ECEF', knock = '#0B0D10', w = 270, h = 180) => {
  const bike =
    '<circle cx="82" cy="118" r="22"/><circle cx="158" cy="118" r="22"/>' +
    '<path d="M82 118 L112 118 L102 88 L146 88 L112 118 M146 88 L158 118 M102 88 L82 118 M146 88 L150 76 L160 76 M95 84 L109 84 M102 88 L102 84"/>';
  return (
    `<svg viewBox="0 0 240 160" width="${w}" height="${h}" aria-hidden="true" fill="none" stroke-linecap="round" stroke-linejoin="round">` +
    `<path d="M8 140 L85 48 L112 80 L142 36 L232 140" stroke="${mountain}" stroke-width="5"/>` +
    `<path d="M128.4 56 L138 62 L145 54 L152 62 L159.3 56" stroke="${mountain}" stroke-width="4"/>` +
    `<g stroke="${knock}" stroke-width="13">${bike}</g><g stroke="${stroke}" stroke-width="5">${bike}</g></svg>`
  );
};

/**
 * Build SVG path strings (viewBox 0..100 square, non-uniform scaling) for a series.
 * Nulls break the line. Returns { line, area }.
 */
export function seriesPath(vals, xMax, yMax, yMin = 0) {
  const X = (i) => (xMax > 1 ? (i / (xMax - 1)) * 100 : 0);
  const Y = (v) => 100 - clamp((v - yMin) / (yMax - yMin || 1), 0, 1) * 100;
  let line = '';
  let area = '';
  let run = [];
  const flush = () => {
    if (run.length > 1) {
      const pts = run.map(([i, v]) => `${X(i).toFixed(2)} ${Y(v).toFixed(2)}`);
      line += 'M' + pts.join(' L');
      area += `M${X(run[0][0]).toFixed(2)} 100 L` + pts.join(' L') + ` L${X(run[run.length - 1][0]).toFixed(2)} 100 Z`;
    }
    run = [];
  };
  vals.forEach((v, i) => {
    if (v == null) flush();
    else run.push([i, v]);
  });
  flush();
  return { line, area };
}

/** Round a chart ceiling up to a tidy number. */
export const niceMax = (v, min = 150, step = 50) => Math.max(min, Math.ceil((v * 1.12) / step) * step);

export const maxOf = (arr, init = 0) => arr.reduce((m, v) => (v != null && v > m ? v : m), init);

let toastTimer;
export function toast(msg, ms = 3200) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

/** A button that needs a second tap within 3 s: avoids accidental "Finish ride". */
export function confirmTap(btn, armedLabel, fn) {
  const label = btn.textContent;
  let timer = null;
  btn.addEventListener('click', () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
      btn.textContent = label;
      fn();
    } else {
      btn.textContent = armedLabel;
      timer = setTimeout(() => {
        timer = null;
        btn.textContent = label;
      }, 3000);
    }
  });
}

export function download(filename, text, type = 'application/vnd.garmin.tcx+xml') {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export const esc = (s) => String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' })[c]);

/** Tile markup. `id` lets screens update the number in place. */
export function tile(label, id, { big = 21, color = '', unit = '', value = '\u2014' } = {}) {
  return `<div class="tile"><div class="lbl">${label}</div><div class="num" style="font-size:${big}px;${color ? 'color:' + color + ';' : ''}margin-top:2px;line-height:1.1"><span id="${id}">${value}</span>${unit ? `<span class="unit"> ${unit}</span>` : ''}</div></div>`;
}
