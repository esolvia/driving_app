export interface RevenueCatCustomerInfoLike {
  entitlements?: {
    active?: Record<string, unknown>;
  };
}

export interface RevenueCatIdentityClient<CustomerInfo> {
  getCustomerInfo: () => Promise<CustomerInfo>;
  isAnonymous: () => Promise<boolean>;
  logIn: (appUserId: string) => Promise<{ customerInfo: CustomerInfo }>;
  logOut: () => Promise<CustomerInfo>;
}

export async function syncRevenueCatIdentity<CustomerInfo>(
  client: RevenueCatIdentityClient<CustomerInfo>,
  appUserId: string | null,
): Promise<CustomerInfo> {
  if (appUserId) {
    const { customerInfo } = await client.logIn(appUserId);
    return customerInfo;
  }

  if (await client.isAnonymous()) {
    return client.getCustomerInfo();
  }

  return client.logOut();
}

export function isRevenueCatIdentityReady(
  authLoaded: boolean,
  expectedAppUserId: string | null,
  synchronizedAppUserId: string | null,
  status: 'idle' | 'syncing' | 'ready' | 'error',
): boolean {
  return (
    authLoaded &&
    expectedAppUserId !== null &&
    status === 'ready' &&
    expectedAppUserId === synchronizedAppUserId
  );
}

export function hasRevenueCatEntitlement(
  customerInfo: RevenueCatCustomerInfoLike | undefined,
  entitlementIdentifier: string,
  identityReady: boolean,
): boolean {
  return (
    identityReady &&
    customerInfo?.entitlements?.active?.[entitlementIdentifier] !== undefined
  );
}