// GPX parsing and route preparation (distance, smoothed elevation, grade).
import { smoothMA, downsample } from './signal.js';

const R = 6371008.8;
const rad = (d) => (d * Math.PI) / 180;

export function haversine(lat1, lon1, lat2, lon2) {
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

const unescapeXml = (s) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();

function attr(s, name) {
  const m = s.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)["']`));
  return m ? parseFloat(m[1]) : NaN;
}

/** Parse GPX text (tracks or routes) into raw points. Works in browsers and Node. */
export function parseGpx(text) {
  const nameMatch = text.match(/<(?:trk|rte)\b[^>]*>[\s\S]*?<name>([\s\S]*?)<\/name>/) || text.match(/<name>([\s\S]*?)<\/name>/);
  const name = nameMatch ? unescapeXml(nameMatch[1]) : 'Route';
  const pts = [];
  const re = /<(trkpt|rtept)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/g;
  let m;
  while ((m = re.exec(text))) {
    const lat = attr(m[2], 'lat');
    const lon = attr(m[2], 'lon');
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const e = m[3] ? m[3].match(/<ele>\s*([-+0-9.eE]+)\s*<\/ele>/) : null;
    pts.push({ lat, lon, ele: e ? parseFloat(e[1]) : null });
  }
  if (pts.length < 2) throw new Error('No track points found in this GPX file');
  return { name, pts };
}

/** Elevation gain/loss with hysteresis so noise does not inflate the total. */
export function gainLoss(ele, threshold = 2) {
  let gain = 0;
  let loss = 0;
  let ref = ele[0];
  for (const e of ele) {
    if (e - ref >= threshold) {
      gain += e - ref;
      ref = e;
    } else if (ref - e >= threshold) {
      loss += ref - e;
      ref = e;
    }
  }
  return { gain, loss };
}

/**
 * Resample to a fixed step, smooth elevation and derive grade.
 * Returned arrays are index-aligned: position i is at distance i * step.
 */
export function buildRoute(raw, { step = 10 } = {}) {
  const pts = raw.pts;
  // cumulative distance, dropping near-duplicate points
  const lat = [pts[0].lat];
  const lon = [pts[0].lon];
  const hasEle = pts.some((p) => p.ele != null);
  let lastEle = pts.find((p) => p.ele != null)?.ele ?? 0;
  const ele = [pts[0].ele ?? lastEle];
  const cum = [0];
  for (let i = 1; i < pts.length; i++) {
    const d = haversine(lat[lat.length - 1], lon[lon.length - 1], pts[i].lat, pts[i].lon);
    if (d < 0.5) continue;
    lat.push(pts[i].lat);
    lon.push(pts[i].lon);
    if (pts[i].ele != null) lastEle = pts[i].ele;
    ele.push(hasEle ? lastEle : 0);
    cum.push(cum[cum.length - 1] + d);
  }
  const total = cum[cum.length - 1];
  if (!(total > 50)) throw new Error('Route is too short');

  const n = Math.floor(total / step) + 1;
  const rl = new Array(n);
  const ro = new Array(n);
  const re = new Array(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const d = i * step;
    while (j < cum.length - 2 && cum[j + 1] < d) j++;
    const span = cum[j + 1] - cum[j] || 1;
    const f = Math.min(1, Math.max(0, (d - cum[j]) / span));
    rl[i] = lat[j] + (lat[j + 1] - lat[j]) * f;
    ro[i] = lon[j] + (lon[j + 1] - lon[j]) * f;
    re[i] = ele[j] + (ele[j + 1] - ele[j]) * f;
  }
  // GPS elevation is noisy: two passes of a 50 m window
  const es = smoothMA(smoothMA(re, 2), 2);
  const grade = new Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 2);
    const b = Math.min(n - 1, i + 2);
    grade[i] = ((es[b] - es[a]) / ((b - a) * step)) * 100;
  }
  const gs = smoothMA(grade, 1).map((g) => Math.max(-20, Math.min(20, g)));
  const { gain, loss } = gainLoss(es);
  return { name: raw.name, step, n, total: (n - 1) * step, lat: rl, lon: ro, ele: es, grade: gs, gain, loss };
}

function lerpAt(arr, step, d) {
  const x = Math.max(0, Math.min(arr.length - 1, d / step));
  const i = Math.floor(x);
  const f = x - i;
  return i >= arr.length - 1 ? arr[arr.length - 1] : arr[i] + (arr[i + 1] - arr[i]) * f;
}
export const gradeAt = (r, d) => lerpAt(r.grade, r.step, d);
export const eleAt = (r, d) => lerpAt(r.ele, r.step, d);
export const latAt = (r, d) => lerpAt(r.lat, r.step, d);
export const lonAt = (r, d) => lerpAt(r.lon, r.step, d);

/** Project the route into a w x h box (equirectangular, aspect preserved). */
export function fitMap(r, w = 300, h = 200, pad = 22, maxPts = 300) {
  const lat0 = rad((Math.min(...r.lat) + Math.max(...r.lat)) / 2);
  const xs = r.lon.map((lo) => lo * Math.cos(lat0));
  const ys = r.lat;
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const sc = Math.min((w - 2 * pad) / (maxX - minX || 1e-9), (h - 2 * pad) / (maxY - minY || 1e-9));
  const ox = (w - (maxX - minX) * sc) / 2;
  const oy = (h - (maxY - minY) * sc) / 2;
  const toXY = (i) => [ox + (xs[i] - minX) * sc, h - (oy + (ys[i] - minY) * sc)];
  const stride = Math.max(1, Math.ceil(r.n / maxPts));
  const idx = [];
  for (let i = 0; i < r.n; i += stride) idx.push(i);
  if (idx[idx.length - 1] !== r.n - 1) idx.push(r.n - 1);
  return { idx, pts: idx.map(toXY), at: (d) => toXY(Math.min(r.n - 1, Math.max(0, Math.round(d / r.step)))) };
}

/** Compact elevation profile: up to `max` values for charting. */
export function profile(r, max = 160) {
  return downsample(r.ele, max);
}
