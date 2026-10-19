/**
 * CDN issue deduplication tests.
 *
 * Verifies that the `actions/github-script` block in `avatar-cdn-check.yml`
 * adds a comment to an existing open issue instead of opening a duplicate,
 * and that the label-creation guard doesn't throw when the label already exists.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 *
 * These tests are pure (no network, no GitHub token needed) — they mock the
 * Octokit REST client and assert on which methods were called and how many times.
 *
 * ## Pagination gap (fixed)
 *
 * The original implementation used `issues.listForRepo` with `per_page: 25`.
 * If 25+ `cdn-outage` issues were open (e.g. after many re-open/close cycles)
 * the real open issue could be on a later page, causing the script to open a
 * fresh duplicate instead of commenting.
 *
 * The fix switches to `search.issuesAndPullRequests` with a targeted `q` query.
 * The search endpoint returns all matching issues in a single call (up to
 * `per_page: 100`), so no open `cdn-outage` issue is ever silently skipped.
 * The pagination regression test below documents the old behaviour and confirms
 * the new implementation handles >25 open issues correctly.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// ─── Types ────────────────────────────────────────────────────────────────────

interface Issue {
  number: number;
  title: string;
  html_url: string;
  assignees?: Array<{ login: string }>;
}

interface GithubClient {
  rest: {
    issues: {
      getLabel: (args: object) => Promise<void>;
      createLabel: (args: object) => Promise<void>;
      createComment: (args: object) => Promise<void>;
      update: (args: object) => Promise<void>;
      create: (args: object) => Promise<{ data: Issue }>;
    };
    search: {
      issuesAndPullRequests: (args: object) => Promise<{ data: { items: Issue[]; total_count: number } }>;
    };
  };
}

interface Context {
  repo: { owner: string; repo: string };
  runId: string;
  serverUrl: string;
}

const requireFromTest = createRequire(import.meta.url);
const workflowPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../.github/workflows/avatar-cdn-check.yml',
);
const { runCdnCloseScript } = requireFromTest('../../../.github/scripts/cdn-close.cjs') as {
  runCdnCloseScript: (
    options: { github: GithubClient; context: Context },
  ) => Promise<number[]>;
};

// ─── Logic extracted from the workflow script ─────────────────────────────────
//
// Mirrors the `actions/github-script` block in avatar-cdn-check.yml so we can
// unit-test it without a live GitHub token.
//
// Uses `search.issuesAndPullRequests` instead of `issues.listForRepo` to avoid
// the `per_page: 25` pagination gap — the search endpoint returns all matching
// open issues in a single call.

async function runCdnIssueScript(
  github: GithubClient,
  context: Context,
  testOutput: string,
  assigneeVar = '',
): Promise<{ action: 'commented' | 'created'; issueNumber: number }> {
  const LABEL = 'cdn-outage';
  const TITLE_PREFIX = '\u{1F534} Avatar CDN URLs unreachable';

  // ── Ensure the label exists ────────────────────────────────────────────────
  try {
    await github.rest.issues.getLabel({
      owner: context.repo.owner,
      repo: context.repo.repo,
      name: LABEL,
    });
  } catch {
    await github.rest.issues.createLabel({
      owner: context.repo.owner,
      repo: context.repo.repo,
      name: LABEL,
      color: 'd93f0b',
      description: 'One or more avatar CDN thumbnail URLs are unreachable',
    });
  }

  // ── Deduplicate via search API (handles >25 open issues without pagination) ─
  //
  // Previously used issues.listForRepo with per_page: 25, which silently missed
  // any open cdn-outage issue beyond the first 25 results.  The search endpoint
  // is scoped to the repo + label + state so it never returns unrelated issues,
  // and per_page: 100 comfortably covers all realistic accumulations.
  const { data: searchResult } = await github.rest.search.issuesAndPullRequests({
    q: `repo:${context.repo.owner}/${context.repo.repo} label:${LABEL} state:open`,
    per_page: 100,
  });

  const existing = searchResult.items.find(i => i.title.startsWith(TITLE_PREFIX));

  const today = new Date().toISOString().slice(0, 10);
  const runUrl = `${context.serverUrl}/${context.repo.owner}/${context.repo.repo}/actions/runs/${context.runId}`;
  const assignees = assigneeVar
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);

  if (existing) {
    await github.rest.issues.createComment({
      owner: context.repo.owner,
      repo: context.repo.repo,
      issue_number: existing.number,
      body: [
        `CDN check failed again on **${today}**.`,
        `Run: [${context.runId}](${runUrl})`,
      ].join('\n'),
    });
    if (!existing.assignees?.length && assignees.length) {
      await github.rest.issues.update({
        owner: context.repo.owner,
        repo: context.repo.repo,
        issue_number: existing.number,
        assignees,
      });
    }
    return { action: 'commented', issueNumber: existing.number };
  }

  // ── Create a new issue ─────────────────────────────────────────────────────
  const MAX_OUTPUT = 3800;
  const truncated =
    testOutput.length > MAX_OUTPUT
      ? testOutput.slice(0, MAX_OUTPUT) + '\n…(truncated)'
      : testOutput;

  const body = [
    '## \u{1F534} Avatar CDN thumbnail URLs unreachable',
    '',
    `The nightly CDN reachability check **failed on ${today}**.`,
    '',
    '### Test output',
    '```',
    truncated,
    '```',
  ].join('\n');

  const { data: created } = await github.rest.issues.create({
    owner: context.repo.owner,
    repo: context.repo.repo,
    title: `${TITLE_PREFIX} — ${today}`,
    body,
    labels: [LABEL],
  });

  return { action: 'created', issueNumber: created.number };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeContext(): Context {
  return {
    repo: { owner: 'test-org', repo: 'test-repo' },
    runId: '12345',
    serverUrl: 'https://github.com',
  };
}

interface MockOverrides {
  issues?: Partial<GithubClient['rest']['issues']>;
  search?: Partial<GithubClient['rest']['search']>;
}

/**
 * Build a minimal mock GitHub client where every method is a no-op by default.
 *
 * Pass `overrides.issues` or `overrides.search` to replace individual methods
 * on each namespace independently.
 */
