// SVG chart fragments used by the ride screens.
import { seriesPath, niceMax, maxOf } from './dom.js';

const GRID = '<path d="M0 25 H100 M0 50 H100 M0 75 H100" stroke="#1B2128" stroke-width="1" vector-effect="non-scaling-stroke" fill="none"/>';

/** Markup for a "last 5 minutes" power (+ optional cadence) plot. */
export function last5Markup({ cadence = false, style = '' } = {}) {
  return `<svg class="plot" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" style="${style}">${GRID}
    <path data-a fill="#db0000" fill-opacity="0.16"/>
    <path data-l fill="none" stroke="#db0000" stroke-width="2" vector-effect="non-scaling-stroke"/>
    ${cadence ? '<path data-c fill="none" stroke="#5CD6E6" stroke-width="1.4" vector-effect="non-scaling-stroke"/>' : ''}</svg>`;
}

export function paintLast5(root, session) {
  const p = session.chart.p;
  const yMax = niceMax(maxOf(p));
  const { line, area } = seriesPath(p, 300, yMax);
  root.querySelector('[data-a]').setAttribute('d', area);
  root.querySelector('[data-l]').setAttribute('d', line);
  const c = root.querySelector('[data-c]');
  if (c) c.setAttribute('d', seriesPath(session.chart.c, 300, 130).line);
}
