import React, { useState, useCallback } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRageAuth } from '@/context/AuthContext';
import { Feather } from '@expo/vector-icons';
import { router } from 'expo-router';
import { apiGet, apiPost } from '@/lib/authApi';

interface SearchResult {
  id: number;
  name: string;
  username?: string;
  email: string;
}

export default function AddEnemyScreen() {
  const { getToken } = useRageAuth();
  const insets = useSafeAreaInsets();

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [addingId, setAddingId] = useState<number | null>(null);
  const [addedIds, setAddedIds] = useState<Set<number>>(new Set());
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const search = useCallback(async (q: string) => {
    if (q.trim().length < 2) { setResults([]); return; }
    setSearching(true);
    try {
      const token = await getToken();
      const data = await apiGet(`/api/users/search?q=${encodeURIComponent(q.trim())}`, token!);
      setResults(data ?? []);
    } catch {
      setResults([]);
    } finally {
      setSearching(false);
    }
  }, [getToken]);

  const addEnemy = async (user: SearchResult) => {
    setAddingId(user.id);
    setErrorMsg(null);
    try {
      const token = await getToken();
      await apiPost('/api/enemies', token!, { enemyId: user.id });
      setAddedIds(prev => new Set(prev).add(user.id));
    } catch (e: any) {
      const msg: string = e?.message ?? 'Failed to send request';
      if (msg.includes('Already requested')) {
        setErrorMsg(`You already have a pending request with ${user.name}.`);
      } else {
        setErrorMsg(msg);
      }
    } finally {
      setAddingId(null);
    }
  };

  return (
    <View style={[styles.root, { paddingTop: insets.top + 8 }]}>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} hitSlop={12}>
          <Feather name="arrow-left" size={22} color="#ef4444" />
        </Pressable>
        <Text style={styles.title}>FIND A FRIEND</Text>
        <View style={{ width: 30 }} />
      </View>

      <Text style={styles.sub}>Search by name, username, or email.</Text>
      {errorMsg ? (
        <Text style={styles.errorMsg} testID="add-enemy-error">{errorMsg}</Text>
      ) : null}

      <View style={styles.searchRow}>
        <TextInput
          style={styles.input}
          value={query}
          onChangeText={(t) => { setQuery(t); search(t); }}
          placeholder="Who's your friend?"
          placeholderTextColor="#555"
          autoFocus
          autoCapitalize="none"
        />
        {searching && <ActivityIndicator color="#ef4444" style={styles.spinner} />}
      </View>

      <FlatList
        data={results}
        keyExtractor={(item) => String(item.id)}
        contentContainerStyle={{ padding: 16 }}
        renderItem={({ item }) => (
          <View style={styles.resultCard}>
            <View style={{ flex: 1 }}>
              <Text style={styles.resultName}>{item.name}</Text>
              {item.username && (
                <Text style={styles.resultSub}>@{item.username}</Text>
              )}
            </View>
            <Pressable
              style={[
                styles.addBtn,
                addingId === item.id && styles.addBtnLoading,
                addedIds.has(item.id) && styles.addBtnSent,
              ]}
              onPress={() => addEnemy(item)}
              disabled={addingId !== null || addedIds.has(item.id)}
            >
              {addingId === item.id
                ? <ActivityIndicator color="#fff" size="small" />
                : <Text style={styles.addBtnText}>
                    {addedIds.has(item.id) ? '👋 SENT' : 'ADD FRIEND'}
                  </Text>
              }
            </Pressable>
          </View>
        )}
        ListEmptyComponent={
          query.length >= 2 && !searching ? (
            <Text style={styles.noResults}>
              Nobody with that name yet — tell them to grab Shotgun Navigator!
            </Text>
          ) : null
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0a0a0a' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#1a1a1a',
  },
  title: {
    flex: 1,
    fontFamily: 'Inter_700Bold',
    fontSize: 18,
    color: '#fff',
    textAlign: 'center',
    letterSpacing: 2,
  },
  sub: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    color: '#555',
    paddingHorizontal: 20,
    marginTop: 16,
    marginBottom: 8,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    marginBottom: 8,
  },
  input: {
    flex: 1,
    backgroundColor: '#1a1a1a',
    borderColor: '#2a2a2a',
    borderWidth: 1,
    borderRadius: 8,
    color: '#fff',
    fontFamily: 'Inter_400Regular',
    fontSize: 15,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  spinner: { marginLeft: 12 },
  resultCard: {
    backgroundColor: '#111',
    borderRadius: 10,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#1e1e1e',
  },
  resultName: { fontFamily: 'Inter_600SemiBold', fontSize: 15, color: '#fff', marginBottom: 2 },
  resultSub: { fontFamily: 'Inter_400Regular', fontSize: 12, color: '#555' },
  addBtn: {
    backgroundColor: '#ef4444',
    borderRadius: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  addBtnLoading: { opacity: 0.6 },
  addBtnSent: { backgroundColor: '#16a34a' },
  addBtnText: { fontFamily: 'Inter_700Bold', fontSize: 11, color: '#fff', letterSpacing: 1 },
  errorMsg: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    color: '#ef4444',
    paddingHorizontal: 20,
    marginBottom: 8,
  },
  noResults: {
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    color: '#555',
    textAlign: 'center',
    marginTop: 40,
    lineHeight: 22,
  },
});
