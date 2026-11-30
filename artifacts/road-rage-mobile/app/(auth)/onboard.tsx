import React, { useEffect, useState } from 'react';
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
import { useRouter } from 'expo-router';
import { useRageAuth } from '@/context/AuthContext';
import { useRage } from '@/contexts/RageContext';
import CompanionSlider from '@/components/CompanionSlider';

const API_BASE = `${process.env.EXPO_PUBLIC_API_SCHEME || 'https'}://${process.env.EXPO_PUBLIC_DOMAIN}`;

export default function OnboardScreen() {
  const { signIn } = useRageAuth();
  const { driverName, setDriverName } = useRage();
  const router = useRouter();
  const { height } = useWindowDimensions();
  const heroHeight = Math.round(height * 0.42);

  const [firstName, setFirstName]   = useState('');
  const [lastName, setLastName]     = useState('');
  const [nickname, setNickname]     = useState('');
  const [email, setEmail]           = useState('');
  const [phone, setPhone]           = useState('');
  const [country, setCountry]       = useState('');
  const [state, setState]           = useState('');
  const [age, setAge]               = useState('');
  const [occupation, setOccupation] = useState('');
  const [showOptional, setShowOptional] = useState(false);
  const [loading, setLoading]       = useState(false);
  const [error, setError]           = useState('');
  const [spotsLeft, setSpotsLeft]   = useState<number | null>(null);

  useEffect(() => {
    fetch(`${API_BASE}/api/stats/founding`)
      .then(r => r.json())
      .then(d => { if (typeof d.spotsLeft === 'number') setSpotsLeft(d.spotsLeft); })
      .catch(() => {});
  }, []);

  const submit = async () => {
    setError('');
    if (!firstName.trim()) { setError('First name is required.'); return; }
    if (!email.trim())     { setError('Email is required.'); return; }
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 7) { setError('Enter a valid phone number.'); return; }

    setLoading(true);
    try {
      const resp = await fetch(`${API_BASE}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          firstName: firstName.trim(),
          lastName:  lastName.trim()  || undefined,
          nickname:  nickname.trim()  || undefined,
          email:     email.trim(),
          phone:     digits,
          country:   country.trim()   || undefined,
          state:     state.trim()     || undefined,
          age:       age              || undefined,
          occupation: occupation.trim() || undefined,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error ?? 'Could not create account');
      await signIn(data.token, data.user);
      // Seed Karen's name immediately — use nickname if given, else first name.
      // Only write if the driver hasn't already set a custom name.
      if (!driverName) setDriverName(data.user.name);
      router.replace('/(auth)/mic-permission');
    } catch (e: any) {
      setError(e.message ?? 'Something went wrong. Try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <CompanionSlider height={heroHeight} />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* Founding member banner */}
        {spotsLeft !== null && spotsLeft > 0 && (
          <View style={styles.foundingBanner}>
            <Text style={styles.foundingFire}>🔥</Text>
            <View style={styles.foundingText}>
              <Text style={styles.foundingTitle}>
                {spotsLeft.toLocaleString()} founding spots left
              </Text>
              <Text style={styles.foundingSub}>Lifetime premium — free forever</Text>
            </View>
          </View>
        )}

        <Text style={styles.headline}>Navigator from Hell</Text>
        <Text style={styles.sub}>
          {nickname.trim()
            ? `Karen will call you "${nickname.trim()}".`
            : firstName.trim()
            ? `Karen will call you "${firstName.trim()}".`
            : 'Pick a name. Karen will mispronounce it.'}
        </Text>

        {/* Required fields */}
        <TextInput
          style={styles.input}
          value={firstName}
          onChangeText={setFirstName}
          placeholder="First name *"
          placeholderTextColor="#444"
          autoCapitalize="words"
          returnKeyType="next"
        />
        <TextInput
          style={styles.input}
          value={email}
          onChangeText={setEmail}
          placeholder="Email *"
          placeholderTextColor="#444"
          keyboardType="email-address"
          autoCapitalize="none"
          returnKeyType="next"
        />
        <TextInput
          style={styles.input}
          value={phone}
          onChangeText={setPhone}
          placeholder="Phone number *"
          placeholderTextColor="#444"
          keyboardType="phone-pad"
          returnKeyType="done"
        />

        {/* Optional fields toggle */}
        <Pressable
          style={styles.optionalToggle}
          onPress={() => setShowOptional(v => !v)}
        >
          <Text style={styles.optionalToggleText}>
            {showOptional ? '▲ Less' : '▼ Add more (optional)'}
          </Text>
        </Pressable>

        {showOptional && (
          <>
            <TextInput
              style={styles.input}
              value={nickname}
              onChangeText={setNickname}
              placeholder="Nickname (Karen uses this if set)"
              placeholderTextColor="#444"
              autoCapitalize="words"
            />
            <TextInput
              style={styles.input}
              value={lastName}
              onChangeText={setLastName}
              placeholder="Last name"
              placeholderTextColor="#444"
              autoCapitalize="words"
            />
            <TextInput
              style={styles.input}
              value={country}
              onChangeText={setCountry}
              placeholder="Country"
              placeholderTextColor="#444"
              autoCapitalize="words"
            />
            <TextInput
              style={styles.input}
              value={state}
              onChangeText={setState}
              placeholder="State / Province"
              placeholderTextColor="#444"
              autoCapitalize="words"
            />
            <TextInput
              style={styles.input}
              value={age}
              onChangeText={setAge}
              placeholder="Age"
              placeholderTextColor="#444"
              keyboardType="number-pad"
            />
            <TextInput
              style={styles.input}
              value={occupation}
              onChangeText={setOccupation}
              placeholder="Occupation (helps customize your companion)"
              placeholderTextColor="#444"
              autoCapitalize="words"
            />
          </>
        )}

        {!!error && <Text style={styles.error}>{error}</Text>}

        <Pressable
          style={[styles.btn, loading && styles.btnDisabled]}
          onPress={submit}
          disabled={loading}
        >
          {loading
            ? <ActivityIndicator color="#fff" />
            : <Text style={styles.btnText}>LET ME IN →</Text>}
        </Pressable>

        <View style={styles.signInRow}>
          <Text style={styles.signInPrompt}>Already have an account? </Text>
          <Pressable onPress={() => router.push('/(auth)/sign-up')}>
            <Text style={styles.signInLink}>Sign in</Text>
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0a0a0a' },

  scroll: { flex: 1 },
  scrollContent: {
    paddingHorizontal: 28,
    paddingTop: 16,
    paddingBottom: 48,
  },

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

  headline: {
    fontFamily: 'Inter_700Bold',
    fontSize: 28,
    color: '#ef4444',
    textAlign: 'center',
    marginBottom: 6,
    letterSpacing: 0.5,
  },
  sub: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    color: '#666',
    textAlign: 'center',
    marginBottom: 20,
    lineHeight: 19,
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
    paddingVertical: 14,
    marginBottom: 10,
  },

  optionalToggle: {
    alignSelf: 'center',
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginBottom: 6,
  },
  optionalToggleText: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    color: '#555',
  },

  btn: {
    width: '100%',
    backgroundColor: '#ef4444',
    borderRadius: 10,
    paddingVertical: 17,
    alignItems: 'center',
    marginTop: 12,
  },
  btnDisabled: { opacity: 0.4 },
  btnText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 15,
    color: '#fff',
    letterSpacing: 1.5,
  },
  signInRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    marginTop: 24,
  },
  signInPrompt: {
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    color: '#555',
  },
  signInLink: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 14,
    color: '#ef4444',
  },

  error: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    color: '#ef4444',
    textAlign: 'center',
    marginTop: 10,
    marginBottom: 4,
  },
});