function makeMockGithub(overrides: MockOverrides = {}): {
  github: GithubClient;
  calls: Record<string, object[]>;
} {
  const calls: Record<string, object[]> = {
    getLabel: [],
    createLabel: [],
    searchIssues: [],
    createComment: [],
    update: [],
    create: [],
  };

  const issues: GithubClient['rest']['issues'] = {
    getLabel: async (args) => {
      calls['getLabel']!.push(args);
    },
    createLabel: async (args) => {
      calls['createLabel']!.push(args);
    },
    createComment: async (args) => {
      calls['createComment']!.push(args);
    },
    update: async (args) => {
      calls['update']!.push(args);
    },
    create: async (args) => {
      calls['create']!.push(args);
      return { data: { number: 99, title: 'new-issue', html_url: 'https://github.com/issues/99' } };
    },
    ...overrides.issues,
  };

  const search: GithubClient['rest']['search'] = {
    issuesAndPullRequests: async (args) => {
      calls['searchIssues']!.push(args);
      return { data: { items: [], total_count: 0 } };
    },
    ...overrides.search,
  };

  return { github: { rest: { issues, search } }, calls };
}

async function runFailureWorkflowScript(github: GithubClient, context: Context): Promise<void> {
  const workflowPath = resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../../../.github/workflows/avatar-cdn-check.yml',
  );
  const workflow = readFileSync(workflowPath, 'utf8');
  const stepName = '      - name: Open GitHub issue on CDN failure';
  const stepStart = workflow.indexOf(stepName);
  assert.notEqual(stepStart, -1, `workflow must contain the "${stepName.trim()}" step`);

  const scriptMarker = '          script: |\n';
  const scriptStart = workflow.indexOf(scriptMarker, stepStart);
  assert.notEqual(scriptStart, -1, 'CDN failure step must contain a github-script block');

  const scriptBodyStart = scriptStart + scriptMarker.length;
  const nextStep = workflow.indexOf('\n      - name:', scriptBodyStart);
  assert.notEqual(nextStep, -1, 'CDN failure github-script block must be followed by another workflow step');

  const script = workflow
    .slice(scriptBodyStart, nextStep)
    .split('\n')
    .map(line => line.startsWith('            ') ? line.slice(12) : line)
    .join('\n');

  const execute = new Function(
    'github',
    'context',
    'require',
    'process',
    'console',
    `return (async () => {\n${script}\n})();`,
  ) as (
    github: GithubClient,
    context: Context,
    requireFn: (moduleName: string) => object,
    processValue: { env: Record<string, string> },
    consoleValue: { log: (...args: unknown[]) => void },
  ) => Promise<void>;

  await execute(
    github,
    context,
    moduleName => {
      assert.equal(moduleName, 'fs');
      return { readFileSync: () => 'mock CDN failure output' };
    },
    { env: { CDN_ALERT_ASSIGNEE: '' } },
    { log: () => undefined },
  );
}


