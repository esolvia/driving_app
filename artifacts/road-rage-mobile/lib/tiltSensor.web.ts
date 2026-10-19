/**
 * Web no-op for the tilt-sensor adapter (#1169, #1171). Metro resolves this
 * file on web instead of tiltSensor.ts, so expo-sensors never enters the web
 * bundle.  Tilt-to-open simply doesn't exist on web — the AR walking view is
 * native-only (camera passthrough).
 */

export interface TiltSubscription {
  remove: () => void;
}

export function subscribeTilt(
  _onSample: (pitchDeg: number, gammaDeg: number) => void,
  _intervalMs = 250,
): TiltSubscription | null {
  return null;
}
