/**
 * Behavioral crash-reporter tests run with Node's module mocks so the real
 * reporter can use controlled React Native, Expo and AsyncStorage surfaces.
 */
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map<string, string>();
let journalRaw: string | null = null;
let releaseFirstJournalRead!: () => void;
const firstJournalReadRelease = new Promise<string>((resolve) => {
  releaseFirstJournalRead = () => resolve('[]');
});
let shouldHoldFirstJournalRead = true;
let releaseFirstWrite!: () => void;
const firstWriteRelease = new Promise<void>((resolve) => {
  releaseFirstWrite = resolve;
});
let shouldHoldFirstWrite = true;
let firstWriteStarted = false;
const events: string[] = [];

function messages(raw: string | null): string[] {
  if (!raw) return [];
  return (JSON.parse(raw) as Array<{ message?: string }>).map(
    (report) => report.message ?? 'unknown',
  );
}

class FakeFile {
  get exists(): boolean {
    return journalRaw !== null;
  }
  textSync(): string {
    if (journalRaw === null) throw new Error('missing journal');
    return journalRaw;
  }
  async text(): Promise<string> {
    if (shouldHoldFirstJournalRead) {
      shouldHoldFirstJournalRead = false;
      return firstJournalReadRelease;
    }
    if (journalRaw === null) throw new Error('missing journal');
    return journalRaw;
  }
  write(value: string): void {
    journalRaw = value;
    events.push(`journal:${messages(value).at(-1) ?? 'empty'}`);
  }
  delete(): void {
    journalRaw = null;
  }
}

const storage = {
  async getItem(key: string): Promise<string | null> {
    return store.get(key) ?? null;
  },
  async setItem(key: string, value: string): Promise<void> {
    events.push(`async:${messages(value).at(-1) ?? 'empty'}`);
    if (shouldHoldFirstWrite) {
      shouldHoldFirstWrite = false;
      firstWriteStarted = true;
      await firstWriteRelease;
    }
    store.set(key, value);
  },
  async removeItem(key: string): Promise<void> {
    store.delete(key);
  },
};

mock.module('react-native', {
  namedExports: {
    Platform: { OS: 'ios', Version: '18.0' },
  },
});

mock.module('expo-constants', {
  defaultExport: {
    expoConfig: { version: '1.0.0' },
  },
});

mock.module('expo-file-system', {
  namedExports: {
    File: FakeFile,
    Paths: { document: {} },
  },
});

mock.module('@react-native-async-storage/async-storage', {
  defaultExport: storage,
});

type ReporterModule = typeof import('../lib/crashReporter');
function loadReporter(launch: number): Promise<ReporterModule> {
  const url = new URL('../lib/crashReporter.ts', import.meta.url);
  url.searchParams.set('launch', String(launch));
  return import(url.href) as Promise<ReporterModule>;
}

const QUEUE_KEY = 'shotgun.crash-reports.v2';

async function waitFor(check: () => boolean, message: string): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (!check()) {
    if (Date.now() >= deadline) assert.fail(message);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

test('persists a crash before sending and retries it during the next startup install', async () => {
  const sentBodies: Array<Record<string, unknown>> = [];
  let networkAvailable = false;
  let installedHandler: ((error: unknown, isFatal?: boolean) => void) | null = null;
  (globalThis as any).ErrorUtils = {
    getGlobalHandler: () => () => {
      events.push('previous-handler');
    },
    setGlobalHandler: (handler: (error: unknown, isFatal?: boolean) => void) => {
      installedHandler = handler;
    },
  };

  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    sentBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return { ok: networkAvailable } as Response;
  }) as typeof fetch;

  const launchOne = await loadReporter(1);
  launchOne.installCrashReporter();
  assert.ok(installedHandler, 'startup should install the global error handler');
  assert.equal(
    sentBodies.length,
    0,
    'install must return without waiting for the stalled journal read',
  );
  releaseFirstJournalRead();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const fatalHandler = installedHandler as unknown as (
    error: unknown,
    isFatal?: boolean,
  ) => void;
  fatalHandler(new Error('cold-start offline crash'), true);

  assert.equal(
    firstWriteStarted,
    true,
    'AsyncStorage.setItem must be invoked before reportCrash returns',
  );
  assert.equal(
    sentBodies.length,
    0,
    'fetch must not start until the retry copy is durably written',
  );
  assert.deepEqual(
    events.slice(-3),
    [
      'journal:cold-start offline crash',
      'async:cold-start offline crash',
      'previous-handler',
    ],
    'the bounded journal and AsyncStorage write must start before fatal delegation',
  );

  launchOne.reportCrash(new Error('second offline crash'), {
    source: 'error-boundary',
  });
  await waitFor(
    () => sentBodies.length === 1 && messages(journalRaw).length === 2,
    'a second failed report should append without replacing the first',
  );
  releaseFirstWrite();
  await waitFor(
    () => sentBodies.length === 2,
    'the initial send should start only after AsyncStorage settles',
  );
  assert.deepEqual(messages(journalRaw), [
    'cold-start offline crash',
    'second offline crash',
  ]);

  networkAvailable = true;
  const launchTwo = await loadReporter(2);
  launchTwo.installCrashReporter();

  await waitFor(
    () =>
      sentBodies.length === 4 &&
      journalRaw === null &&
      !store.has(QUEUE_KEY),
    'the next startup should resend and clear both queued crashes',
  );
  assert.deepEqual(
    sentBodies.slice(2, 4).map((body) => body.message),
    ['cold-start offline crash', 'second offline crash'],
  );

  networkAvailable = false;
  for (let index = 0; index < 10; index += 1) {
    launchTwo.reportCrash(new Error(`queued ${index}`), {
      source: `queued-${index}`,
    });
  }
  await waitFor(
    () => sentBodies.length === 14 && messages(journalRaw).length === 10,
    'ten concurrent failed reports should fill the bounded queue',
  );
  assert.equal(
    (JSON.parse(store.get(QUEUE_KEY) ?? '[]') as unknown[]).length,
    10,
    'the AsyncStorage mirror must also be capped at ten',
  );

  const launchThree = await loadReporter(3);
  launchThree.installCrashReporter();
  await waitFor(
    () => sentBodies.length === 24,
    'the full offline queue should be retried on the next startup',
  );
  launchThree.reportCrash(new Error('newest after full queue'), {
    source: 'overflow',
  });
  await waitFor(
    () => sentBodies.length === 25,
    'the overflow report should attempt delivery after durable persistence',
  );
  assert.equal(
    messages(journalRaw).length,
    10,
    'overflow must evict only the oldest entry and remain capped at ten',
  );
  assert.equal(messages(journalRaw).at(-1), 'newest after full queue');

  networkAvailable = true;
  const launchFour = await loadReporter(4);
  launchFour.installCrashReporter();
  await waitFor(
    () => journalRaw === null && !store.has(QUEUE_KEY),
    'a later online startup should flush and clear the bounded queue',
  );
});