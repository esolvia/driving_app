/**
 * Crash-reporter safety regression tests.
 *
 * The parent test is discovered by the normal tests/*.test.ts command, then
 * re-runs this same file with Node's experimental module mocks enabled. The
 * parent verifies the named behavioral test ran, rather than merely accepting
 * any passing child process.
 */
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const CHILD_ENV = 'CRASH_REPORTER_SAFETY_MOCK_CHILD';
const childTestName =
  'crash reporting contains network failures, throttles sends, and chains handlers';
const target = fileURLToPath(import.meta.url);
const testDir = dirname(target);

if (process.env[CHILD_ENV] !== '1') {
  test('crash-reporter safety cases run with supported module mocks', () => {
    const childEnv = Object.fromEntries(
      Object.entries(process.env).filter(
        ([key]) => !key.startsWith('NODE_TEST'),
      ),
    ) as NodeJS.ProcessEnv;
    childEnv[CHILD_ENV] = '1';
    const result = spawnSync(
      process.execPath,
      ['--experimental-test-module-mocks', '--import', 'tsx', '--test', target],
      {
        cwd: dirname(testDir),
        encoding: 'utf8',
        timeout: 30_000,
        env: childEnv,
      },
    );
    const output = `${result.stdout}\n${result.stderr}`;
    assert.equal(
      result.status,
      0,
      `mocked crash-reporter safety test failed (exit ${result.status}):\n${output}`,
    );
    assert.match(
      output,
      new RegExp(childTestName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
      `expected the named safety test to execute:\n${output}`,
    );
    assert.match(output, /# fail 0|fail 0/, `expected zero failures:\n${output}`);
  });
} else {
  const store = new Map<string, string>();
  let journalRaw: string | null = null;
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
      store.set(key, value);
      events.push(`async:${messages(value).at(-1) ?? 'empty'}`);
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
    url.searchParams.set('safety-launch', String(launch));
    return import(url.href) as Promise<ReporterModule>;
  }

  async function waitFor(check: () => boolean, message: string): Promise<void> {
    const deadline = Date.now() + 2_000;
    while (!check()) {
      if (Date.now() >= deadline) assert.fail(message);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }

  function resetStorage(): void {
    store.clear();
    journalRaw = null;
    events.length = 0;
  }

  test(childTestName, async () => {
    resetStorage();
    delete (globalThis as any).ErrorUtils;
    const noErrorUtils = await loadReporter(1);
    assert.doesNotThrow(
      () => noErrorUtils.installCrashReporter(),
      'web without ErrorUtils must not fail startup',
    );

    let fetchAttempts = 0;
    globalThis.fetch = (() => {
      fetchAttempts += 1;
      throw new Error('synchronous network failure');
    }) as typeof fetch;
    const brokenNetwork = await loadReporter(2);
    assert.doesNotThrow(() => {
      brokenNetwork.reportCrash('a non-Error crash value', {
        source: 'sync-fetch',
      });
    });
    await waitFor(
      () =>
        fetchAttempts === 1 &&
        messages(journalRaw).includes('a non-Error crash value'),
      'a synchronous fetch failure must be swallowed after persistence',
    );

    globalThis.fetch = (async () => {
      fetchAttempts += 1;
      throw { reason: 'rejected network request' };
    }) as typeof fetch;
    assert.doesNotThrow(() => {
      brokenNetwork.reportCrash({ nonError: true }, {
        source: 'rejected-fetch',
      });
    });
    await waitFor(
      () => fetchAttempts === 2 && messages(journalRaw).includes('[object Object]'),
      'a rejected fetch and object error value must both be swallowed',
    );

    resetStorage();
    let dedupeAttempts = 0;
    globalThis.fetch = (async () => {
      dedupeAttempts += 1;
      return { ok: false } as Response;
    }) as typeof fetch;
    const originalNow = Date.now;
    let now = 1_000_000;
    Date.now = () => now;
    try {
      const dedupeReporter = await loadReporter(3);
      dedupeReporter.reportCrash(new Error('same crash'), { source: 'dedupe' });
      dedupeReporter.reportCrash(new Error('same crash'), { source: 'dedupe' });
      await waitFor(
        () => dedupeAttempts === 1,
        'an identical report inside the dedupe window must send once',
      );
      now += 30_000;
      dedupeReporter.reportCrash(new Error('same crash'), { source: 'dedupe' });
      await waitFor(
        () => dedupeAttempts === 2,
        'the same report at the 30 second boundary must send again',
      );
    } finally {
      Date.now = originalNow;
    }

    resetStorage();
    let cappedAttempts = 0;
    globalThis.fetch = (async () => {
      cappedAttempts += 1;
      return { ok: false } as Response;
    }) as typeof fetch;
    const cappedReporter = await loadReporter(4);
    for (let index = 0; index < 11; index += 1) {
      cappedReporter.reportCrash(new Error(`session cap ${index}`), {
        source: `session-cap-${index}`,
      });
    }
    await waitFor(
      () => cappedAttempts === 10,
      'only ten reports may be sent in one session',
    );
    assert.equal(
      messages(journalRaw).length,
      10,
      'the capped session should retain ten queued reports',
    );

    resetStorage();
    let installedHandler:
      | ((error: unknown, isFatal?: boolean) => void)
      | null = null;
    (globalThis as any).ErrorUtils = {
      getGlobalHandler: () => () => {
        events.push('previous-handler');
        throw new Error('broken previous handler');
      },
      setGlobalHandler: (handler: (error: unknown, isFatal?: boolean) => void) => {
        installedHandler = handler;
      },
    };
    globalThis.fetch = (async () => {
      events.push('fetch');
      return { ok: false } as Response;
    }) as typeof fetch;
    const chainedReporter = await loadReporter(5);
    chainedReporter.installCrashReporter();
    assert.ok(
      installedHandler,
      'the global handler should be installed when ErrorUtils exists',
    );
    assert.doesNotThrow(
      () =>
        (installedHandler as (error: unknown, isFatal?: boolean) => void)(
          new Error('chained handler crash'),
          true,
        ),
      'a throwing previous handler must not re-crash the app',
    );
    await waitFor(
      () => events.includes('fetch'),
      'the global crash should phone home',
    );
    assert.ok(
      events.indexOf('async:chained handler crash') <
        events.indexOf('previous-handler'),
      'the previous handler must run after crash persistence begins',
    );
    assert.ok(
      events.indexOf('previous-handler') < events.indexOf('fetch'),
      'phone-home must continue safely after the previous handler is called',
    );
  });
}