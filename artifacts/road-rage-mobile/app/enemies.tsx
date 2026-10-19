import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRageAuth } from '@/context/AuthContext';
import { Feather } from '@expo/vector-icons';
import { router } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { apiGet, apiPut, apiDelete, apiPost } from '@/lib/authApi';
import { showAlert, showConfirm } from '@/lib/dialogs';

// The wire still says "enemies" (server routes + rr_enemies table predate the
// friends rebrand); every user-facing word here says FRIENDS.
interface Friend {
  id: number;
  enemy_id: number;
  enemy_name: string;
  enemy_username?: string;
}

interface Request {
  id: number;
  sender_id: number;
  sender_name: string;
}

export default function FriendsScreen() {
  const { getToken } = useRageAuth();
  const insets = useSafeAreaInsets();

  const [friends, setFriends] = useState<Friend[]>([]);
  const [requests, setRequests] = useState<Request[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [pokingId, setPokingId] = useState<number | null>(null);
  const [pokedIds, setPokedIds] = useState<Set<number>>(new Set());

  const load = useCallback(async () => {
    try {
      const token = await getToken();
      const [friendList, reqList] = await Promise.all([
        apiGet('/api/enemies', token!),
        apiGet('/api/enemies/requests', token!),
      ]);
      setFriends(friendList ?? []);
      setRequests(reqList ?? []);
    } catch (e) {
      console.error('Load friends error:', e);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [getToken]);

  useEffect(() => { load(); }, [load]);

  const onRefresh = () => { setRefreshing(true); load(); };

  const acceptRequest = async (req: Request) => {
    try {
      const token = await getToken();
      await apiPut(`/api/enemies/${req.id}/accept`, token!);
      load();
    } catch (e: any) {
      showAlert('Error', e?.message ?? 'Failed to accept');
    }
  };

  // Quick poke straight from the card — one tap, done. Their companion
  // character delivers it on their app, in her own voice, from you.
  const quickPoke = async (friend: Friend) => {
    if (pokingId !== null) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    setPokingId(friend.id);
    try {
      const token = await getToken();
      await apiPost(`/api/enemies/${friend.id}/poke`, token!, {});
      setPokedIds((prev) => new Set(prev).add(friend.id));
      setTimeout(() => {
        setPokedIds((prev) => {
          const next = new Set(prev);
          next.delete(friend.id);
          return next;
        });
      }, 4000);
    } catch (e: any) {
      showAlert('Poke failed', e?.message ?? 'Try again in a bit.');
    } finally {
      setPokingId(null);
    }
  };

  const removeFriend = (friend: Friend) => {
    showConfirm({
      title: `Remove ${friend.enemy_name}?`,
      message: 'No more pokes between you two.',
      confirmText: 'Remove',
      cancelText: 'Cancel',
      onConfirm: async () => {
        try {
          const token = await getToken();
          await apiDelete(`/api/enemies/${friend.id}`, token!);
          load();
        } catch (e: any) {
          showAlert('Error', e?.message ?? 'Failed to remove');
        }
      },
    });
  };

  if (loading) {
    return (
      <View style={styles.root}>
        <ActivityIndicator color="#ef4444" />
      </View>
    );
  }

  return (
    <View style={[styles.root, { paddingTop: insets.top + 8 }]}>
      {/* Header */}
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} style={styles.backBtn} hitSlop={12}>
          <Feather name="arrow-left" size={22} color="#ef4444" />
        </Pressable>
        <Text style={styles.title}>FRIENDS</Text>
        <Pressable onPress={() => router.push('/enemies/add')} style={styles.addBtn} hitSlop={12}>
          <Feather name="user-plus" size={22} color="#ef4444" />
        </Pressable>
      </View>

      <FlatList
        data={[
          ...(requests.length > 0 ? [{ type: 'section', label: '👋 FRIEND REQUESTS' } as any] : []),
          ...requests.map((r) => ({ type: 'request', ...r })),
          ...(friends.length > 0 || requests.length > 0
            ? [{ type: 'section', label: `🫶 YOUR FRIENDS (${friends.length})` } as any]
            : []),
          ...friends.map((e) => ({ type: 'friend', ...e })),
        ]}
        keyExtractor={(item, i) => `${item.type}-${item.id ?? i}`}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#ef4444" />}
        contentContainerStyle={{ paddingBottom: insets.bottom + 24, paddingHorizontal: 16 }}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={styles.emptyEmoji}>👋</Text>
            <Text style={styles.emptyTitle}>No friends yet.</Text>
            <Text style={styles.emptySub}>
              Add a friend and poke them — your navigator will crash their drive with a
              message from you.
            </Text>
          </View>
        }
        renderItem={({ item }) => {
          if (item.type === 'section') {
            return <Text style={styles.sectionLabel}>{item.label}</Text>;
          }
          if (item.type === 'request') {
            return (
              <View style={styles.requestCard}>
                <View style={styles.cardLeft}>
                  <Text style={styles.friendName}>{item.sender_name}</Text>
                  <Text style={styles.friendSub}>wants to be your friend</Text>
                </View>
                <Pressable
                  style={styles.acceptBtn}
                  onPress={() => acceptRequest(item as unknown as Request)}
                >
                  <Text style={styles.acceptText}>ACCEPT</Text>
                </Pressable>
              </View>
            );
          }
          // Friend card
          const e = item as unknown as Friend;
          const justPoked = pokedIds.has(e.id);
          return (
            <Pressable
              style={styles.friendCard}
              onPress={() => router.push({ pathname: '/enemies/compose', params: { enemyId: e.id, enemyName: e.enemy_name } })}
            >
              <View style={styles.cardLeft}>
                <Text style={styles.friendName}>{e.enemy_name}</Text>
                <Text style={styles.friendSub}>
                  {justPoked ? 'Poked! Their navigator will deliver it. 😈' : 'Tap card to poke with a note'}
                </Text>
              </View>
              <View style={styles.cardRight}>
                <Pressable
                  style={[styles.pokeBtn, justPoked && styles.pokeBtnDone]}
                  onPress={() => quickPoke(e)}
                  hitSlop={8}
                  disabled={pokingId !== null || justPoked}
                >
                  {pokingId === e.id
                    ? <ActivityIndicator color="#ef4444" size="small" />
                    : <Text style={styles.pokeBtnText}>{justPoked ? '✅ POKED' : '👋 POKE'}</Text>
                  }
                </Pressable>
                <Pressable onPress={() => removeFriend(e)} hitSlop={8} style={styles.trashBtn}>
                  <Feather name="trash-2" size={16} color="#555" />
                </Pressable>
              </View>
            </Pressable>
          );
        }}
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
  backBtn: { padding: 4 },
  title: {
    flex: 1,
    fontFamily: 'Inter_700Bold',
    fontSize: 18,
    color: '#fff',
    textAlign: 'center',
    letterSpacing: 2,
  },
  addBtn: { padding: 4 },
  sectionLabel: {
    fontFamily: 'Inter_700Bold',
    fontSize: 11,
    color: '#555',
    letterSpacing: 1.5,
    marginTop: 24,
    marginBottom: 8,
  },
  requestCard: {
    backgroundColor: '#1a1a1a',
    borderRadius: 10,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#ef444433',
  },
  friendCard: {
    backgroundColor: '#111',
    borderRadius: 10,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#1e1e1e',
  },
  cardLeft: { flex: 1 },
  cardRight: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  friendName: { fontFamily: 'Inter_600SemiBold', fontSize: 15, color: '#fff', marginBottom: 2 },
  friendSub: { fontFamily: 'Inter_400Regular', fontSize: 12, color: '#555' },
  acceptBtn: {
    backgroundColor: '#ef4444',
    borderRadius: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  acceptText: { fontFamily: 'Inter_700Bold', fontSize: 11, color: '#fff', letterSpacing: 1 },
  pokeBtn: {
    backgroundColor: '#1e1e1e',
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    minWidth: 74,
    alignItems: 'center',
  },
  pokeBtnDone: { backgroundColor: '#14532d' },
  pokeBtnText: { fontFamily: 'Inter_700Bold', fontSize: 11, color: '#ef4444' },
  trashBtn: { padding: 4 },
  empty: { flex: 1, alignItems: 'center', paddingTop: 80, paddingHorizontal: 32 },
  emptyEmoji: { fontSize: 48, marginBottom: 16 },
  emptyTitle: { fontFamily: 'Inter_700Bold', fontSize: 18, color: '#fff', marginBottom: 8 },
  emptySub: { fontFamily: 'Inter_400Regular', fontSize: 14, color: '#555', textAlign: 'center', lineHeight: 20 },
});
