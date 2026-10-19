import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { Platform } from "react-native";
import Purchases from "react-native-purchases";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Constants from "expo-constants";
import {
  hasRevenueCatEntitlement,
  isRevenueCatIdentityReady,
  syncRevenueCatIdentity,
} from "./revenuecatIdentity";

const REVENUECAT_TEST_API_KEY = process.env.EXPO_PUBLIC_REVENUECAT_TEST_API_KEY;
const REVENUECAT_IOS_API_KEY = process.env.EXPO_PUBLIC_REVENUECAT_IOS_API_KEY;
const REVENUECAT_ANDROID_API_KEY = process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY;

export const REVENUECAT_ENTITLEMENT_IDENTIFIER = "premium";

function getRevenueCatApiKey() {
  if (!REVENUECAT_TEST_API_KEY || !REVENUECAT_IOS_API_KEY || !REVENUECAT_ANDROID_API_KEY) {
    throw new Error("RevenueCat Public API Keys not found");
  }

  if (!REVENUECAT_ENTITLEMENT_IDENTIFIER) {
    throw new Error("RevenueCat Entitlement Identifier not provided");
  }

  if (__DEV__ || Platform.OS === "web" || Constants.executionEnvironment === "storeClient") {
    return REVENUECAT_TEST_API_KEY;
  }

  if (Platform.OS === "ios") {
    return REVENUECAT_IOS_API_KEY;
  }

  if (Platform.OS === "android") {
    return REVENUECAT_ANDROID_API_KEY;
  }

  return REVENUECAT_TEST_API_KEY;
}

export function initializeRevenueCat() {
  const apiKey = getRevenueCatApiKey();
  if (!apiKey) throw new Error("RevenueCat Public API Key not found");

  Purchases.setLogLevel(Purchases.LOG_LEVEL.DEBUG);
  Purchases.configure({ apiKey });

  console.log("Configured RevenueCat");
}

type IdentityStatus = "idle" | "syncing" | "ready" | "error";

function customerInfoKey(appUserId: string | null) {
  return ["revenuecat", "customer-info", appUserId ?? "anonymous"] as const;
}

function offeringsKey(appUserId: string | null) {
  return ["revenuecat", "offerings", appUserId ?? "anonymous"] as const;
}

function useSubscriptionContext(appUserId: string | null, authLoaded: boolean) {
  const queryClient = useQueryClient();
  const requestedIdentityRef = useRef(0);
  const identityQueueRef = useRef<Promise<void>>(Promise.resolve());
  const [identityState, setIdentityState] = useState<{
    appUserId: string | null;
    status: IdentityStatus;
  }>({ appUserId: null, status: "idle" });

  const identityReady = isRevenueCatIdentityReady(
    authLoaded,
    appUserId,
    identityState.appUserId,
    identityState.status,
  );

  useEffect(() => {
    if (!authLoaded) return;

    const requestId = requestedIdentityRef.current + 1;
    requestedIdentityRef.current = requestId;
    let mounted = true;

    setIdentityState({ appUserId, status: "syncing" });

    identityQueueRef.current = identityQueueRef.current
      .catch(() => {})
      .then(async () => {
        if (requestId !== requestedIdentityRef.current) return;

        await queryClient.cancelQueries({ queryKey: ["revenuecat"] });
        queryClient.removeQueries({ queryKey: ["revenuecat", "customer-info"] });
        queryClient.removeQueries({ queryKey: ["revenuecat", "offerings"] });

        const customerInfo = await syncRevenueCatIdentity(Purchases, appUserId);
        if (!mounted || requestId !== requestedIdentityRef.current) return;

        queryClient.setQueryData(customerInfoKey(appUserId), customerInfo);
        setIdentityState({ appUserId, status: "ready" });
      })
      .catch((error) => {
        if (!mounted || requestId !== requestedIdentityRef.current) return;
        console.warn(
          "RevenueCat identity sync failed:",
          error instanceof Error ? error.message : "unknown error",
        );
        setIdentityState({ appUserId, status: "error" });
      });

    return () => {
      mounted = false;
    };
  }, [appUserId, authLoaded, queryClient]);

  const customerInfoQuery = useQuery({
    queryKey: customerInfoKey(appUserId),
    queryFn: async () => {
      const info = await Purchases.getCustomerInfo();
      return info;
    },
    staleTime: 60 * 1000,
    enabled: identityReady,
  });

  const offeringsQuery = useQuery({
    queryKey: offeringsKey(appUserId),
    queryFn: async () => {
      const offerings = await Purchases.getOfferings();
      return offerings;
    },
    staleTime: 300 * 1000,
    enabled: identityReady,
  });

  const purchaseMutation = useMutation({
    mutationFn: async (packageToPurchase: any) => {
      if (!identityReady || !appUserId) {
        throw new Error("RevenueCat account is still syncing");
      }
      const { customerInfo } = await Purchases.purchasePackage(packageToPurchase);
      return { customerInfo, appUserId };
    },
    onSuccess: (result) => {
      if (!identityReady || result.appUserId !== appUserId) return;
      queryClient.setQueryData(
        customerInfoKey(result.appUserId),
        result.customerInfo,
      );
    },
  });

  const restoreMutation = useMutation({
    mutationFn: async () => {
      if (!identityReady || !appUserId) {
        throw new Error("RevenueCat account is still syncing");
      }
      const customerInfo = await Purchases.restorePurchases();
      return { customerInfo, appUserId };
    },
    onSuccess: (result) => {
      if (!identityReady || result.appUserId !== appUserId) return;
      queryClient.setQueryData(
        customerInfoKey(result.appUserId),
        result.customerInfo,
      );
    },
  });

  const isSubscribed = hasRevenueCatEntitlement(
    customerInfoQuery.data,
    REVENUECAT_ENTITLEMENT_IDENTIFIER,
    identityReady,
  );

  const identityLoading =
    !authLoaded ||
    identityState.appUserId !== appUserId ||
    identityState.status === "idle" ||
    identityState.status === "syncing";

  return {
    customerInfo: customerInfoQuery.data,
    offerings: offeringsQuery.data,
    isSubscribed,
    isLoading:
      identityLoading ||
      (identityReady && (customerInfoQuery.isLoading || offeringsQuery.isLoading)),
    purchase: async (packageToPurchase: any) => {
      const { customerInfo } = await purchaseMutation.mutateAsync(packageToPurchase);
      return customerInfo;
    },
    restore: async () => {
      const { customerInfo } = await restoreMutation.mutateAsync();
      return customerInfo;
    },
    isPurchasing: purchaseMutation.isPending,
    isRestoring: restoreMutation.isPending,
  };
}

type SubscriptionContextValue = ReturnType<typeof useSubscriptionContext>;
const Context = createContext<SubscriptionContextValue | null>(null);

export function SubscriptionProvider({
  children,
  appUserId,
  authLoaded,
}: {
  children: React.ReactNode;
  appUserId: string | null;
  authLoaded: boolean;
}) {
  const value = useSubscriptionContext(appUserId, authLoaded);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useSubscription() {
  const ctx = useContext(Context);
  if (!ctx) {
    throw new Error("useSubscription must be used within a SubscriptionProvider");
  }
  return ctx;
}