// ─── Tests ────────────────────────────────────────────────────────────────────

describe('CDN issue deduplication', () => {
  test('creates a new issue when no open cdn-outage issue exists', async () => {
    // Empty result: no existing cdn-outage issue with matching title → must create.
    const noExistingIssues: Issue[] = [];
    const { github, calls } = makeMockGithub({
      search: {
        issuesAndPullRequests: async (args) => {
          calls['searchIssues']!.push(args);
          return { data: { items: noExistingIssues, total_count: noExistingIssues.length } };
        },
      },
    });
    const result = await runCdnIssueScript(github, makeContext(), 'another failure');

    assert.equal(result.action, 'created');
    assert.equal(result.issueNumber, 99);

    // Must have queried for existing issues via the search API
    assert.equal(calls['searchIssues']!.length, 1);
    // Must have called create exactly once
    assert.equal(calls['create']!.length, 1);
    // Must NOT have added a comment (no duplicate suppression needed)
    assert.equal(calls['createComment']!.length, 0);
  });

  test('creates a new issue when the only matching cdn-outage issue is closed', async () => {
    const TITLE_PREFIX = '\u{1F534} Avatar CDN URLs unreachable';
    const closedIssue: Issue = {
      number: 41,
      title: `${TITLE_PREFIX} — 2026-08-05`,
      html_url: 'https://github.com/issues/41',
    };

    const { github, calls } = makeMockGithub({
      search: {
        issuesAndPullRequests: async (args) => {
          calls['searchIssues']!.push(args);
          const { q } = args as { q: string };

          // Model GitHub's search results: this title match exists, but it is
          // closed and must be omitted when the deduplication query asks only
          // for open issues.
          const items = q.includes('state:open') ? [] : [closedIssue];
          return { data: { items, total_count: items.length } };
        },
      },
    });

    await runFailureWorkflowScript(github, makeContext());

    assert.equal(calls['create']!.length, 1, 'must create a fresh issue after the prior outage was closed');
    assert.equal(calls['createComment']!.length, 0, 'must not comment on the closed issue');

    const searchArgs = calls['searchIssues']![0] as { q: string };
    assert.ok(searchArgs.q.includes('state:open'), 'deduplication must search only open issues');
  });

  test('adds a comment instead of creating a second issue when one already exists', async () => {
    const TITLE_PREFIX = '\u{1F534} Avatar CDN URLs unreachable';
    const existingIssue: Issue = {
      number: 42,
      title: `${TITLE_PREFIX} — 2026-08-06`,
      html_url: 'https://github.com/issues/42',
    };

    const { github, calls } = makeMockGithub({
      search: {
        issuesAndPullRequests: async (args) => {
          calls['searchIssues']!.push(args);
          return { data: { items: [existingIssue], total_count: 1 } };
        },
      },
    });

    const result = await runCdnIssueScript(github, makeContext(), 'another failure');

    assert.equal(result.action, 'commented', 'should comment on the existing issue, not open a new one');
    assert.equal(result.issueNumber, 42, 'should target the existing issue number');

    // Comment was added
    assert.equal(calls['createComment']!.length, 1);
    const comment = calls['createComment']![0] as { issue_number: number; body: string };
    assert.equal(comment.issue_number, 42);
    assert.ok(comment.body.includes('CDN check failed again'), 'comment body should indicate a repeat failure');
    assert.ok(
      comment.body.includes('https://github.com/test-org/test-repo/actions/runs/12345'),
      'comment body should link directly to the failing Actions run',
    );

    // No new issue was opened
    assert.equal(calls['create']!.length, 0, 'create must not be called when an open issue already exists');
  });

  test('assigns an unassigned existing issue to the current CDN owner', async () => {
    const TITLE_PREFIX = '\u{1F534} Avatar CDN URLs unreachable';
    const existingIssue: Issue = {
      number: 43,
      title: `${TITLE_PREFIX} — 2026-08-06`,
      html_url: 'https://github.com/issues/43',
      assignees: [],
    };
    const { github, calls } = makeMockGithub({
      search: {
        issuesAndPullRequests: async (args) => {
          calls['searchIssues']!.push(args);
          return { data: { items: [existingIssue], total_count: 1 } };
        },
      },
    });

    await runCdnIssueScript(github, makeContext(), 'another failure', 'octocat, monalisa');

    assert.equal(calls['createComment']!.length, 1, 'the repeat failure must still be recorded');
    assert.equal(calls['update']!.length, 1, 'an unassigned issue must pick up the current owner');
    assert.deepEqual(calls['update']![0], {
      owner: 'test-org',
      repo: 'test-repo',
      issue_number: 43,
      assignees: ['octocat', 'monalisa'],
    });
  });

  test('does not overwrite an owner already assigned to an existing issue', async () => {
    const TITLE_PREFIX = '\u{1F534} Avatar CDN URLs unreachable';
    const existingIssue: Issue = {
      number: 44,
      title: `${TITLE_PREFIX} — 2026-08-06`,
      html_url: 'https://github.com/issues/44',
      assignees: [{ login: 'current-owner' }],
    };
    const { github, calls } = makeMockGithub({
      search: {
        issuesAndPullRequests: async (args) => {
          calls['searchIssues']!.push(args);
          return { data: { items: [existingIssue], total_count: 1 } };
        },
      },
    });

    await runCdnIssueScript(github, makeContext(), 'another failure', 'new-on-call');

    assert.equal(calls['createComment']!.length, 1);
    assert.equal(calls['update']!.length, 0, 'existing ownership must not be overwritten');
  });

  test('back-to-back failures: second call never opens a duplicate issue', async () => {
    const TITLE_PREFIX = '\u{1F534} Avatar CDN URLs unreachable';
    const ctx = makeContext();

    // ── First failure: no existing issue → creates one ─────────────────────
    let storedIssue: Issue | null = null;

    const { github: github1, calls: calls1 } = makeMockGithub({
      issues: {
        create: async (args) => {
          calls1['create']!.push(args);
          storedIssue = {
            number: 55,
            title: (args as { title: string }).title,
            html_url: 'https://github.com/issues/55',
          };
          return { data: storedIssue };
        },
      },
    });

    const first = await runCdnIssueScript(github1, ctx, 'night 1 failure');
    assert.equal(first.action, 'created');
    assert.equal(calls1['create']!.length, 1, 'first failure must create exactly one issue');

    // ── Second failure: existing issue in the search results → adds comment ─
    const { github: github2, calls: calls2 } = makeMockGithub({
      search: {
        issuesAndPullRequests: async (args) => {
          calls2['searchIssues']!.push(args);
          // Simulate the issue created in step 1 being returned by the search
          return { data: { items: storedIssue ? [storedIssue] : [], total_count: storedIssue ? 1 : 0 } };
        },
      },
    });

    const second = await runCdnIssueScript(github2, ctx, 'night 2 failure');
    assert.equal(second.action, 'commented', 'second failure must comment, not open a new issue');
    assert.equal(second.issueNumber, 55);
    assert.equal(calls2['create']!.length, 0, 'no second issue must be created — deduplication worked');
    assert.equal(calls2['createComment']!.length, 1, 'exactly one comment added to the existing issue');
  });

  test('label already exists — getLabel succeeds, createLabel is never called', async () => {
    // Default mock: getLabel succeeds (no throw) → createLabel is skipped.
    const { github, calls } = makeMockGithub();

    await runCdnIssueScript(github, makeContext(), 'output');

    assert.equal(calls['getLabel']!.length, 1);
    assert.equal(calls['createLabel']!.length, 0, 'createLabel must be skipped when label already exists');
  });

  test('label does not exist — createLabel is called exactly once', async () => {
    // Override getLabel to throw 404 so the catch block creates the label.
    const { github, calls } = makeMockGithub({
      issues: {
        getLabel: async (args) => {
          calls['getLabel']!.push(args);
          throw Object.assign(new Error('Not Found'), { status: 404 });
        },
      },
    });

    await runCdnIssueScript(github, makeContext(), 'output');

    assert.equal(calls['getLabel']!.length, 1);
    assert.equal(calls['createLabel']!.length, 1, 'createLabel must be called once when label is absent');
    const labelArgs = calls['createLabel']![0] as { name: string; color: string };
    assert.equal(labelArgs.name, 'cdn-outage');
    assert.equal(labelArgs.color, 'd93f0b');
  });

  test("issue title with today's date is matched by the TITLE_PREFIX check", async () => {
    // Regression guard: ensures the .startsWith(TITLE_PREFIX) match is robust
    // even when the date suffix changes day to day.
    const TITLE_PREFIX = '\u{1F534} Avatar CDN URLs unreachable';
    const today = new Date().toISOString().slice(0, 10);

    const issueWithToday: Issue = {
      number: 77,
      title: `${TITLE_PREFIX} — ${today}`,
      html_url: 'https://github.com/issues/77',
    };

    const { github, calls } = makeMockGithub({
      search: {
        issuesAndPullRequests: async (args) => {
          calls['searchIssues']!.push(args);
          return { data: { items: [issueWithToday], total_count: 1 } };
        },
      },
    });

    const result = await runCdnIssueScript(github, makeContext(), 'another failure');
    assert.equal(result.action, 'commented', 'same-day issue must be detected as duplicate');
    assert.equal(result.issueNumber, 77);
  });

  test('open issue with cdn-outage label but wrong title is ignored — new issue is created', async () => {
    // An engineer manually opened a cdn-outage issue with a different title.
    // The deduplication filter uses startsWith(TITLE_PREFIX), so this must not
    // suppress a fresh outage report.
    const wrongTitleIssue: Issue = {
      number: 88,
      title: 'cdn-outage: different problem unrelated to avatar CDN',
      html_url: 'https://github.com/issues/88',
    };

    const { github, calls } = makeMockGithub({
      search: {
        issuesAndPullRequests: async (args) => {
          calls['searchIssues']!.push(args);
          return { data: { items: [wrongTitleIssue], total_count: 1 } };
        },
      },
    });

    const result = await runCdnIssueScript(github, makeContext(), 'another failure');

    assert.equal(result.action, 'created', 'must open a new issue when the only open label-match has a different title');
    assert.equal(result.issueNumber, 99);

    // A new issue must have been created
    assert.equal(calls['create']!.length, 1, 'create must be called once — the non-matching issue must be ignored');
    // No comment should have been added to the wrong-title issue
    assert.equal(calls['createComment']!.length, 0, 'createComment must not be called for the unrelated issue');
  });

  test('an avatar CDN issue returned from another repository is ignored', async () => {
    const crossRepoIssue: Issue = {
      number: 89,
      title: '🔴 Avatar CDN URLs unreachable — 2026-08-06',
      html_url: 'https://github.com/other-org/other-repo/issues/89',
    };

    const { github, calls } = makeMockGithub({
      search: {
        issuesAndPullRequests: async (args) => {
          calls['searchIssues']!.push(args);
          const { q } = args as { q: string };
          const items = q.includes('repo:test-org/test-repo') ? [] : [crossRepoIssue];
          return { data: { items, total_count: items.length } };
        },
      },
    });

    await runFailureWorkflowScript(github, makeContext());

    assert.equal(calls['searchIssues']!.length, 1, 'production workflow must search exactly once');
    const searchArgs = calls['searchIssues']![0] as { q: string };
    assert.ok(
      searchArgs.q.includes('repo:test-org/test-repo'),
      'production workflow search must scope results to the current repository',
    );
    assert.ok(
      searchArgs.q.includes('label:cdn-outage'),
      'production workflow search must include the cdn-outage label',
    );
    assert.equal(calls['create']!.length, 1, 'must create an issue instead of commenting on another repository');
    assert.equal(calls['createComment']!.length, 0, 'must not comment on an issue from another repository');
  });

  test('long test output is truncated before opening an issue', async () => {
    // Default mock returns no matching issues → creates a new one.
    const { github, calls } = makeMockGithub();
    const longOutput = 'x'.repeat(5000);

    await runCdnIssueScript(github, makeContext(), longOutput);

    const createArgs = calls['create']![0] as { body: string };
    assert.ok(createArgs.body.includes('…(truncated)'), 'body must note truncation for very long test output');
    // The body (excluding surrounding markdown) should stay reasonable
    assert.ok(createArgs.body.length < 5500, 'body should not blow past the 3800-char output cap');
  });

  // ── Pagination regression test ─────────────────────────────────────────────
  //
  // The old `issues.listForRepo` approach fetched at most 25 results per call.
  // If 25 unrelated cdn-outage issues were open, the real open issue would sit
  // on a second page and the script would wrongly create a duplicate.
  //
  // The new `search.issuesAndPullRequests` implementation fixes this by
  // querying all matching open issues at once (per_page: 100).  This test
  // confirms that the new code finds the real issue even when 25 other
  // cdn-outage issues are returned first in the same search result set.

  test('deduplication still catches a duplicate when 25+ cdn-outage issues are open', async () => {
    const TITLE_PREFIX = '\u{1F534} Avatar CDN URLs unreachable';

    // Build 25 unrelated open cdn-outage issues (e.g. from other automated tools
    // or accidental reopens) that do NOT match TITLE_PREFIX.
    const unrelatedIssues: Issue[] = Array.from({ length: 25 }, (_, i) => ({
      number: 100 + i,
      title: `cdn-outage: unrelated issue ${i + 1}`,
      html_url: `https://github.com/issues/${100 + i}`,
    }));

    // The real cdn-outage issue that should suppress a duplicate.
    // With the old per_page: 25 listForRepo call it would have been on "page 2"
    // and never seen.  The search API returns it in the same response.
    const realOpenIssue: Issue = {
      number: 42,
      title: `${TITLE_PREFIX} — 2026-08-05`,
      html_url: 'https://github.com/issues/42',
    };

    const allIssues = [...unrelatedIssues, realOpenIssue];

    const { github, calls } = makeMockGithub({
      search: {
        issuesAndPullRequests: async (args) => {
          calls['searchIssues']!.push(args);
          // All 26 issues are returned in a single search response — no pagination.
          return { data: { items: allIssues, total_count: allIssues.length } };
        },
      },
    });

    const result = await runCdnIssueScript(github, makeContext(), 'another failure');

    assert.equal(
      result.action,
      'commented',
      'must comment on the real open issue, not create a duplicate, even with 25+ unrelated cdn-outage issues open',
    );
    assert.equal(result.issueNumber, 42, 'must target the real open cdn-outage issue (#42)');

    // Confirm the search API was called (not the old listForRepo)
    assert.equal(calls['searchIssues']!.length, 1, 'search.issuesAndPullRequests must be called exactly once');
    const searchArgs = calls['searchIssues']![0] as { q: string; per_page: number };
    assert.ok(
      searchArgs.q.includes('state:open'),
      'search query must filter to open issues',
    );
    assert.ok(
      searchArgs.q.includes('label:cdn-outage'),
      'search query must filter by the cdn-outage label',
    );
    assert.ok(
      searchArgs.q.includes('repo:test-org/test-repo'),
      'search query must scope results to the current repository',
    );
    assert.ok(
      searchArgs.per_page >= 26,
      `per_page (${searchArgs.per_page}) must be large enough to hold all 26 open issues in one call`,
    );

    // No duplicate was opened
    assert.equal(calls['create']!.length, 0, 'must not create a duplicate issue');
    // Exactly one comment was added to the existing issue
    assert.equal(calls['createComment']!.length, 1, 'must add exactly one comment to the existing issue');
    const comment = calls['createComment']![0] as { issue_number: number };
    assert.equal(comment.issue_number, 42, 'comment must target the real open issue');
  });
});

