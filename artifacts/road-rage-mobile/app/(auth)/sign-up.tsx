import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { Link, useRouter } from 'expo-router';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useRageAuth } from '@/context/AuthContext';
import { waitForToken } from '@/lib/tokenRetry';
import { requestOtpCode, shouldOfferEmailFallback } from '@/lib/sendOtp';
import KarenLogo from '@/components/KarenLogo';

const TOKEN_RETRY_ATTEMPTS = 3;
const TOKEN_RETRY_DELAY_MS = 600;
const VERIFY_OTP_FALLBACK = "That code doesn't match. Check the 6-digit code and try again.";

const SIGN_IN_FALLBACK = "We couldn't sign you in. Try again.";
const karen = require('@/assets/images/karen_nobg.png');
const API_BASE = `${process.env.EXPO_PUBLIC_API_SCHEME || 'https'}://${process.env.EXPO_PUBLIC_DOMAIN}`;

export default function SignUpScreen() {
  const { signIn, getToken } = useRageAuth();
  const router = useRouter();
  const { height } = useWindowDimensions();
  const heroHeight = Math.round(height * 0.48);

  // Keep a ref to the latest getToken so async functions bypass stale closures.
  // After signIn() triggers a re-render, useEffect updates this ref so retry
  // loops pick up the newly-issued token from React state.
  const getTokenRef = useRef(getToken);
  useEffect(() => { getTokenRef.current = getToken; }, [getToken]);

  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'form' | 'otp'>('form');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [otpChannel, setOtpChannel] = useState<'sms' | 'email'>('sms');
  const [smsDeliveryFailed, setSmsDeliveryFailed] = useState(false);
  const [spotsLeft, setSpotsLeft] = useState<number | null>(null);

  useEffect(() => {
    fetch(`${API_BASE}/api/stats/founding`)
      .then(async (response) => {
        if (!response.ok) throw new Error('Founding stats unavailable');
        return response.json();
      })
      .then((data: unknown) => {
        const reportedSpots = (data as { spotsLeft?: unknown })?.spotsLeft;
        if (typeof reportedSpots === 'number' && Number.isFinite(reportedSpots) && reportedSpots >= 0) {
          setSpotsLeft(reportedSpots);
        }
      })
      .catch(() => {});
  }, []);

  const sendOtp = async (channel: 'sms' | 'email' = 'sms') => {
    setError('');
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 7) { setError('Enter a valid phone number.'); return; }
    setLoading(true);
    try {
      if (channel === 'email') {
        await requestOtpCode(API_BASE, digits, 'email');
      } else {
        await requestOtpCode(API_BASE, digits);
      }
      setOtpChannel(channel);
      setSmsDeliveryFailed(false);
      setCode('');
      setStep('otp');
    } catch (e: any) {
      if (shouldOfferEmailFallback(e, channel)) {
        setSmsDeliveryFailed(true);
      }
      setError(e.message ?? 'Failed to send code. Try again.');
    } finally {
      setLoading(false);
    }
  };

  const verifyOtp = async () => {
    setError('');
    if (code.length !== 6) { setError('Enter the 6-digit code.'); return; }
    setLoading(true);
    try {
      const digits = phone.replace(/\D/g, '');
      const resp = await fetch(`${API_BASE}/api/auth/verify-otp`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone: digits, code, channel: otpChannel }) });
      const data = await resp.json();
      if (!resp.ok) {
        const serverError = typeof data.error === 'string' ? data.error.trim() : '';
        const fallback = resp.status === 400 ? VERIFY_OTP_FALLBACK : SIGN_IN_FALLBACK;
        throw new Error(serverError || fallback);
      }
      await signIn(data.token, data.user);
      const token = await waitForToken(() => getTokenRef.current(), TOKEN_RETRY_ATTEMPTS, TOKEN_RETRY_DELAY_MS);
      if (!token) throw new Error("We couldn't reach your session. Please try again.");
      router.replace('/');
    } catch (e: any) {
      setError(typeof e?.message === 'string' && e.message.trim() ? e.message : SIGN_IN_FALLBACK);
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <ScrollView
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* ── Karen hero ── */}
        <View style={[styles.heroContainer, { height: heroHeight }]}>
          <Image
            source={karen}
            style={styles.heroImage}
            contentFit="cover"
            contentPosition="top"
          />
          <LinearGradient
            colors={['transparent', 'rgba(10,10,10,0.55)', '#0a0a0a']}
            locations={[0.35, 0.72, 1]}
            style={StyleSheet.absoluteFill}
          />
          <View style={styles.logoOverlay}>
            <KarenLogo size={48} />
          </View>
        </View>

        {/* ── Form ── */}
        <View style={styles.form}>
          <Text style={styles.brand}>Navigator from Hell</Text>
          {/* Founding member banner */}
          {spotsLeft !== null && (
            <View style={styles.foundingBanner}>
              <Text style={styles.foundingFire}>{spotsLeft > 0 ? '🔥' : '⌛'}</Text>
              <View style={styles.foundingText}>
                <Text style={styles.foundingTitle}>
                  {spotsLeft.toLocaleString()} founding spots left
                </Text>
                <Text style={styles.foundingSub}>
                  {spotsLeft > 0
                    ? 'Lifetime premium — free forever'
                    : 'Founding membership is full'}
                </Text>
              </View>
            </View>
          )}
          {step === 'form' ? (
            <>
              <Text style={styles.heading}>Sign in to your account</Text>
              <TextInput
                style={styles.input}
                placeholder="Phone number"
                placeholderTextColor="#555"
                value={phone}
                onChangeText={(value) => { setPhone(value); setSmsDeliveryFailed(false); }}
                keyboardType="phone-pad"
                returnKeyType="done"
              />
              <Pressable
                style={[styles.btn, loading && styles.btnDisabled]}
                onPress={() => sendOtp()}
                disabled={loading}
              >
                {loading
                  ? <ActivityIndicator color="#fff" />
                  : <Text style={styles.btnText}>SEND CODE</Text>}
              </Pressable>
              {smsDeliveryFailed && !loading && (
                <Pressable style={styles.emailFallback} onPress={() => sendOtp('email')}>
                  <Text style={styles.emailFallbackText}>Send via email instead</Text>
                </Pressable>
              )}
            </>
          ) : (
            <>
              <Text style={styles.heading}>Enter your code</Text>
              <TextInput
                style={[styles.input, styles.codeInput]}
                placeholder="______"
                placeholderTextColor="#333"
                value={code}
                onChangeText={setCode}
                keyboardType="number-pad"
                maxLength={6}
                autoFocus
              />
              <Pressable
                style={[styles.btn, loading && styles.btnDisabled]}
                onPress={verifyOtp}
                disabled={loading}
              >
                {loading
                  ? <ActivityIndicator color="#fff" />
                  : <Text style={styles.btnText}>VERIFY</Text>}
              </Pressable>
              <Pressable style={styles.resend} onPress={() => setStep('form')}>
                <Text style={styles.resendText}>← Back</Text>
              </Pressable>
            </>
          )}

          {!!error && <Text style={styles.error}>{error}</Text>}

          <View style={styles.footer}>
            <Text style={styles.footerText}>Need an account?{'  '}</Text>
            <Link href="/(auth)/onboard" asChild>
              <Pressable><Text style={styles.link}>Create one</Text></Pressable>
            </Link>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0a0a0a' },
  scroll: { flexGrow: 1 },
  heroContainer: { width: '100%', overflow: 'hidden', position: 'relative' },
  heroImage: { width: '100%', height: '100%' },
  logoOverlay: {
    position: 'absolute',
    bottom: 20,
    left: 0,
    right: 0,
    alignItems: 'center',
  },

  form: {
    flex: 1,
    paddingHorizontal: 28,
    paddingTop: 32,
    paddingBottom: 40,
    alignItems: 'center',
  },
  brand: {
    fontFamily: 'Inter_700Bold',
    fontSize: 28,
    color: '#ef4444',
    letterSpacing: 0.4,
    marginBottom: 20,
  },
  heading: {
    fontFamily: 'Inter_700Bold',
    fontSize: 22,
    color: '#fff',
    marginBottom: 28,
    letterSpacing: 0.5,
  },

  input: {
    width: '100%',
    backgroundColor: '#161616',
    borderColor: '#2c2c2c',
    borderWidth: 1,
    borderRadius: 10,
    color: '#fff',
    fontFamily: 'Inter_400Regular',
    fontSize: 15,
    paddingHorizontal: 16,
    paddingVertical: 15,
    marginBottom: 12,
  },
  codeInput: {
    textAlign: 'center',
    fontSize: 30,
    letterSpacing: 14,
    fontFamily: 'Inter_700Bold',
  },

  btn: {
    width: '100%',
    backgroundColor: '#ef4444',
    borderRadius: 10,
    paddingVertical: 17,
    alignItems: 'center',
    marginTop: 4,
  },
  btnDisabled: { opacity: 0.4 },
  btnText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 15,
    color: '#fff',
    letterSpacing: 1.5,
  },

  error: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    color: '#ef4444',
    textAlign: 'center',
    marginTop: 14,
  },
  resend: { marginTop: 18, alignSelf: 'center' },
  resendText: { fontFamily: 'Inter_400Regular', fontSize: 13, color: '#444' },
  emailFallback: { marginTop: 16, alignSelf: 'center' },
  emailFallbackText: { fontFamily: 'Inter_600SemiBold', fontSize: 14, color: '#ef4444' },

  footer: { flexDirection: 'row', marginTop: 36, justifyContent: 'center' },
  footerText: { fontFamily: 'Inter_400Regular', fontSize: 14, color: '#555' },
  link: { fontFamily: 'Inter_600SemiBold', fontSize: 14, color: '#ef4444' },

  foundingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(239,68,68,0.12)',
    borderColor: 'rgba(239,68,68,0.35)',
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 14,
    marginBottom: 16,
    gap: 10,
    width: '100%',
  },
  foundingFire: { fontSize: 22 },
  foundingText: { flex: 1 },
  foundingTitle: {
    fontFamily: 'Inter_700Bold',
    fontSize: 14,
    color: '#ef4444',
    letterSpacing: 0.3,
  },
  foundingSub: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    color: '#888',
    marginTop: 1,
  },
});
