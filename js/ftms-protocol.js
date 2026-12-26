// Pure encode/decode helpers for the Bluetooth Fitness Machine Service (FTMS). No Bluetooth APIs here.

export const UUID = {
  service: 0x1826,
  indoorBikeData: 0x2ad2,
  controlPoint: 0x2ad9,
  feature: 0x2acc,
  powerRange: 0x2ad8,
  resistanceRange: 0x2ad6,
};

export const OP = {
  requestControl: 0x00,
  reset: 0x01,
  targetResistance: 0x04,
  targetPower: 0x05,
  start: 0x07,
  stop: 0x08,
  simulation: 0x11,
  response: 0x80,
};

export const RESULT = { 1: 'success', 2: 'not supported', 3: 'invalid parameter', 4: 'operation failed', 5: 'control not permitted' };

/**
 * Decode an Indoor Bike Data notification.
 * Flag bit 0 is inverted ("more data"): instantaneous speed is present when it is 0.
 * Returns { speedKph, cadence, power, resistance, distance, ... } with null for absent fields.
 */
export function parseIndoorBikeData(dv) {
  const out = { speedKph: null, cadence: null, power: null, resistance: null, distance: null, energyKj: null, hr: null, elapsed: null };
  if (dv.byteLength < 2) return out;
  const flags = dv.getUint16(0, true);
  let o = 2;
  const has = (n) => o + n <= dv.byteLength;
  const u16 = () => {
    const v = dv.getUint16(o, true);
    o += 2;
    return v;
  };
  const s16 = () => {
    const v = dv.getInt16(o, true);
    o += 2;
    return v;
  };
  if (!(flags & 0x0001) && has(2)) out.speedKph = u16() * 0.01;
  if (flags & 0x0002 && has(2)) u16(); // average speed
  if (flags & 0x0004 && has(2)) out.cadence = u16() * 0.5;
  if (flags & 0x0008 && has(2)) u16(); // average cadence
  if (flags & 0x0010 && has(3)) {
    out.distance = dv.getUint8(o) | (dv.getUint8(o + 1) << 8) | (dv.getUint8(o + 2) << 16);
    o += 3;
  }
  if (flags & 0x0020 && has(2)) out.resistance = s16();
  if (flags & 0x0040 && has(2)) out.power = s16();
  if (flags & 0x0080 && has(2)) s16(); // average power
  if (flags & 0x0100 && has(5)) {
    out.energyKj = u16();
    o += 3; // energy per hour (2) + per minute (1)
  }
  if (flags & 0x0200 && has(1)) out.hr = dv.getUint8(o++);
  if (flags & 0x0400 && has(1)) o += 1; // metabolic equivalent
  if (flags & 0x0800 && has(2)) out.elapsed = u16();
  return out;
}

const le16 = (v) => [v & 0xff, (v >> 8) & 0xff];

export const Cmd = {
  requestControl: () => Uint8Array.of(OP.requestControl),
  start: () => Uint8Array.of(OP.start),
  stop: () => Uint8Array.of(OP.stop, 0x01),
  pause: () => Uint8Array.of(OP.stop, 0x02),
  /** watts: signed 16-bit, 1 W resolution */
  targetPower: (watts) => Uint8Array.of(OP.targetPower, ...le16(Math.round(watts))),
  /** raw: uint8, resolution 0.1 */
  targetResistance: (raw) => Uint8Array.of(OP.targetResistance, Math.max(0, Math.min(255, Math.round(raw)))),
  /**
   * Indoor bike simulation. wind m/s (0.001), grade % (0.01), crr (0.0001), cw kg/m (0.01).
   */
  simulation: ({ wind = 0, grade = 0, crr = 0.004, cw = 0.2 }) =>
    Uint8Array.of(
      OP.simulation,
      ...le16(Math.round(wind * 1000)),
      ...le16(Math.round(grade * 100)),
      Math.max(0, Math.min(255, Math.round(crr * 10000))),
      Math.max(0, Math.min(255, Math.round(cw * 100))),
    ),
};

/** Decode a Control Point indication: { op, result, ok, text } or null. */
export function parseResponse(dv) {
  if (dv.byteLength < 3 || dv.getUint8(0) !== OP.response) return null;
  const result = dv.getUint8(2);
  return { op: dv.getUint8(1), result, ok: result === 1, text: RESULT[result] || `code ${result}` };
}
