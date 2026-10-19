import React, { useState } from 'react';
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
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRageAuth } from '@/context/AuthContext';
import { Feather } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { apiPost } from '@/lib/authApi';
import { showAlert } from '@/lib/dialogs';

// Poke composer: send a friend a poke, optionally with a note. THEIR
// navigator character delivers it on their app, in her own voice, from you.
// (Route params still say enemyId/enemyName — the wire predates the rebrand.)
export default function PokeComposeScreen() {
  const { getToken } = useRageAuth();
  const insets = useSafeAreaInsets();
  const { enemyId, enemyName } = useLocalSearchParams<{ enemyId: string; enemyName: string }>();

  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);

  const sendPoke = async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    setLoading(true);
    try {
      const token = await getToken();
      const body = note.trim() ? { note: note.trim() } : {};
      await apiPost(`/api/enemies/${enemyId}/poke`, token!, body);
      setSent(true);
    } catch (e: any) {
      showAlert('Poke failed', e?.message ?? 'Something went wrong.');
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
        contentContainerStyle={[styles.scroll, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 24 }]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.header}>
          <Pressable onPress={() => router.back()} hitSlop={12}>
            <Feather name="arrow-left" size={22} color="#ef4444" />
          </Pressable>
          <Text style={styles.title}>POKE {enemyName?.toUpperCase()}</Text>
          <View style={{ width: 30 }} />
        </View>

        <Text style={styles.bigEmoji}>👋</Text>

        {sent ? (
          /* Sent screen */
          <View style={styles.resultBox}>
            <Text style={styles.resultText}>Poke sent to {enemyName}! 🎉</Text>
            <Text style={styles.resultSub}>
              Their navigator will deliver it — out loud, in her own style, from you —
              the next time they open Shotgun Navigator.
            </Text>
            <Pressable style={styles.btn} onPress={() => { setSent(false); setNote(''); }}>
              <Text style={styles.btnText}>POKE AGAIN 👋</Text>
            </Pressable>
            <Pressable style={styles.backBtnFull} onPress={() => router.back()}>
              <Text style={styles.backBtnText}>← Back to Friends</Text>
            </Pressable>
          </View>
        ) : (
          <>
            <Text style={styles.headline}>Poke {enemyName}.</Text>
            <Text style={styles.sub}>
              Their navigator will announce it's from you, then riff on it in her own
              voice. Add a note if you want her to work something in.
            </Text>

            <TextInput
              style={styles.input}
              value={note}
              onChangeText={setNote}
              placeholder={`Optional note — e.g. "tell them they still owe me lunch"`}
              placeholderTextColor="#555"
              multiline
              numberOfLines={3}
              maxLength={200}
            />

            <Pressable
              style={[styles.btn, loading && styles.btnDisabled]}
              onPress={sendPoke}
              disabled={loading}
            >
              {loading
                ? <ActivityIndicator color="#fff" />
                : <Text style={styles.btnText}>👋 SEND POKE</Text>
              }
            </Pressable>

            <Text style={styles.limit}>Limit: 10 pokes per friend per day.</Text>
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0a0a0a' },
  scroll: { flexGrow: 1, alignItems: 'center', paddingHorizontal: 24 },
  header: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#1a1a1a',
    marginBottom: 24,
  },
  title: {
    flex: 1,
    fontFamily: 'Inter_700Bold',
    fontSize: 16,
    color: '#fff',
    textAlign: 'center',
    letterSpacing: 2,
  },
  bigEmoji: { fontSize: 64, marginBottom: 20 },
  headline: {
    fontFamily: 'Inter_700Bold',
    fontSize: 22,
    color: '#ef4444',
    textAlign: 'center',
    marginBottom: 8,
  },
  sub: {
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    color: '#888',
    textAlign: 'center',
    marginBottom: 28,
    lineHeight: 20,
  },
  btn: {
    width: '100%',
    backgroundColor: '#ef4444',
    borderRadius: 8,
    paddingVertical: 16,
    alignItems: 'center',
    marginBottom: 12,
  },
  btnDisabled: { opacity: 0.4 },
  btnText: { fontFamily: 'Inter_700Bold', fontSize: 14, color: '#fff', letterSpacing: 1 },
  input: {
    width: '100%',
    backgroundColor: '#1a1a1a',
    borderColor: '#2a2a2a',
    borderWidth: 1,
    borderRadius: 8,
    color: '#fff',
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    paddingHorizontal: 16,
    paddingVertical: 12,
    marginBottom: 12,
    textAlignVertical: 'top',
    minHeight: 80,
  },
  limit: {
    fontFamily: 'Inter_400Regular',
    fontSize: 11,
    color: '#444',
    textAlign: 'center',
    marginTop: 8,
  },
  resultBox: { width: '100%', alignItems: 'center' },
  resultText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 18,
    color: '#fff',
    textAlign: 'center',
    lineHeight: 28,
    marginBottom: 16,
  },
  resultSub: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    color: '#555',
    textAlign: 'center',
    marginBottom: 32,
    lineHeight: 20,
  },
  backBtnFull: { marginTop: 8 },
  backBtnText: { fontFamily: 'Inter_400Regular', fontSize: 14, color: '#555' },
});
