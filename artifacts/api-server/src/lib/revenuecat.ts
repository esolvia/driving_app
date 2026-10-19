import { ReplitConnectors } from "@replit/connectors-sdk";
import {
  listCustomerActiveEntitlements,
  listEntitlements,
} from "@replit/revenuecat-sdk";
import { createClient } from "@replit/revenuecat-sdk/client";

export const REVENUECAT_PREMIUM_ENTITLEMENT_IDENTIFIER = "premium";

export class RevenueCatVerificationUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RevenueCatVerificationUnavailableError";
  }
}

/**
 * Verify premium access directly against RevenueCat's server API.
 *
 * The mobile app logs in to RevenueCat with the authenticated rr_users.id, so
 * the server can derive the customer ID from its verified JWT instead of
 * trusting any customer or entitlement identifier supplied by the client.
 */
export async function hasActiveRevenueCatPremiumEntitlement(
  userId: number,
): Promise<boolean> {
  const projectId = process.env.REVENUECAT_PROJECT_ID;
  if (!projectId) {
    throw new RevenueCatVerificationUnavailableError(
      "REVENUECAT_PROJECT_ID is not configured",
    );
  }

  const connectors = new ReplitConnectors();
  const client = createClient({
    baseUrl: "https://api.revenuecat.com/v2",
    fetch: connectors.createProxyFetch("revenuecat"),
  });

  // Active-customer entitlements contain RevenueCat object IDs, while the app
  // uses the stable lookup key "premium". Resolve the live ID instead of
  // hard-coding a project-specific entitlement ID.
  const {
    data: entitlements,
    error: entitlementsError,
    response: entitlementsResponse,
  } = await listEntitlements({
    client,
    path: { project_id: projectId },
    query: { limit: 100 },
  });

  if (entitlementsError || !entitlements) {
    throw new RevenueCatVerificationUnavailableError(
      `Could not resolve RevenueCat entitlements (${entitlementsResponse?.status ?? "no response"})`,
    );
  }

  const premiumEntitlement = entitlements.items.find(
    (entitlement) =>
      entitlement.lookup_key === REVENUECAT_PREMIUM_ENTITLEMENT_IDENTIFIER,
  );
  if (!premiumEntitlement) {
    throw new RevenueCatVerificationUnavailableError(
      `RevenueCat entitlement "${REVENUECAT_PREMIUM_ENTITLEMENT_IDENTIFIER}" is not configured`,
    );
  }

  const {
    data: activeEntitlements,
    error: activeEntitlementsError,
    response: activeEntitlementsResponse,
  } = await listCustomerActiveEntitlements({
    client,
    path: {
      project_id: projectId,
      customer_id: String(userId),
    },
    query: { limit: 100 },
  });

  // A user who has never been identified to RevenueCat has no subscription.
  if (activeEntitlementsResponse?.status === 404) return false;

  if (activeEntitlementsError || !activeEntitlements) {
    throw new RevenueCatVerificationUnavailableError(
      `Could not verify RevenueCat customer (${activeEntitlementsResponse?.status ?? "no response"})`,
    );
  }

  return activeEntitlements.items.some(
    (entitlement) => entitlement.entitlement_id === premiumEntitlement.id,
  );
}