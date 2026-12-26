// Build a Garmin TCX file (TrainingCenterDatabase v2 + ActivityExtension v2 for watts/speed).
const esc = (s) => String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]);
const iso = (ms) => new Date(ms).toISOString();

// Cima's own block in the Activity's Extensions (the TCX schema lets any other namespace in there,
// and readers that don't know it skip it). Cima reads it on import to preset the ride's kind and,
// on a test, its FTP result:
//   <cima:Ride><cima:Kind>FTP Test</cima:Kind><cima:Protocol>Ramp</cima:Protocol>
//     <cima:FtpResult>194</cima:FtpResult><cima:FtpEffort>259</cima:FtpEffort></cima:Ride>
// Kind is one of FTP Test, Interval Training, Conditioning, Simulated Route. FtpEffort is the
// number the result was figured from: the best minute (Ramp), the hour's average (Coggan) or the
// better 8-minute effort (CTS). A ride from before kinds (a plain Free Ride) has no block.
export const CIMA_NS = 'https://thanwiggins.github.io/trainer/tcx/1';
const PROTOCOLS = { ramp: 'Ramp', coggan: 'Coggan', cts: 'CTS Field' };
const KINDS = { interval: 'Interval Training', conditioning: 'Conditioning', route: 'Simulated Route' };

/** The ride's kind as Cima names it, or null for a ride from before kinds. */
export function cimaKind(ride) {
  return PROTOCOLS[ride.kind] ? 'FTP Test' : KINDS[ride.kind] || null;
}

function cimaXml(ride) {
  const kind = cimaKind(ride);
  if (!kind) return '';
  let x = `<cima:Kind>${esc(kind)}</cima:Kind>`;
  if (PROTOCOLS[ride.kind]) {
    x += `<cima:Protocol>${PROTOCOLS[ride.kind]}</cima:Protocol>`;
    const r = ride.result;
    if (r && r.ok) x += `<cima:FtpResult>${Math.round(r.ftp)}</cima:FtpResult><cima:FtpEffort>${Math.round(r.value)}</cima:FtpEffort>`;
  }
  return `<Extensions><cima:Ride xmlns:cima="${CIMA_NS}">${x}</cima:Ride></Extensions>`;
}

/**
 * ride = {
 *   name, startMs,
 *   rec: { wall[] (ms since start incl. pauses), power[], cad[], speed[], dist[], alt[], lat[], lon[] },
 *   laps: [{ start: sampleIndex, name }]
 * }
 */
