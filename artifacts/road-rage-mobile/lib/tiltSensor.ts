/**
 * Native tilt-sensor adapter for the AR walking view (#1169, #1171).
 *
 * Wraps expo-sensors DeviceMotion behind a tiny platform-split API so the
 * universal map screen never references the native module directly — Metro
 * resolves this file on iOS/Android and tiltSensor.web.ts (a no-op) on web,
 * keeping expo-sensors out of the web dependency graph entirely (a static
 * require in shared code would be bundled regardless of runtime guards).
 *
 * The require stays lazy (inside the function) like the wake-word module, so
 * simply importing this adapter never loads the native module.
 *
 * Both pitch (beta) and roll (gamma) are delivered to the caller so the tilt
 * gate can detect the ear-position orientation (phone rolled sideways > 55°
 * during a call) without a separate proximity-sensor subscription.
 */

export interface TiltSubscription {
  remove: () => void;
}

/**
 * Subscribe to device orientation samples.
 *
 * @param onSample  Called each sensor tick with:
 *   - `pitchDeg` — beta angle in degrees (~0° flat on its back, ~90° upright)
 *   - `gammaDeg` — gamma (roll) angle in degrees (~0° portrait facing you,
 *                  ±90° phone laid on its side / held to the ear)
 *
 * Returns null when the sensor is unavailable — callers treat that as
 * "tilt-to-open unsupported" and rely on the manual button instead.
 */
export function subscribeTilt(
  onSample: (pitchDeg: number, gammaDeg: number) => void,
  intervalMs = 250,
): TiltSubscription | null {
  try {
    const { DeviceMotion } = require('expo-sensors') as typeof import('expo-sensors');
    DeviceMotion.setUpdateInterval(intervalMs);
    const sub = DeviceMotion.addListener((m) => {
      const beta  = m?.rotation?.beta;
      const gamma = m?.rotation?.gamma;
      if (typeof beta === 'number' && !Number.isNaN(beta)) {
        const gammaDeg =
          typeof gamma === 'number' && !Number.isNaN(gamma)
            ? (gamma * 180) / Math.PI
            : 0;
        onSample((beta * 180) / Math.PI, gammaDeg);
      }
    });
    return { remove: () => sub.remove() };
  } catch {
    return null;
  }
}