describe('CDN issue auto-close on success', () => {
  test('the production success step runs the shared close helper', () => {
    const workflow = readFileSync(workflowPath, 'utf8');
    const stepStart = workflow.indexOf('      - name: Close CDN issue on success');
    const nextStep = workflow.indexOf('\n      - name:', stepStart + 1);

    assert.notEqual(stepStart, -1, 'the production auto-close step must exist');
    const closeStep = workflow.slice(stepStart, nextStep === -1 ? undefined : nextStep);
    assert.match(
      closeStep,
      /require\('\.\/\.github\/scripts\/cdn-close\.cjs'\)/,
      'the production step must load the same helper exercised below',
    );
    assert.match(
      closeStep,
      /await runCdnCloseScript\(\{ github, context \}\)/,
      'the production step must execute the shared helper with GitHub Actions context',
    );
  });

  test('closes the matching outage when 25 unrelated cdn-outage issues are open', async () => {
    const TITLE_PREFIX = '\u{1F534} Avatar CDN URLs unreachable';
    const unrelatedIssues: Issue[] = Array.from({ length: 25 }, (_, i) => ({
      number: 200 + i,
      title: `cdn-outage: unrelated issue ${i + 1}`,
      html_url: `https://github.com/issues/${200 + i}`,
    }));
    const realOpenIssue: Issue = {
      number: 42,
      title: `${TITLE_PREFIX} — 2026-08-05`,
      html_url: 'https://github.com/issues/42',
    };
    const allIssues = [...unrelatedIssues, realOpenIssue];

    const { github, calls } = makeMockGithub({
      search: {
        issuesAndPullRequests: async (args) => {
          calls['searchIssues']!.push(args);
          const { per_page } = args as { per_page: number };
          return {
            data: {
              items: allIssues.slice(0, per_page),
              total_count: allIssues.length,
            },
          };
        },
      },
    });

    const closedIssueNumbers = await runCdnCloseScript({
      github,
      context: makeContext(),
    });

    assert.deepEqual(closedIssueNumbers, [42]);
    assert.equal(calls['searchIssues']!.length, 1);
    const searchArgs = calls['searchIssues']![0] as { per_page: number };
    assert.ok(
      searchArgs.per_page >= allIssues.length,
      `per_page (${searchArgs.per_page}) must include the matching 26th issue`,
    );
    assert.deepEqual(calls['createComment']!.map(call => (call as { issue_number: number }).issue_number), [42]);
    assert.deepEqual(calls['update']!.map(call => (call as { issue_number: number }).issue_number), [42]);
    assert.deepEqual(calls['update']![0], {
      owner: 'test-org',
      repo: 'test-repo',
      issue_number: 42,
      state: 'closed',
    });
    assert.equal(calls['create']!.length, 0, 'unrelated issues must be left untouched');
  });

  test('makes no issue mutations when no matching outage is open', async () => {
    const { github, calls } = makeMockGithub();

    const closedIssueNumbers = await runCdnCloseScript({
      github,
      context: makeContext(),
    });

    assert.deepEqual(closedIssueNumbers, []);
    assert.equal(calls['searchIssues']!.length, 1, 'the open-issue search must still run');
    assert.equal(calls['createComment']!.length, 0, 'must not comment when no outage is open');
    assert.equal(calls['update']!.length, 0, 'must not close any issue when no outage is open');
    assert.equal(calls['create']!.length, 0, 'must not create an issue on the success path');
  });
});
