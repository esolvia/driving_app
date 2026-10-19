/**
 * Picture-in-picture support (#pip): when the driver switches to another app
 * mid-drive, the navigation map shrinks into a small movable window in the
 * corner — exactly like Google Maps — instead of disappearing. The OS handles
 * dragging and tap-to-expand; we only opt in and slim the UI.
 *
 * Android-only: iOS does not allow arbitrary apps to enter PiP (video and
 * calls only), which is why Google Maps has no PiP on iPhone either.
 *
 * The expo-pip native module must stay lazily required: importing it at
 * module scope would crash the web bundle and any environment where the
 * native module isn't linked (e.g. an older installed build).
 */
import { Platform } from 'react-native';

type PipModule = {
  setPictureInPictureParams(params: Record<string, unknown>): void;
  addListener?(
    event: string,
    cb: (e: { isInPipMode: boolean }) => void,
  ): { remove(): void };
};

let cached: PipModule | null | undefined;

function getModule(): PipModule | null {
  if (Platform.OS !== 'android') return null;
  if (cached === undefined) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      cached = require('expo-pip').default ?? null;
    } catch {
      cached = null; // module not linked (old build) — feature is a no-op
    }
  }
  return cached ?? null;
}

/**
 * While enabled, leaving the app (home button, switching to a call/text/email)
 * automatically shrinks the activity into a PiP window. Call with `false`
 * when the trip ends so an idle app doesn't shrink.
 */
export function setPipAutoEnter(enabled: boolean): void {
  try {
    getModule()?.setPictureInPictureParams({
      autoEnterEnabled: enabled,
      // Portrait-ish window; Android clamps aspect ratios roughly between
      // 1:2.39 and 2.39:1 — 3:5 is comfortably inside.
      width: 300,
      height: 500,
      seamlessResizeEnabled: false,
      title: 'Shotgun Navigator',
      subtitle: 'Navigation in progress',
    });
  } catch {
    // Never let PiP wiring break a drive.
  }
}

/**
 * Subscribe to PiP enter/exit so the UI can hide chrome while miniature.
 * Returns an unsubscribe function, or null when PiP is unavailable.
 */
export function subscribePipChange(
  cb: (inPip: boolean) => void,
): (() => void) | null {
  const m = getModule();
  if (!m?.addListener) return null;
  try {
    const sub = m.addListener('onPipModeChange', (e) => cb(!!e.isInPipMode));
    return () => sub.remove();
  } catch {
    return null;
  }
}
