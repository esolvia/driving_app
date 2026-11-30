/**
 * Crash phone-home for installed builds.
 *
 * Release builds hide error details and native crashes bypass the JS
 * ErrorBoundary, so we POST every uncaught JS error to the api-server
 * (POST /api/client-crash) fire-and-forget. This must NEVER throw, block,
 * or re-crash — every path is wrapped in try/catch and errors are swallowed.
 *
 * Limitation: this is JS-only. Pure native crashes (SIGSEGV in a native
 * module, OOM kills) never reach the JS runtime and cannot be phone-homed
 * here; they'd need a native crash SDK (e.g. Sentry) if ever required.
 */
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import { File, Paths } from 'expo-file-system';
import AsyncStorage from '@react-native-async-storage/async-storage';

const API_BASE = `${process.env.EXPO_PUBLIC_API_SCHEME || 'https'}://${process.env.EXPO_PUBLIC_DOMAIN}/api`;
const CRASH_QUEUE_KEY = 'shotgun.crash-reports.v2';
const CRASH_JOURNAL_FILE = 'shotgun-crash-reports-v2.json';
const MAX_QUEUED_REPORTS = 10;

// Client-side throttle: never send more than this many reports per session
// (a render crash loop could otherwise hammer the endpoint).
const MAX_REPORTS_PER_SESSION = 10;
let reportsSent = 0;
// Dedupe identical back-to-back errors within a short window.
let lastKey = '';
let lastKeyAt = 0;
const DEDUPE_WINDOW_MS = 30_000;

type CrashReport = {
  id: string;
  message: string;
  stack?: string;
  isFatal: boolean;
  source: string;
  platform: string;
  osVersion: string;
  appVersion: string;
  extra?: string;
};

const sendsInFlight = new Map<string, Promise<boolean>>();

function appVersion(): string {
  try {
    return (
      Constants.expoConfig?.version ??
      (Constants as any).manifest2?.extra?.expoClient?.version ??
      'unknown'
    );
  } catch {
    return 'unknown';
  }
}

function newReportId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}

function isCrashReport(value: unknown): value is CrashReport {
  return Boolean(
    value &&
      typeof value === 'object' &&
      typeof (value as CrashReport).id === 'string' &&
      typeof (value as CrashReport).message === 'string',
  );
}

function parseQueue(raw: string | null): CrashReport[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter(isCrashReport).slice(-MAX_QUEUED_REPORTS)
      : [];
  } catch {
    return [];
  }
}

function journalFile(): File | null {
  try {
    if (Platform.OS === 'web') return null;
    return new File(Paths.document, CRASH_JOURNAL_FILE);
  } catch {
    return null;
  }
}

function readJournalQueueSync(): CrashReport[] {
  try {
    const file = journalFile();
    return file ? parseQueue(file.textSync()) : [];
  } catch {
    return [];
  }
}

async function readJournalQueue(): Promise<CrashReport[]> {
  try {
    const file = journalFile();
    return file ? parseQueue(await file.text()) : [];
  } catch {
    return [];
  }
}

let queuedReports: CrashReport[] = [];
let journalHydrated = false;

function writeJournalQueue(queue: CrashReport[]): boolean {
  try {
    const file = journalFile();
    if (!file) return false;
    if (queue.length === 0) {
      if (file.exists) file.delete();
    } else {
      file.write(JSON.stringify(queue.slice(-MAX_QUEUED_REPORTS)));
    }
    return true;
  } catch {
    return false;
  }
}

function writeAsyncQueue(queue: CrashReport[]): Promise<boolean> {
  try {
    const write =
      queue.length === 0
        ? AsyncStorage.removeItem(CRASH_QUEUE_KEY)
        : AsyncStorage.setItem(CRASH_QUEUE_KEY, JSON.stringify(queue));
    return write.then(
      () => true,
      () => false,
    );
  } catch {
    return Promise.resolve(false);
  }
}

function mergeQueues(...queues: CrashReport[][]): CrashReport[] {
  const merged = new Map<string, CrashReport>();
  for (const queue of queues) {
    for (const report of queue) merged.set(report.id, report);
  }
  return [...merged.values()].slice(-MAX_QUEUED_REPORTS);
}

