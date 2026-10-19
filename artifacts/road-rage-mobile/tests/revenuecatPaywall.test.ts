import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  hasPremiumAccess,
  requiresCharacterPaywall,
} from '../lib/premiumAccess';
import {
  hasRevenueCatEntitlement,
  isRevenueCatIdentityReady,
  syncRevenueCatIdentity,
  type RevenueCatCustomerInfoLike,
} from '../lib/revenuecatIdentity';

const testDir = dirname(fileURLToPath(import.meta.url));
const step1Source = readFileSync(join(testDir, '../app/(wizard)/step1.tsx'), 'utf8');
const paywallSource = readFileSync(join(testDir, '../components/PaywallModal.tsx'), 'utf8');
const revenueCatSource = readFileSync(join(testDir, '../lib/revenuecat.tsx'), 'utf8');
const layoutSource = readFileSync(join(testDir, '../app/_layout.tsx'), 'utf8');

test('founding members and RevenueCat subscribers both receive premium access', () => {
  assert.equal(hasPremiumAccess(true, false), true);
  assert.equal(hasPremiumAccess(false, true), true);
  assert.equal(hasPremiumAccess(false, false), false);
});

test('only Karen stays free for a non-premium account', () => {
  assert.equal(requiresCharacterPaywall('karen', false), false);
  for (const character of ['best_friend', 'reverend', 'comedian', 'kid', 'catladies']) {
    assert.equal(requiresCharacterPaywall(character, false), true);
    assert.equal(requiresCharacterPaywall(character, true), false);
  }
});

test('the live companion picker opens the paywall and applies the pending character after purchase', () => {
  assert.match(step1Source, /requiresCharacterPaywall\(id,\s*isPremium\)/);
  assert.match(step1Source, /setPaywallTargetCharacter\(id\)/);
  assert.match(step1Source, /<PaywallModal/);
  assert.match(step1Source, /applySelection\(paywallTargetCharacter\)/);
});

test('the Next button cannot bypass the premium character gate', () => {
  assert.match(
    step1Source,
    /requiresCharacterPaywall\(settings\.characterType,\s*isPremium\)/,
  );
  assert.match(step1Source, /onPress=\{handleNext\}/);
});

test('returning subscribers are not shown a paywall before entitlement hydration finishes', () => {
  assert.match(
    step1Source,
    /isPremiumStatusLoading\s*=\s*!user\?\.isFoundingMember\s*&&\s*isSubscriptionLoading/,
  );
  assert.match(step1Source, /if\s*\(isPremiumStatusLoading\s*&&\s*id\s*!==\s*['"]karen['"]\)\s*return/);
  assert.match(
    step1Source,
    /disabled=\{isPremiumStatusLoading\s*&&\s*ch\.id\s*!==\s*['"]karen['"]\}/,
  );
});

test('RevenueCat follows the signed-in driver and fails closed during account replacement', async () => {
  const paidInfo: RevenueCatCustomerInfoLike = {
    entitlements: { active: { premium: {} } },
  };
  const freeInfo: RevenueCatCustomerInfoLike = {
    entitlements: { active: {} },
  };
  let currentUser = '';
  const client = {
    getCustomerInfo: async () => (currentUser === 'driver:paid' ? paidInfo : freeInfo),
    isAnonymous: async () => currentUser === '',
    logIn: async (appUserId: string) => {
      currentUser = appUserId;
      return { customerInfo: appUserId === 'driver:paid' ? paidInfo : freeInfo };
    },
    logOut: async () => {
      currentUser = '';
      return freeInfo;
    },
  };

  const paidCustomer = await syncRevenueCatIdentity(client, 'driver:paid');
  assert.equal(hasRevenueCatEntitlement(paidCustomer, 'premium', true), true);

  const replacementReady = isRevenueCatIdentityReady(
    true,
    'driver:free',
    'driver:paid',
    'ready',
  );
  assert.equal(replacementReady, false);
  assert.equal(hasRevenueCatEntitlement(paidCustomer, 'premium', replacementReady), false);

  const freeCustomer = await syncRevenueCatIdentity(client, 'driver:free');
  assert.equal(hasRevenueCatEntitlement(freeCustomer, 'premium', true), false);
  assert.equal(currentUser, 'driver:free');
});

test('RevenueCat logs out the identified driver when app auth signs out', async () => {
  let loggedOut = false;
  const freeInfo: RevenueCatCustomerInfoLike = { entitlements: { active: {} } };
  const customerInfo = await syncRevenueCatIdentity(
    {
      getCustomerInfo: async () => freeInfo,
      isAnonymous: async () => false,
      logIn: async () => ({ customerInfo: freeInfo }),
      logOut: async () => {
        loggedOut = true;
        return freeInfo;
      },
    },
    null,
  );

  assert.equal(loggedOut, true);
  assert.equal(customerInfo, freeInfo);
});

test('signed-out anonymous RevenueCat state cannot grant premium or start billing', () => {
  const anonymousPaidInfo: RevenueCatCustomerInfoLike = {
    entitlements: { active: { premium: {} } },
  };
  const anonymousReady = isRevenueCatIdentityReady(true, null, null, 'ready');

  assert.equal(anonymousReady, false);
  assert.equal(
    hasRevenueCatEntitlement(anonymousPaidInfo, 'premium', anonymousReady),
    false,
  );
  assert.match(revenueCatSource, /if \(!identityReady \|\| !appUserId\)/);
});

test('the subscription provider keys RevenueCat identity to the authenticated user', () => {
  assert.match(layoutSource, /const appUserId = user \? `driver:\$\{user\.id\}` : null/);
  assert.match(revenueCatSource, /syncRevenueCatIdentity\(Purchases, appUserId\)/);
  assert.match(
    revenueCatSource,
    /removeQueries\(\{ queryKey: \["revenuecat", "customer-info"\] \}\)/,
  );
  assert.match(revenueCatSource, /enabled: identityReady/);
});

test('purchase and restore immediately publish returned entitlement state', () => {
  assert.match(
    revenueCatSource,
    /result\.appUserId !== appUserId/,
  );
  assert.match(revenueCatSource, /customerInfoKey\(result\.appUserId\)/);
  assert.match(paywallSource, /customerInfo\.entitlements\.active\?\.premium/);
});

test('the paywall derives its displayed price from the RevenueCat package', () => {
  assert.match(paywallSource, /availablePackage\.identifier\s*===\s*['"]\$rc_monthly['"]/);
  assert.match(paywallSource, /pkg\?\.product\?\.priceString/);
  assert.doesNotMatch(paywallSource, /priceString\s*\?\?\s*['"]\$/);
  assert.match(paywallSource, /Subscribe — \$\{priceString\}\/mo/);
});