export type WakeWarningKind = 'deaf' | 'silent';

type Timer = ReturnType<typeof setTimeout>;

/**
 * Owns the visible mic-warning toast and versions delayed warning requests.
 * A successful transcription invalidates permission checks already in flight,
 * so an old "mic unavailable" result cannot re-show a recovered warning.
 */
export function createWakeWarningToastController(deps: {
  setWarning: (warning: WakeWarningKind | null) => void;
  setTimer: (callback: () => void, delayMs: number) => Timer;
  clearTimer: (timer: Timer) => void;
}): {
  show: (kind: WakeWarningKind) => void;
  beginAsyncWarning: () => number;
  showIfCurrent: (request: number, kind: WakeWarningKind) => boolean;
  clear: () => void;
} {
  let timer: Timer | null = null;
  let version = 0;

  const dismissTimer = () => {
    if (timer !== null) deps.clearTimer(timer);
    timer = null;
  };

  const show = (kind: WakeWarningKind) => {
    version++;
    const shownAtVersion = version;
    dismissTimer();
    deps.setWarning(kind);
    timer = deps.setTimer(() => {
      if (shownAtVersion !== version) return;
      timer = null;
      deps.setWarning(null);
    }, 6000);
  };

  return {
    show,
    beginAsyncWarning() {
      version++;
      return version;
    },
    showIfCurrent(request, kind) {
      if (request !== version) return false;
      show(kind);
      return true;
    },
    clear() {
      version++;
      dismissTimer();
      deps.setWarning(null);
    },
  };
}