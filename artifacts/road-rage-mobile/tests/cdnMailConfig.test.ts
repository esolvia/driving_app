/**
 * Email alert configuration tests for `avatar-cdn-check.yml`.
 *
 * The "Notify email on failure" step depends on 5 Actions secrets
 * (SMTP_SERVER, SMTP_USERNAME, SMTP_PASSWORD, MAIL_TO, MAIL_FROM).
 * A half-configured set used to silently skip the step, leaving no alert
 * channel at all. The workflow now has a "Check email alert configuration"
 * step that classifies the secrets and warns loudly on partial config.
 *
 * These tests:
 *  1. Mirror the classification logic (all / none / partial) and assert the
 *     right outcome for each combination.
 *  2. Assert structural invariants of the workflow file itself so a future
 *     edit can't silently reintroduce the silent-skip or the 587+secure:true
 *     delivery bug.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile test
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// ─── Classification logic mirrored from the workflow's mail-config step ──────

const SMTP_SECRET_NAMES = [
  'SMTP_SERVER',
  'SMTP_USERNAME',
  'SMTP_PASSWORD',
  'MAIL_TO',
  'MAIL_FROM',
] as const;

type SecretName = (typeof SMTP_SECRET_NAMES)[number];

interface MailConfigResult {
  complete: boolean;
  /** 'active' | 'disabled' (none set) | 'misconfigured' (partial) */
  status: 'active' | 'disabled' | 'misconfigured';
  missing: SecretName[];
}

function classifyMailConfig(env: Partial<Record<SecretName, string>>): MailConfigResult {
  const missing = SMTP_SECRET_NAMES.filter((name) => !env[name]);
  if (missing.length === 0) return { complete: true, status: 'active', missing: [] };
  if (missing.length === SMTP_SECRET_NAMES.length) {
    return { complete: false, status: 'disabled', missing };
  }
  return { complete: false, status: 'misconfigured', missing };
}

const ALL_SET: Record<SecretName, string> = {
  SMTP_SERVER: 'smtp.example.com',
  SMTP_USERNAME: 'alerts@example.com',
  SMTP_PASSWORD: 'hunter2',
  MAIL_TO: 'oncall@example.com',
  MAIL_FROM: 'ci@example.com',
};

describe('SMTP secret classification (mirrors mail-config step)', () => {
  test('all five secrets set → complete, email step allowed to run', () => {
    const result = classifyMailConfig(ALL_SET);
    assert.equal(result.complete, true);
    assert.equal(result.status, 'active');
    assert.deepEqual(result.missing, []);
  });

  test('no secrets set → incomplete but merely "disabled" (notice, not warning)', () => {
    const result = classifyMailConfig({});
    assert.equal(result.complete, false);
    assert.equal(result.status, 'disabled');
    assert.equal(result.missing.length, 5);
  });

  test('each single missing secret → "misconfigured" and named in missing list', () => {
    for (const name of SMTP_SECRET_NAMES) {
      const env = { ...ALL_SET };
      delete env[name];
      const result = classifyMailConfig(env);
      assert.equal(result.complete, false, `${name} missing must mark config incomplete`);
      assert.equal(result.status, 'misconfigured', `${name} missing must be a loud warning, not a quiet skip`);
      assert.deepEqual(result.missing, [name], `missing list must name exactly ${name}`);
    }
  });

  test('empty-string secret counts as missing (GitHub returns "" for unset secrets)', () => {
    const result = classifyMailConfig({ ...ALL_SET, SMTP_PASSWORD: '' });
    assert.equal(result.status, 'misconfigured');
    assert.deepEqual(result.missing, ['SMTP_PASSWORD']);
  });

  test('only MAIL_TO set (the old gate) → misconfigured, NOT silently treated as enabled', () => {
    // The old workflow gated only on MAIL_TO != '', so this exact combination
    // used to attempt a send with empty server/credentials.
    const result = classifyMailConfig({ MAIL_TO: 'oncall@example.com' });
    assert.equal(result.complete, false);
    assert.equal(result.status, 'misconfigured');
    assert.equal(result.missing.length, 4);
  });
});

// ─── Workflow-file structural invariants ─────────────────────────────────────

const WORKFLOW_PATH = join(__dirname, '..', '..', '..', '.github', 'workflows', 'avatar-cdn-check.yml');

describe('avatar-cdn-check.yml email alert invariants', () => {
  const yml = readFileSync(WORKFLOW_PATH, 'utf8');

  test('has a mail-config step that checks all five SMTP secrets', () => {
    assert.ok(yml.includes('id: mail-config'), 'mail-config step must exist');
    for (const name of SMTP_SECRET_NAMES) {
      assert.ok(
        yml.includes(`secrets.${name}`),
        `workflow must reference secrets.${name}`,
      );
    }
  });

  test('partial configuration emits a ::warning, not a silent skip', () => {
    assert.ok(
      yml.includes('::warning title=Email alerts misconfigured::'),
      'incomplete SMTP config must produce a visible workflow warning',
    );
    assert.ok(
      yml.includes('::notice title=Email alerts not configured::'),
      'fully-unset SMTP config must still produce a notice',
    );
  });

  test('email step is gated on mail-config completeness, not just MAIL_TO', () => {
    assert.ok(
      yml.includes("steps.mail-config.outputs.complete == 'true'"),
      'email step must require the full secret set via the mail-config output',
    );
  });

  test('email steps use always() so a failed Slack/issue step cannot skip them', () => {
    // GitHub Actions implicitly wraps step `if` conditions in success(); if an
    // earlier notification step fails, the email channel would silently be
    // skipped. Both the mail-config check and the send step must start with
    // always() to stay independent of the other alert channels.
    const emailSection = yml.slice(yml.indexOf('Check email alert configuration'));
    const alwaysCount = (emailSection.match(/always\(\)\s*&&/g) ?? []).length;
    assert.ok(
      alwaysCount >= 2,
      'both the mail-config and send-mail conditions must begin with always() &&',
    );
  });

  test('force_notify smoke-tests the email channel too', () => {
    // Both the mail-config gate and the send step must honour force_notify so a
    // workflow_dispatch dry-run exercises the SMTP secrets end to end.
    const emailSection = yml.slice(yml.indexOf('Check email alert configuration'));
    const occurrences = emailSection.split("github.event.inputs.force_notify == 'true'").length - 1;
    assert.ok(
      occurrences >= 2,
      'force_notify must appear in both the mail-config and send-mail conditions',
    );
  });

  test('port 587 is not combined with secure: true (STARTTLS vs implicit-TLS bug)', () => {
    const sendIdx = yml.indexOf('action-send-mail');
    assert.ok(sendIdx !== -1, 'send-mail action must exist');
    const sendBlock = yml.slice(sendIdx, sendIdx + 2000);
    if (/^\s*server_port:\s*587\s*$/m.test(sendBlock)) {
      assert.ok(
        !/^\s*secure:\s*true\s*$/m.test(sendBlock),
        'secure: true forces implicit TLS which hangs against a STARTTLS (587) endpoint',
      );
    }
  });
});
