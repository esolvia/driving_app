/**
 * Tests for ProfileEditModal name-seeding and driverName-sync logic.
 *
 * Covers:
 *   1. Opening the modal with firstName set → firstName field shows firstName, not name
 *   2. Opening the modal without firstName → field falls back to user.name
 *   3. Opening the modal with neither firstName nor name → field is empty
 *   4. Save handler syncs driverName via data.name (which server derives as nickname || firstName)
 *      — not directly from data.first_name
 *   5. Source-level: seed expression is `user.firstName ?? user.name ?? ''` (exact guard)
 *   6. Source-level: setDriverName is called with data.name, not data.first_name or data.nickname
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shouldSyncDriverNameAfterProfileSave } from '../lib/driverNamePreference';
import { isValidEmailAddress } from '@workspace/profile-validation';

const __dir = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(
  join(__dir, '../components/ProfileEditModal.tsx'),
  'utf8',
);
const usersRouteSrc = readFileSync(
  join(__dir, '../../api-server/src/routes/users.ts'),
  'utf8',
);

// ─── Pure seed logic (extracted from the useEffect) ──────────────────────────
//
// The modal seeds the firstName field with:
//   user.firstName ?? user.name ?? ''
// We test this as a pure function so regressions show up instantly without
// needing to mount the component.

type SeedUser = {
  firstName?: string;
  name?: string;
};

function seedFirstName(user: SeedUser): string {
  return user.firstName ?? user.name ?? '';
}

describe('ProfileEditModal — firstName field seeding', () => {
  test('shows stored firstName when it is set — not the display name', () => {
    const user: SeedUser = { firstName: 'Janet', name: 'Jay' };
    assert.strictEqual(
      seedFirstName(user),
      'Janet',
      'firstName should take priority over the display name',
    );
  });

  test('shows stored firstName even when it matches the display name', () => {
    const user: SeedUser = { firstName: 'Sam', name: 'Sam' };
    assert.strictEqual(seedFirstName(user), 'Sam');
  });

  test('falls back to user.name when firstName is undefined — legacy phone-OTP users', () => {
    const user: SeedUser = { name: 'JayBird' };
    assert.strictEqual(
      seedFirstName(user),
      'JayBird',
      'Should fall back to display name when firstName is absent',
    );
  });

  test('falls back to user.name when firstName is explicitly undefined', () => {
    const user: SeedUser = { firstName: undefined, name: 'Rager' };
    assert.strictEqual(seedFirstName(user), 'Rager');
  });

  test('returns empty string when both firstName and name are absent', () => {
    const user: SeedUser = {};
    assert.strictEqual(seedFirstName(user), '');
  });

  test('does NOT return the display name when firstName is present', () => {
    const user: SeedUser = { firstName: 'Patricia', name: 'Patty the Menace' };
    const result = seedFirstName(user);
    assert.notStrictEqual(
      result,
      user.name,
      'Should not seed the firstName field with the display name when firstName is stored',
    );
  });
});

// ─── driverName sync: nickname flows through data.name ───────────────────────
//
// After a successful PATCH the server returns `name` derived as:
//   nickname || first_name || existing_name
// When a name field changes, the modal must call setDriverName(data.name) so
// Karen uses the nickname immediately — not data.first_name (which wouldn't
// reflect the nickname). Contact-only saves must not overwrite an explicit
// companion-name preference.

describe('ProfileEditModal — driverName sync on save', () => {
  test('setDriverName is called with data.name (server-derived display name)', () => {
    assert.ok(
      src.includes('setDriverName(data.name)'),
      'Expected: setDriverName(data.name) in handleSave — Karen must use the server-derived display name',
    );
  });

  test('email-only save preserves an explicit anonymous preference', () => {
    assert.strictEqual(
      shouldSyncDriverNameAfterProfileSave({
        profileNameChanged: false,
        driverName: '',
        hasDriverNamePreference: true,
      }),
      false,
    );
    assert.ok(
      src.includes('shouldSyncDriverNameAfterProfileSave({') &&
      src.includes('profileNameChanged,') &&
      src.includes('hasDriverNamePreference,'),
      'Expected the save handler to apply the anonymous-preference guard before syncing data.name',
    );
  });

  test('profile-name edit still syncs the server-derived display name', () => {
    assert.strictEqual(
      shouldSyncDriverNameAfterProfileSave({
        profileNameChanged: true,
        driverName: 'Janet',
        hasDriverNamePreference: true,
      }),
      true,
    );
  });

  test('profile-name edit does not undo an explicit anonymous preference', () => {
    assert.strictEqual(
      shouldSyncDriverNameAfterProfileSave({
        profileNameChanged: true,
        driverName: '',
        hasDriverNamePreference: true,
      }),
      false,
    );
  });

  test('setDriverName is NOT called with data.first_name directly', () => {
    // data.first_name is the raw stored field, not the display name;
    // nickname would be lost if we used it directly.
    assert.ok(
      !src.includes('setDriverName(data.first_name)'),
      'Unexpected: setDriverName(data.first_name) found — would silently drop the nickname',
    );
  });

  test('setDriverName is NOT called with data.nickname directly', () => {
    // nickname may be absent; falling back would give Karen no name at all.
    assert.ok(
      !src.includes('setDriverName(data.nickname)'),
      'Unexpected: setDriverName(data.nickname) found — would fail for users without a nickname',
    );
  });
});

// ─── Source-level guard: seed expression must use the ?? chain exactly ────────

describe('ProfileEditModal — source seed expression guard', () => {
  test('seed line uses `user.firstName ?? user.name ?? \'\'` (exact guard)', () => {
    // This exact pattern is what makes the firstName-first + name-fallback work.
    assert.ok(
      src.includes("user.firstName ?? user.name ?? ''"),
      "Expected seed expression: user.firstName ?? user.name ?? '' in ProfileEditModal.tsx",
    );
  });

  test('seed does not use user.name as primary — would ignore stored firstName', () => {
    // A bug would be: setFirstName(user.name ?? user.firstName ?? ''), which would
    // always show the display name instead of the raw first name.
    assert.ok(
      !src.includes("user.name ?? user.firstName"),
      'Unexpected: user.name ?? user.firstName — priority is reversed; firstName should come first',
    );
  });

  test('seed is inside the visible=true + user present guard', () => {
    // The useEffect should only run when the modal is opening with a real user,
    // so stale values from the previous open are not leaked.
    assert.ok(
      src.includes('if (visible && user)'),
      'Expected: if (visible && user) guard around the seed block in useEffect',
    );
  });
});

// ─── Contact details contract ────────────────────────────────────────────────

describe('ProfileEditModal — contact details', () => {
  test('sends email through the authenticated profile update endpoint', () => {
    assert.ok(
      src.includes("method: 'PATCH'") &&
      src.includes("`${API_BASE}/api/users/profile`") &&
      src.includes('email:     normalizeEmailAddress(email)'),
      'Expected the editable email field to be saved through PATCH /api/users/profile',
    );
  });

  test('shows the server’s duplicate-email message to the driver', () => {
    assert.ok(
      src.includes("setError(data.error ?? 'Could not save profile.')"),
      'Expected the profile modal to display the API error, including “Email already in use”',
    );
  });

  test('shows the sign-up phone number as a read-only field', () => {
    assert.ok(
      src.includes('user.phone} (read-only)') && src.includes('styles.readOnly'),
      'Expected the phone number to be visible but read-only in the profile modal',
    );
  });

  test('rejects malformed email addresses before save', () => {
    for (const email of ['a@', '@example.com', 'first last@example.com']) {
      assert.strictEqual(isValidEmailAddress(email), false, email);
    }
    assert.strictEqual(isValidEmailAddress('driver@example.com'), true);
    assert.ok(
      src.includes('if (!isValidEmailAddress(email))'),
      'Expected the profile modal to use the shared email validator before save',
    );
  });
});

// ─── Optional profile fields: omit untouched, clear intentional blanks ───────

describe('ProfileEditModal — optional field PATCH contract', () => {
  test('does not send an untouched blank last name that would clear stored data', () => {
    assert.ok(
      src.includes(
        "if (lastName.trim()   !== initLastName)   body.lastName   = lastName.trim()   || '';",
      ),
      'Expected lastName to be omitted unless it differs from the value seeded when the editor opened',
    );

    const seededLastName = '';
    const untouchedLastName = '';
    assert.strictEqual(
      untouchedLastName.trim() !== seededLastName,
      false,
      'An untouched blank field must not pass the client inclusion guard',
    );
  });

  test('matches the server contract: omitted keeps the stored name, a changed blank clears it', () => {
    assert.ok(
      usersRouteSrc.includes(
        'const newLastName   = lastName    !== undefined ? (String(lastName).trim()    || null) : c.last_name;',
      ),
      'Expected PATCH handler to preserve last_name when lastName is undefined and clear it when it is blank',
    );

    const storedLastName = 'Nguyen';
    const lastNameFromUntouchedBlankField: string | undefined = undefined;
    const lastNameFromIntentionalClear = '';

    const applyServerContract = (lastName: string | undefined): string | null =>
      lastName !== undefined ? (lastName.trim() || null) : storedLastName;

    assert.strictEqual(
      applyServerContract(lastNameFromUntouchedBlankField),
      'Nguyen',
      'Omitting an untouched optional field must preserve the stored value',
    );
    assert.strictEqual(
      applyServerContract(lastNameFromIntentionalClear),
      null,
      'An explicit blank after editing must continue to clear the stored value',
    );
  });
});