export function buildTcx(ride) {
  const { rec } = ride;
  const n = rec.wall.length;
  const laps = (ride.laps && ride.laps.length ? ride.laps : [{ start: 0, name: ride.name }]).filter((l) => l.start < n);
  if (!laps.length || laps[0].start !== 0) laps.unshift({ start: 0, name: ride.name });

  const lapXml = laps
    .map((lap, li) => {
      const a = lap.start;
      const b = li + 1 < laps.length ? laps[li + 1].start : n;
      if (b <= a) return '';
      let sumP = 0;
      let cntP = 0;
      let maxP = 0;
      let maxV = 0;
      let cadSum = 0;
      let cadCnt = 0;
      const pts = [];
      for (let i = a; i < b; i++) {
        const p = rec.power[i];
        const c = rec.cad[i];
        const sp = rec.speed[i];
        if (p != null) {
          sumP += p;
          cntP++;
          if (p > maxP) maxP = p;
        }
        if (c != null) {
          cadSum += c;
          cadCnt++;
        }
        if (sp != null && sp > maxV) maxV = sp;
        let x = `<Trackpoint><Time>${iso(ride.startMs + rec.wall[i])}</Time>`;
        if (rec.lat && rec.lat[i] != null && rec.lon[i] != null) {
          x += `<Position><LatitudeDegrees>${rec.lat[i].toFixed(7)}</LatitudeDegrees><LongitudeDegrees>${rec.lon[i].toFixed(7)}</LongitudeDegrees></Position>`;
        }
        if (rec.alt && rec.alt[i] != null) x += `<AltitudeMeters>${rec.alt[i].toFixed(1)}</AltitudeMeters>`;
        x += `<DistanceMeters>${(rec.dist[i] ?? 0).toFixed(1)}</DistanceMeters>`;
        if (c != null) x += `<Cadence>${Math.max(0, Math.min(254, Math.round(c)))}</Cadence>`;
        x += '<SensorState>Present</SensorState>';
        x += '<Extensions><ns3:TPX>';
        if (sp != null) x += `<ns3:Speed>${sp.toFixed(2)}</ns3:Speed>`;
        if (p != null) x += `<ns3:Watts>${Math.round(p)}</ns3:Watts>`;
        x += '</ns3:TPX></Extensions></Trackpoint>';
        pts.push(x);
      }
      const secs = Math.max(1, (rec.wall[b - 1] - rec.wall[a]) / 1000 + 1);
      const dist = (rec.dist[b - 1] ?? 0) - (a > 0 ? rec.dist[a - 1] ?? 0 : 0);
      const kcal = Math.round(sumP / 1000); // 1 kJ of work ~ 1 kcal burned at typical efficiency
      const avgW = cntP ? Math.round(sumP / cntP) : 0;
      const avgC = cadCnt ? Math.round(cadSum / cadCnt) : null;
      return (
        `<Lap StartTime="${iso(ride.startMs + rec.wall[a])}">` +
        `<TotalTimeSeconds>${secs.toFixed(1)}</TotalTimeSeconds>` +
        `<DistanceMeters>${Math.max(0, dist).toFixed(1)}</DistanceMeters>` +
        `<MaximumSpeed>${maxV.toFixed(2)}</MaximumSpeed>` +
        `<Calories>${kcal}</Calories>` +
        '<Intensity>Active</Intensity>' +
        (avgC != null ? `<Cadence>${Math.max(0, Math.min(254, avgC))}</Cadence>` : '') +
        '<TriggerMethod>Manual</TriggerMethod>' +
        `<Track>${pts.join('')}</Track>` +
        `<Notes>${esc(lap.name || '')}</Notes>` +
        `<Extensions><ns3:LX><ns3:AvgWatts>${avgW}</ns3:AvgWatts><ns3:MaxWatts>${Math.round(maxP)}</ns3:MaxWatts></ns3:LX></Extensions>` +
        '</Lap>'
      );
    })
    .join('');

  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2" ' +
    'xmlns:ns3="http://www.garmin.com/xmlschemas/ActivityExtension/v2" ' +
    'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ' +
    'xsi:schemaLocation="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2 http://www.garmin.com/xmlschemas/TrainingCenterDatabasev2.xsd">' +
    `<Activities><Activity Sport="Biking"><Id>${iso(ride.startMs)}</Id>${lapXml}` +
    `<Notes>${esc(ride.name)}</Notes>` +
    '<Creator xsi:type="Device_t"><Name>Cima Trainer</Name><UnitId>0</UnitId><ProductID>0</ProductID>' +
    '<Version><VersionMajor>1</VersionMajor><VersionMinor>0</VersionMinor><BuildMajor>0</BuildMajor><BuildMinor>0</BuildMinor></Version></Creator>' +
    cimaXml(ride) +
    '</Activity></Activities></TrainingCenterDatabase>\n'
  );
}

/** File name like "Cima Trainer 2026-12-25 1830 Ramp Test.tcx" (local time). */
export function tcxFilename(ride) {
  const d = new Date(ride.startMs);
  const p = (x) => String(x).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}${p(d.getMinutes())}`;
  // "Simulated Route · Kolob Canyon" becomes "Simulated Route - Kolob Canyon" in the file name,
  // and "Week 2 · Threshold 3 × 10 min" becomes "Week 2 - Threshold 3 x 10 min".
  return `Cima Trainer ${stamp} ${ride.name}.tcx`
    .replace(/\s*·\s*/g, ' - ')
    .replace(/×/g, 'x')
    .replace(/[^A-Za-z0-9 ._-]/g, '')
    .replace(/\s+/g, ' ');
}