function persistReport(report: CrashReport): Promise<boolean> {
  if (!journalHydrated) {
    // Startup hydration is asynchronous. If a fatal error beats it, recover
    // the prior journal synchronously here, when the app is already crashing,
    // so a partially filled queue is never overwritten.
    queuedReports = mergeQueues(readJournalQueueSync(), queuedReports);
    journalHydrated = true;
  }
  queuedReports = mergeQueues(queuedReports, [report]);
  // The synchronous journal is the fatal-path durability boundary. Its exact
  // bounded snapshot also lets AsyncStorage be written without an async read.
  const journalPersisted = writeJournalQueue(queuedReports);
  const asyncWrite = writeAsyncQueue(queuedReports);
  return asyncWrite.then((asyncPersisted) => journalPersisted || asyncPersisted);
}

async function removeReports(ids: ReadonlySet<string>): Promise<void> {
  try {
    queuedReports = queuedReports.filter((report) => !ids.has(report.id));
    writeJournalQueue(queuedReports);
    await writeAsyncQueue(queuedReports);
  } catch {
    // A successful report may be retried next launch; duplicates beat loss.
  }
}

function sendReport(report: CrashReport): Promise<boolean> {
  const existing = sendsInFlight.get(report.id);
  if (existing) return existing;

  const request = (async () => {
    try {
      const { id: _queueId, ...payload } = report;
      const response = await fetch(`${API_BASE}/client-crash`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      return response.ok;
    } catch {
      return false;
    }
  })();
  sendsInFlight.set(report.id, request);
  void request.then(() => {
    if (sendsInFlight.get(report.id) === request) {
      sendsInFlight.delete(report.id);
    }
  });
  return request;
}

async function flushQueuedReports(): Promise<void> {
  try {
    const [storedRaw, journal] = await Promise.all([
      AsyncStorage.getItem(CRASH_QUEUE_KEY),
      readJournalQueue(),
    ]);
    queuedReports = mergeQueues(parseQueue(storedRaw), journal, queuedReports);
    journalHydrated = true;
    writeJournalQueue(queuedReports);
    await writeAsyncQueue(queuedReports);
    const queue = [...queuedReports];
    if (queue.length === 0) return;
    const results = await Promise.all(
      queue.map(async (report) => ({
        id: report.id,
        sent: await sendReport(report),
      })),
    );
    const sentIds = new Set(
      results.filter((result) => result.sent).map((result) => result.id),
    );
    if (sentIds.size > 0) await removeReports(sentIds);
  } catch {
    // A malformed queue or unavailable storage must not affect startup.
  }
}

export function reportCrash(
  error: unknown,
  opts: { isFatal?: boolean; source?: string; extra?: string } = {},
): void {
  try {
    if (reportsSent >= MAX_REPORTS_PER_SESSION) return;
    const err = error instanceof Error ? error : new Error(String(error));
    const message = err.message || 'Unknown error';
    const key = `${message}|${opts.source ?? ''}`;
    const now = Date.now();
    if (key === lastKey && now - lastKeyAt < DEDUPE_WINDOW_MS) return;
    lastKey = key;
    lastKeyAt = now;
    reportsSent += 1;

    const report: CrashReport = {
      id: newReportId(),
      message: message.slice(0, 2000),
      stack: typeof err.stack === 'string' ? err.stack.slice(0, 20000) : undefined,
      isFatal: opts.isFatal ?? true,
      source: opts.source ?? 'unknown',
      platform: `${Platform.OS} ${Platform.Version ?? ''}`.trim(),
      osVersion: String(Platform.Version ?? ''),
      appVersion: appVersion(),
      extra: opts.extra,
    };

    // Persist before starting the network request. A fatal handler may end the
    // JS runtime at any moment, so the retry copy must reach storage first.
    void persistReport(report)
      .then(async (persisted) => {
        if (!persisted) return;
        if (await sendReport(report)) {
          await removeReports(new Set([report.id]));
        }
      })
      .catch(() => {});
  } catch {
    // Never let crash reporting crash the app.
  }
}

let installed = false;

/**
 * Installs a global JS error handler that phones home, then delegates to the
 * previously-installed handler so default behavior (redbox in dev, crash
 * dialog in release) is preserved.
 */
export function installCrashReporter(): void {
  if (installed) return;
  installed = true;
  try {
    // Retry prior launch failures without delaying startup.
    void flushQueuedReports();
    const errorUtils = (globalThis as any).ErrorUtils;
    if (!errorUtils?.setGlobalHandler) return; // e.g. web
    const previousHandler = errorUtils.getGlobalHandler?.();
    errorUtils.setGlobalHandler((error: unknown, isFatal?: boolean) => {
      reportCrash(error, { isFatal: isFatal ?? true, source: 'global-handler' });
      try {
        previousHandler?.(error, isFatal);
      } catch {
        // Never re-crash from the previous handler.
      }
    });
  } catch {
    // Never let installation break startup.
  }
}
