// Per-second ride log as CSV: power, cadence, speed and what the trainer was asked to do.
export function buildCsv(ride) {
  const r = ride.rec;
  const rows = ['second,power_w,cadence_rpm,speed_mph,distance_mi,mode,grade_pct,target'];
  const n = r.power.length;
  for (let i = 0; i < n; i++) {
    rows.push(
      [
        i,
        r.power[i] ?? '',
        r.cad[i] ?? '',
        ((r.speed[i] ?? 0) * 2.236936).toFixed(1),
        ((r.dist[i] ?? 0) / 1609.344).toFixed(3),
        r.mode?.[i] ?? '',
        r.grade?.[i] ?? '',
        r.target?.[i] ?? '',
      ].join(','),
    );
  }
  return rows.join('\n') + '\n';
}
