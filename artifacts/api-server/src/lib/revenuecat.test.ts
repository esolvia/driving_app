import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  createProxyFetchMock,
  createClientMock,
  listEntitlementsMock,
  listCustomerActiveEntitlementsMock,
} = vi.hoisted(() => ({
  createProxyFetchMock: vi.fn(() => vi.fn()),
  createClientMock: vi.fn(() => ({ mockedClient: true })),
  listEntitlementsMock: vi.fn(),
  listCustomerActiveEntitlementsMock: vi.fn(),
}));

vi.mock("@replit/connectors-sdk", () => ({
  ReplitConnectors: class {
    createProxyFetch = createProxyFetchMock;
  },
}));

vi.mock("@replit/revenuecat-sdk/client", () => ({
  createClient: createClientMock,
}));

vi.mock("@replit/revenuecat-sdk", () => ({
  listEntitlements: listEntitlementsMock,
  listCustomerActiveEntitlements: listCustomerActiveEntitlementsMock,
}));

import {
  hasActiveRevenueCatPremiumEntitlement,
  RevenueCatVerificationUnavailableError,
} from "./revenuecat.js";

describe("hasActiveRevenueCatPremiumEntitlement", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.REVENUECAT_PROJECT_ID = "proj_test";
    listEntitlementsMock.mockResolvedValue({
      data: {
        items: [
          { id: "entl_premium_internal_id", lookup_key: "premium" },
          { id: "entl_other", lookup_key: "other" },
        ],
      },
      error: undefined,
      response: { status: 200 },
    });
  });

  it("matches the active internal entitlement ID resolved from the premium lookup key", async () => {
    listCustomerActiveEntitlementsMock.mockResolvedValue({
      data: {
        items: [
          {
            entitlement_id: "entl_premium_internal_id",
            expires_at: Date.now() + 60_000,
          },
        ],
      },
      error: undefined,
      response: { status: 200 },
    });

    await expect(hasActiveRevenueCatPremiumEntitlement(42)).resolves.toBe(true);
    expect(listCustomerActiveEntitlementsMock).toHaveBeenCalledWith(
      expect.objectContaining({
        path: {
          project_id: "proj_test",
          customer_id: "42",
        },
      }),
    );
  });

  it("returns false when the RevenueCat customer does not exist", async () => {
    listCustomerActiveEntitlementsMock.mockResolvedValue({
      data: undefined,
      error: { type: "resource_missing" },
      response: { status: 404 },
    });

    await expect(hasActiveRevenueCatPremiumEntitlement(99)).resolves.toBe(false);
  });

  it("fails closed when the premium entitlement is missing from the project", async () => {
    listEntitlementsMock.mockResolvedValue({
      data: { items: [{ id: "entl_other", lookup_key: "other" }] },
      error: undefined,
      response: { status: 200 },
    });

    await expect(
      hasActiveRevenueCatPremiumEntitlement(42),
    ).rejects.toBeInstanceOf(RevenueCatVerificationUnavailableError);
    expect(listCustomerActiveEntitlementsMock).not.toHaveBeenCalled();
  });
});