import React, { useEffect } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { RageProvider, useRage } from '@/contexts/RageContext';
import { setBaseUrl } from '@workspace/api-client-react';
import { AuthProvider, useRageAuth } from '@/context/AuthContext';
import { initializeRevenueCat, SubscriptionProvider } from '@/lib/revenuecat';
import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  useFonts,
} from '@expo-google-fonts/inter';
import { Stack, router } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import * as Notifications from 'expo-notifications';
import colors from '@/constants/colors';
import { installCrashReporter, reportCrash } from '@/lib/crashReporter';
import { shouldSeedDriverName } from '@/lib/driverNamePreference';

// Phone home on uncaught JS errors — release builds hide error details, so
// this is our only visibility into installed-app crashes. Never throws.
installCrashReporter();

// Prevent the splash screen from auto-hiding before asset loading is complete.
SplashScreen.preventAutoHideAsync();

setBaseUrl(`${process.env.EXPO_PUBLIC_API_SCHEME || 'https'}://${process.env.EXPO_PUBLIC_DOMAIN}`);

// Don't show push alerts when the app is already foregrounded — in-app delivery handles it.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: false,
    shouldPlaySound: false,
    shouldSetBadge: false,
    shouldShowBanner: false,
    shouldShowList: false,
  }),
});

// Initialize RevenueCat at module load time.
// Silently no-ops if the API keys are not yet configured.
try {
  initializeRevenueCat();
} catch (err: any) {
  console.warn("RevenueCat not configured:", err?.message ?? "unknown error");
}

const queryClient = new QueryClient();

/**
 * Seeds driverName from the authenticated user's name the first time they
 * sign in (or on hydration for returning users) until they explicitly choose
 * a name preference. An empty name is a valid "stay anonymous" preference.
 * Must live inside both AuthProvider and RageProvider.
 */
function AuthToRageBridge() {
  const { isLoaded, user } = useRageAuth();
  const { hydrated, hasDriverNamePreference, setDriverName } = useRage();

  useEffect(() => {
    const signupName = user?.name;
    if (shouldSeedDriverName({ isLoaded, hydrated, signupName, hasDriverNamePreference })) {
      setDriverName(signupName!);
    }
  }, [isLoaded, hydrated, user?.name, hasDriverNamePreference, setDriverName]);

  return null;
}

function AuthenticatedSubscriptionProvider({ children }: { children: React.ReactNode }) {
  const { isLoaded, user } = useRageAuth();
  const appUserId = user ? `driver:${user.id}` : null;

  return (
    <SubscriptionProvider appUserId={appUserId} authLoaded={isLoaded}>
      {children}
    </SubscriptionProvider>
  );
}

function RootLayoutNav() {
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.light.background },
      }}
    >
      <Stack.Screen name="index" />
      <Stack.Screen name="map" />
      <Stack.Screen name="interview" />
      <Stack.Screen name="enemies" />
      <Stack.Screen name="enemies/add" />
      <Stack.Screen name="enemies/compose" />
      <Stack.Screen name="phone" />
      <Stack.Screen name="store-preview" />
      <Stack.Screen name="(auth)" />
      <Stack.Screen name="(wizard)" />
    </Stack>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
  });

  useEffect(() => {
    if (fontsLoaded || fontError) {
      SplashScreen.hideAsync();
    }
  }, [fontsLoaded, fontError]);

  // Navigate to the gate screen when the user taps a push notification
  useEffect(() => {
    const sub = Notifications.addNotificationResponseReceivedListener(() => {
      router.replace('/');
    });
    return () => sub.remove();
  }, []);

  if (!fontsLoaded && !fontError) return null;

  return (
    <AuthProvider>
      <SafeAreaProvider>
        <ErrorBoundary
          onError={(error, stackTrace) =>
            reportCrash(error, { isFatal: true, source: 'error-boundary', extra: stackTrace?.slice(0, 2000) })
          }
        >
          <QueryClientProvider client={queryClient}>
            <AuthenticatedSubscriptionProvider>
              <GestureHandlerRootView>
                <KeyboardProvider>
                  <RageProvider>
                    <AuthToRageBridge />
                    <StatusBar style="light" />
                    <RootLayoutNav />
                  </RageProvider>
                </KeyboardProvider>
              </GestureHandlerRootView>
            </AuthenticatedSubscriptionProvider>
          </QueryClientProvider>
        </ErrorBoundary>
      </SafeAreaProvider>
    </AuthProvider>
  );
}
