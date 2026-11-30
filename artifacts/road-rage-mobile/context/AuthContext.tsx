import React, { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

const STORAGE_KEY = 'rr_auth_token';

// expo-secure-store is native-only; fall back to localStorage on web
const storage = {
  async getItem(key: string): Promise<string | null> {
    if (Platform.OS === 'web') {
      return localStorage.getItem(key);
    }
    return SecureStore.getItemAsync(key);
  },
  async setItem(key: string, value: string): Promise<void> {
    if (Platform.OS === 'web') {
      localStorage.setItem(key, value);
      return;
    }
    await SecureStore.setItemAsync(key, value);
  },
  async deleteItem(key: string): Promise<void> {
    if (Platform.OS === 'web') {
      localStorage.removeItem(key);
      return;
    }
    await SecureStore.deleteItemAsync(key);
  },
};

interface RRUser {
  id: number;

  name: string;

  phone: string;
  /** True when this account was created within the founding member window. */

  email?: string;

  firstName?: string;

  lastName?: string;

  nickname?: string;

  country?: string;

  state?: string;

  age?: number;

  occupation?: string;

  isFoundingMember: boolean;
}

interface AuthContextType {
  isLoaded: boolean;
  isSignedIn: boolean;
  user: RRUser | null;
  getToken: () => Promise<string | null>;
  signOut: () => Promise<void>;
  signIn: (token: string, user: RRUser) => Promise<void>;
  /** Call after a successful profile update. Pass a fresh token when the server
   *  re-issues one (so the stored JWT payload stays in sync with the new name). */
  updateUser: (patch: Partial<RRUser>, newToken?: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  isLoaded: false,
  isSignedIn: false,
  user: null,
  getToken: async () => null,
  signOut: async () => {},
  signIn: async () => {},
  updateUser: async () => {},
});

const EXPO_PROJECT_ID = '2fd2cfb3-7a4d-44ff-9e29-b029e98f77f9';

/** Best-effort: request push permission and register the Expo token with the server. */
async function tryRegisterPushToken(authToken: string) {
  try {
    if (!Device.isDevice) return;
    if (Platform.OS === 'web') return;
    type PermResult = { granted: boolean };
    const existing = await Notifications.getPermissionsAsync() as unknown as PermResult;
    let granted = existing.granted;
    if (!granted) {
      const req = await Notifications.requestPermissionsAsync() as unknown as PermResult;
      granted = req.granted;
    }
    if (!granted) return;
    const tokenData = await Notifications.getExpoPushTokenAsync({ projectId: EXPO_PROJECT_ID });
    const apiBase = `${process.env.EXPO_PUBLIC_API_SCHEME || 'https'}://${process.env.EXPO_PUBLIC_DOMAIN}`;
    await fetch(`${apiBase}/api/users/push-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ token: tokenData.data }),
    });
  } catch {
    // Non-fatal — push is optional
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [isLoaded, setIsLoaded] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<RRUser | null>(null);
  const pushRegisteredForToken = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const storedToken = await storage.getItem(STORAGE_KEY);
        if (storedToken) {
          // Decode payload for client-side expiry check and offline fallback data
          const b64 = storedToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
          const payload = JSON.parse(
            typeof atob !== 'undefined'
              ? atob(b64)
              : Buffer.from(b64, 'base64').toString('utf8')
          );
          if (payload.exp * 1000 <= Date.now()) {
            // Token is definitively expired — clear it and go to sign-in
            await storage.deleteItem(STORAGE_KEY);
          } else {
            // Token not expired — try to refresh user data from server
            try {
              const apiBase = `${process.env.EXPO_PUBLIC_API_SCHEME || 'https'}://${process.env.EXPO_PUBLIC_DOMAIN}`;
              const resp = await fetch(`${apiBase}/api/users/me`, {
                headers: { Authorization: `Bearer ${storedToken}` },
              });
              if (resp.ok) {
                const data = await resp.json();
                if (!cancelled) {
                  setToken(storedToken);
                  setUser({
                    id: data.id,
                    name: data.name,
                    phone: data.phone,
                    email: data.email ?? undefined,
                    firstName: data.first_name ?? undefined,
                    lastName: data.last_name ?? undefined,
                    nickname: data.nickname ?? undefined,
                    country: data.country ?? undefined,
                    state: data.state ?? undefined,
                    age: data.age ?? undefined,
                    occupation: data.occupation ?? undefined,
                    isFoundingMember: data.is_founding_member ?? false,
                  });
                }
              } else if (resp.status === 401 || resp.status === 403) {
                // Server explicitly rejected the token — it's invalid or revoked
                await storage.deleteItem(STORAGE_KEY);
              } else {
                // Server error (5xx) or unexpected status — trust the local JWT and
                // stay logged in. User data comes from the token payload itself.
                if (!cancelled) {
                  setToken(storedToken);
                  setUser({
                    id: payload.userId,
                    name: payload.name ?? 'Rager',
                    phone: payload.phone ?? '',
                    isFoundingMember: payload.isFoundingMember ?? false,
                  });
                }
              }
            } catch {
              // Network unreachable (no signal, API restarting, etc.) — stay logged in
              // using the JWT payload. The server will re-validate on the next request.
              if (!cancelled) {
                setToken(storedToken);
                setUser({
                  id: payload.userId,
                  name: payload.name ?? 'Rager',
                  phone: payload.phone ?? '',
                  isFoundingMember: payload.isFoundingMember ?? false,
                });
              }
            }
          }
        }
      } catch {
        // Corrupt token in storage — clear it
        await storage.deleteItem(STORAGE_KEY).catch(() => {});
      } finally {
        if (!cancelled) setIsLoaded(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  // Register/refresh push token whenever the user is authenticated.
  // This covers both fresh sign-in and session restore on app launch,
  // so existing users who upgrade also get registered without going through
  // the mic-permission screen again.
  useEffect(() => {
    if (token && pushRegisteredForToken.current !== token) {
      pushRegisteredForToken.current = token;
      tryRegisterPushToken(token);
    }
  }, [token]);

  const signIn = useCallback(async (newToken: string, newUser: RRUser) => {
    await storage.setItem(STORAGE_KEY, newToken);
    setToken(newToken);
    setUser(newUser);
  }, []);

  const updateUser = useCallback(async (patch: Partial<RRUser>, newToken?: string) => {
    // If the server re-issued a fresh token (with the updated name baked in),
    // persist it so the offline fallback also reflects the new name.
    if (newToken) {
      await storage.setItem(STORAGE_KEY, newToken);
      setToken(newToken);
    }
    setUser(prev => (prev ? { ...prev, ...patch } : prev));
  }, []);

  const signOut = useCallback(async () => {
    await storage.deleteItem(STORAGE_KEY).catch(() => {});
    setToken(null);
    setUser(null);
  }, []);

  const getToken = useCallback(async () => token, [token]);

  return (
    <AuthContext.Provider value={{ isLoaded, isSignedIn: !!token, user, getToken, signOut, signIn, updateUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useRageAuth() {
  return useContext(AuthContext);
}
