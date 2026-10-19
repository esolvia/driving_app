/**
 * QuoteOfDayModal (#quote-of-day) — shows the AI-picked best line of the day
 * and texts it to a friend. Friends are saved name + phone pairs; anyone can
 * be added, member or not. Non-members get app-store signup links appended
 * server-side. Subject and message are editable before sending.
 */
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import colors from '@/constants/colors';
import { showAlert } from '@/lib/dialogs';
import { getTodaysQuotes } from '@/lib/quoteOfDay';
import {
  addQuoteFriend,
  listQuoteFriends,
  pickQuoteOfDay,
  sendQuoteOfDay,
  type QuoteFriend,
} from '@/lib/rageApi';

const c = colors.light;

interface Props {
  visible: boolean;
  companionName: string;
  driverName?: string;
  onClose: () => void;
}

export default function QuoteOfDayModal({ visible, companionName, driverName, onClose }: Props) {
  const [loading, setLoading] = useState(true);
  const [noQuotes, setNoQuotes] = useState(false);
  const [quote, setQuote] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [friends, setFriends] = useState<QuoteFriend[]>([]);
  const [friendId, setFriendId] = useState<number | null>(null);
  const [addingFriend, setAddingFriend] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [savingFriend, setSavingFriend] = useState(false);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!visible) {
      // Full draft reset so a reopen never shows stale state.
      setQuote('');
      setSubject('');
      setMessage('');
      setFriendId(null);
      setAddingFriend(false);
      setNewName('');
      setNewPhone('');
      setSavingFriend(false);
      setSending(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setNoQuotes(false);
    setSending(false);
    (async () => {
      const quotes = await getTodaysQuotes().catch(() => [] as string[]);
      if (cancelled) return;
      if (quotes.length === 0) {
        setNoQuotes(true);
        setLoading(false);
        return;
      }
      const [picked, friendList] = await Promise.all([
        pickQuoteOfDay(quotes, companionName).catch(() => ({
          quote: quotes[0]!,
          subject: `${companionName}'s line of the day`,
        })),
        listQuoteFriends().catch(() => [] as QuoteFriend[]),
      ]);
      if (cancelled) return;
      setQuote(picked.quote);
      setSubject(picked.subject);
      setMessage(`${companionName}: "${picked.quote}"`);
      setFriends(friendList);
      setFriendId(friendList.length > 0 ? friendList[0]!.id : null);
      setAddingFriend(friendList.length === 0);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [visible, companionName]);

  const saveFriend = async () => {
    if (!newName.trim() || savingFriend) return;
    setSavingFriend(true);
    try {
      const f = await addQuoteFriend(newName.trim(), newPhone);
      setFriends((prev) => [...prev.filter((p) => p.id !== f.id), f].sort((a, b) => a.name.localeCompare(b.name)));
      setFriendId(f.id);
      setAddingFriend(false);
      setNewName('');
      setNewPhone('');
    } catch (err) {
      showAlert('Could not save friend', err instanceof Error ? err.message : 'Try again.');
    } finally {
      setSavingFriend(false);
    }
  };

  const send = async () => {
    if (friendId == null || sending || !message.trim()) return;
    setSending(true);
    try {
      const { invited } = await sendQuoteOfDay(friendId, subject.trim(), message.trim());
      const friend = friends.find((f) => f.id === friendId);
      onClose();
      showAlert(
        'Sent!',
        invited
          ? `${friend?.name ?? 'Your friend'} got the quote — plus an invite to get their own drive-along friend.`
          : `${friend?.name ?? 'Your friend'} got the quote.`,
      );
    } catch (err) {
      showAlert('Text failed', err instanceof Error ? err.message : 'Try again in a bit.');
      setSending(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.overlay}
      >
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <Text style={styles.title}>💬 QUOTE OF THE DAY</Text>
          {loading ? (
            <View style={styles.center}>
              <ActivityIndicator color={c.primary} />
              <Text style={styles.sub}>Picking {companionName}'s best line…</Text>
            </View>
          ) : noQuotes ? (
            <View style={styles.center}>
              <Text style={styles.sub}>
                No quotes yet — take a drive and let {companionName} say something worth sharing.
              </Text>
              <Pressable onPress={onClose} style={styles.cancel} testID="qod-close-empty">
                <Text style={styles.cancelText}>CLOSE</Text>
              </Pressable>
            </View>
          ) : (
            <ScrollView keyboardShouldPersistTaps="handled" style={styles.scroll}>
              <View style={styles.quoteBox} testID="qod-quote">
                <Text style={styles.quoteSpeaker}>{companionName}</Text>
                <Text style={styles.quoteText}>"{quote}"</Text>
                {!!driverName && <Text style={styles.quoteTo}>— to {driverName}</Text>}
              </View>

              <Text style={styles.label}>SUBJECT</Text>
              <TextInput
                style={styles.input}
                value={subject}
                onChangeText={setSubject}
                maxLength={80}
                testID="qod-subject"
                placeholder="Subject line"
                placeholderTextColor={c.mutedForeground}
              />

              <Text style={styles.label}>MESSAGE</Text>
              <TextInput
                style={[styles.input, styles.messageInput]}
                value={message}
                onChangeText={setMessage}
                multiline
                maxLength={600}
                testID="qod-message"
                placeholder="Message"
                placeholderTextColor={c.mutedForeground}
              />

              <Text style={styles.label}>SEND TO</Text>
              {friends.map((f) => (
                <Pressable
                  key={f.id}
                  style={[styles.friendRow, friendId === f.id && styles.friendRowActive]}
                  onPress={() => setFriendId(f.id)}
                  testID={`qod-friend-${f.id}`}
                >
                  <Text style={[styles.friendName, friendId === f.id && styles.friendNameActive]}>
                    {f.name}
                  </Text>
                  <Text style={styles.friendMeta}>
                    {f.onPlatform ? 'on Shotgun Navigator' : 'gets an invite'}
                  </Text>
                </Pressable>
              ))}

              {addingFriend ? (
                <View style={styles.newFriendBox}>
                  <TextInput
                    style={styles.input}
                    value={newName}
                    onChangeText={setNewName}
                    placeholder="Friend's name"
                    placeholderTextColor={c.mutedForeground}
                    testID="qod-new-name"
                  />
                  <TextInput
                    style={styles.input}
                    value={newPhone}
                    onChangeText={setNewPhone}
                    placeholder="Phone number"
                    placeholderTextColor={c.mutedForeground}
                    keyboardType="phone-pad"
                    testID="qod-new-phone"
                  />
                  <Pressable
                    style={[styles.saveFriendBtn, (!newName.trim() || savingFriend) && styles.btnDisabled]}
                    onPress={saveFriend}
                    testID="qod-save-friend"
                  >
                    <Text style={styles.saveFriendText}>
                      {savingFriend ? 'SAVING…' : 'SAVE FRIEND'}
                    </Text>
                  </Pressable>
                </View>
              ) : (
                <Pressable onPress={() => setAddingFriend(true)} style={styles.addFriend} testID="qod-add-friend">
                  <Text style={styles.addFriendText}>＋ New friend</Text>
                </Pressable>
              )}

              <Pressable
                style={[styles.sendBtn, (friendId == null || sending || !message.trim()) && styles.btnDisabled]}
                onPress={send}
                testID="qod-send"
              >
                <Text style={styles.sendText}>{sending ? 'SENDING…' : 'TEXT IT'}</Text>
              </Pressable>
              <Pressable onPress={onClose} style={styles.cancel} testID="qod-cancel">
                <Text style={styles.cancelText}>CANCEL</Text>
              </Pressable>
            </ScrollView>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.65)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: c.card,
    borderTopWidth: 2,
    borderTopColor: c.primary,
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 28,
    maxHeight: '88%',
  },
  handle: { alignSelf: 'center', width: 36, height: 4, backgroundColor: c.primary, borderRadius: 2, marginBottom: 14 },
  title: {
    fontFamily: 'Inter_700Bold',
    fontSize: 18,
    color: c.primary,
    letterSpacing: 1.5,
    marginBottom: 10,
    textAlign: 'center',
  },
  scroll: { flexGrow: 0 },
  center: { alignItems: 'center', paddingVertical: 20, gap: 12 },
  sub: { fontFamily: 'Inter_400Regular', fontSize: 13, color: c.mutedForeground, textAlign: 'center' },
  quoteBox: {
    backgroundColor: c.background,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: 12,
    padding: 16,
    marginBottom: 14,
  },
  quoteSpeaker: { fontFamily: 'Inter_700Bold', fontSize: 12, color: c.primary, letterSpacing: 1, marginBottom: 6 },
  quoteText: { fontFamily: 'Inter_600SemiBold', fontSize: 16, color: c.foreground, lineHeight: 23 },
  quoteTo: { fontFamily: 'Inter_400Regular', fontSize: 11, color: c.mutedForeground, marginTop: 8 },
  label: {
    fontFamily: 'Inter_700Bold',
    fontSize: 11,
    color: c.mutedForeground,
    letterSpacing: 1.2,
    marginBottom: 6,
    marginTop: 4,
  },
  input: {
    backgroundColor: c.background,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: c.foreground,
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    marginBottom: 12,
  },
  messageInput: { minHeight: 80, textAlignVertical: 'top' },
  friendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 8,
  },
  friendRowActive: { borderColor: c.primary, backgroundColor: c.background },
  friendName: { fontFamily: 'Inter_600SemiBold', fontSize: 14, color: c.foreground },
  friendNameActive: { color: c.primary },
  friendMeta: { fontFamily: 'Inter_400Regular', fontSize: 11, color: c.mutedForeground },
  addFriend: { paddingVertical: 10, marginBottom: 8 },
  addFriendText: { fontFamily: 'Inter_600SemiBold', fontSize: 13, color: c.primary },
  newFriendBox: { marginBottom: 8 },
  saveFriendBtn: {
    alignItems: 'center',
    borderWidth: 1,
    borderColor: c.primary,
    borderRadius: 10,
    paddingVertical: 10,
    marginBottom: 4,
  },
  saveFriendText: { fontFamily: 'Inter_700Bold', fontSize: 12, color: c.primary, letterSpacing: 1 },
  sendBtn: {
    alignItems: 'center',
    backgroundColor: c.primary,
    borderRadius: 12,
    paddingVertical: 14,
    marginTop: 6,
  },
  sendText: { fontFamily: 'Inter_700Bold', fontSize: 14, color: c.primaryForeground, letterSpacing: 1.5 },
  btnDisabled: { opacity: 0.4 },
  cancel: { alignItems: 'center', paddingVertical: 12, marginTop: 2 },
  cancelText: { color: c.mutedForeground, fontFamily: 'Inter_600SemiBold', fontSize: 13, letterSpacing: 1 },
});
