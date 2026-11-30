/**
 * ProfileEditModal — lets the driver update their name, nickname, and optional
 * profile fields without leaving the app.
 *
 * Fields:
 *   First name   (required, read-only placeholder: email/phone are shown but not editable)
 *   Last name    (optional)
 *   Nickname     (optional — Karen uses this if set)
 *   Email        (read-only)
 *   Phone        (read-only)
 *   Country, State, Age, Occupation (optional)
 *
 * On save: calls PATCH /api/users/profile, syncs AuthContext + driverName in RageContext.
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
import { Feather } from '@expo/vector-icons';
import { useRageAuth } from '@/context/AuthContext';
import { useRage } from '@/contexts/RageContext';
import { shouldSyncDriverNameAfterProfileSave } from '@/lib/driverNamePreference';
import { isValidEmailAddress, normalizeEmailAddress } from '@workspace/profile-validation';

const API_BASE = `${process.env.EXPO_PUBLIC_API_SCHEME || 'https'}://${process.env.EXPO_PUBLIC_DOMAIN}`;

interface Props {
  visible: boolean;
  onClose: () => void;
}

export default function ProfileEditModal({ visible, onClose }: Props) {
  const { user, getToken, updateUser } = useRageAuth();
  const { driverName, hasDriverNamePreference, setDriverName } = useRage();

  // editable fields
  const [firstName,   setFirstName]   = useState('');
  const [lastName,    setLastName]     = useState('');
  const [nickname,    setNickname]     = useState('');
  const [email,       setEmail]        = useState('');
  const [country,     setCountry]      = useState('');
  const [stateFld,    setStateFld]     = useState('');
  const [age,         setAge]          = useState('');
  const [occupation,  setOccupation]   = useState('');

  // Track the values that were seeded when the modal opened so handleSave can
  // detect which optional fields the user actually changed. Only changed fields
  // are sent in the PATCH body — this prevents an empty seed (e.g. nickname not
  // yet hydrated in AuthContext) from overwriting a value that lives in the DB.
  const [initFirstName,  setInitFirstName]  = useState('');
  const [initLastName,   setInitLastName]   = useState('');
  const [initNickname,   setInitNickname]   = useState('');
  const [initCountry,    setInitCountry]    = useState('');
  const [initState,      setInitState]      = useState('');
  const [initAge,        setInitAge]        = useState('');
  const [initOccupation, setInitOccupation] = useState('');

  const [saving,  setSaving]  = useState(false);
  const [error,   setError]   = useState('');
  const [success, setSuccess] = useState(false);

  // Seed form from the stored user whenever the modal opens
  useEffect(() => {
    if (visible && user) {
      // firstName: prefer stored first_name, fall back to name (display name)
      const fn = user.firstName ?? user.name ?? '';
      const ln = user.lastName   ?? '';
      const nn = user.nickname   ?? '';
      const em = user.email      ?? '';
      const co = user.country    ?? '';
      const st = user.state      ?? '';
      const ag = user.age != null ? String(user.age) : '';
      const oc = user.occupation ?? '';

      setFirstName(fn);
      setLastName(ln);
      setNickname(nn);
      setEmail(em);
      setCountry(co);
      setStateFld(st);
      setAge(ag);
      setOccupation(oc);

      // Snapshot initial values so handleSave can diff
      setInitFirstName(fn);
      setInitLastName(ln);
      setInitNickname(nn);
      setInitCountry(co);
      setInitState(st);
      setInitAge(ag);
      setInitOccupation(oc);

      setError('');
      setSuccess(false);
    }
  }, [visible, user]);

  const handleSave = async () => {
    if (!firstName.trim()) {
      setError('First name is required.');
      return;
    }
    if (!isValidEmailAddress(email)) {
      setError('A valid email address is required.');
      return;
    }
    setSaving(true);
    setError('');
    setSuccess(false);
    try {
      const tok = await getToken();

      // firstName and email are always sent (required fields).
      // Optional fields are only included in the body when the user actually
      // changed them from their seeded value — this prevents an empty initial
      // seed from silently clearing a value that was stored in the DB.
      const body: Record<string, unknown> = {
        firstName: firstName.trim(),
        email:     normalizeEmailAddress(email),
      };
      if (lastName.trim()   !== initLastName)   body.lastName   = lastName.trim()   || '';
      if (nickname.trim()   !== initNickname)   body.nickname   = nickname.trim()   || '';
      if (country.trim()    !== initCountry)    body.country    = country.trim()    || '';
      if (stateFld.trim()   !== initState)      body.state      = stateFld.trim()   || '';
      if (age               !== initAge)        body.age        = age               || null;
      if (occupation.trim() !== initOccupation) body.occupation = occupation.trim() || '';

      const resp = await fetch(`${API_BASE}/api/users/profile`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(tok ? { Authorization: `Bearer ${tok}` } : {}),
        },
        body: JSON.stringify(body),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setError(data.error ?? 'Could not save profile.');
        return;
      }
      // Sync auth context (and re-persist JWT if server re-issued one)
      await updateUser(
        {
          name:       data.name,
          firstName:  data.first_name  ?? undefined,
          lastName:   data.last_name   ?? undefined,
          nickname:   data.nickname    ?? undefined,
          email:      data.email       ?? undefined,
          country:    data.country     ?? undefined,
          state:      data.state       ?? undefined,
          age:        data.age         ?? undefined,
          occupation: data.occupation  ?? undefined,
        },
        data.token,
      );
      // Keep a deliberately blank companion-name preference anonymous. An
      // email-only profile save must not silently restore the account name.
      const profileNameChanged =
        firstName.trim() !== initFirstName || nickname.trim() !== initNickname;
      if (shouldSyncDriverNameAfterProfileSave({
        profileNameChanged,
        driverName,
        hasDriverNamePreference,
      })) {
        setDriverName(data.name);
      }
      setSuccess(true);
      // Auto-close after brief success flash
      setTimeout(() => onClose(), 800);
    } catch {
      setError('Network error — try again.');
    } finally {
      setSaving(false);
    }
  };

  const namePreview = nickname.trim()
    ? `Karen will call you "${nickname.trim()}"`
    : firstName.trim()
    ? `Karen will call you "${firstName.trim()}"`
    : 'Karen will call you whatever she wants';

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={styles.root}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        {/* Header */}
        <View style={styles.header}>
          <Text style={styles.headerTitle}>YOUR PROFILE</Text>
          <Pressable onPress={onClose} hitSlop={12} style={styles.closeBtn}>
            <Feather name="x" size={20} color="#888" />
          </Pressable>
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Live preview */}
          <Text style={styles.preview}>{namePreview}</Text>

          {/* Section: Identity */}
          <Text style={styles.sectionLabel}>IDENTITY</Text>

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
            value={lastName}
            onChangeText={setLastName}
            placeholder="Last name"
            placeholderTextColor="#444"
            autoCapitalize="words"
            returnKeyType="next"
          />
          <TextInput
            style={styles.input}
            value={nickname}
            onChangeText={setNickname}
            placeholder="Nickname (Karen uses this if set)"
            placeholderTextColor="#444"
            autoCapitalize="words"
            returnKeyType="next"
          />

          {/* Contact info — email is editable, phone is read-only */}
          <Text style={styles.sectionLabel}>CONTACT</Text>
          <TextInput
            style={styles.input}
            value={email}
            onChangeText={setEmail}
            placeholder="Email *"
            placeholderTextColor="#444"
            autoCapitalize="none"
            keyboardType="email-address"
            returnKeyType="next"
          />
          {!!user?.phone && (
            <View style={[styles.input, styles.readOnly]}>
              <Text style={styles.readOnlyText}>+{user.phone} (read-only)</Text>
            </View>
          )}

          {/* Section: Optional */}
          <Text style={styles.sectionLabel}>OPTIONAL</Text>

          <TextInput
            style={styles.input}
            value={country}
            onChangeText={setCountry}
            placeholder="Country"
            placeholderTextColor="#444"
            autoCapitalize="words"
            returnKeyType="next"
          />
          <TextInput
            style={styles.input}
            value={stateFld}
            onChangeText={setStateFld}
            placeholder="State / Province"
            placeholderTextColor="#444"
            autoCapitalize="words"
            returnKeyType="next"
          />
          <TextInput
            style={styles.input}
            value={age}
            onChangeText={setAge}
            placeholder="Age"
            placeholderTextColor="#444"
            keyboardType="number-pad"
            returnKeyType="next"
          />
          <TextInput
            style={styles.input}
            value={occupation}
            onChangeText={setOccupation}
            placeholder="Occupation (helps customize Karen)"
            placeholderTextColor="#444"
            autoCapitalize="words"
            returnKeyType="done"
          />

          {!!error && <Text style={styles.error}>{error}</Text>}
          {success && <Text style={styles.successText}>✓ Profile saved!</Text>}

          <Pressable
            style={[styles.saveBtn, saving && styles.saveBtnDisabled]}
            onPress={handleSave}
            disabled={saving}
          >
            {saving
              ? <ActivityIndicator color="#fff" />
              : <Text style={styles.saveBtnText}>SAVE PROFILE</Text>}
          </Pressable>

          <Pressable style={styles.cancelBtn} onPress={onClose} disabled={saving}>
            <Text style={styles.cancelBtnText}>Cancel</Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#0a0a0a',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 20,
    paddingBottom: 14,
    paddingHorizontal: 20,
    borderBottomWidth: 1,
    borderColor: '#1e1e1e',
    position: 'relative',
  },
  headerTitle: {
    fontFamily: 'Inter_700Bold',
    fontSize: 13,
    color: '#666',
    letterSpacing: 2,
  },
  closeBtn: {
    position: 'absolute',
    right: 20,
    top: 20,
  },
  scroll: { flex: 1 },
  scrollContent: {
    paddingHorizontal: 24,
    paddingTop: 16,
    paddingBottom: 48,
  },
  preview: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    color: '#555',
    textAlign: 'center',
    marginBottom: 20,
    fontStyle: 'italic',
  },
  sectionLabel: {
    fontFamily: 'Inter_700Bold',
    fontSize: 10,
    color: '#444',
    letterSpacing: 1.5,
    marginBottom: 8,
    marginTop: 4,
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
  readOnly: {
    justifyContent: 'center',
    opacity: 0.5,
  },
  readOnlyText: {
    fontFamily: 'Inter_400Regular',
    fontSize: 15,
    color: '#888',
  },
  error: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    color: '#ef4444',
    textAlign: 'center',
    marginBottom: 8,
  },
  successText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 13,
    color: '#22c55e',
    textAlign: 'center',
    marginBottom: 8,
  },
  saveBtn: {
    backgroundColor: '#ef4444',
    borderRadius: 10,
    paddingVertical: 16,
    alignItems: 'center',
    marginTop: 8,
  },
  saveBtnDisabled: { opacity: 0.4 },
  saveBtnText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 15,
    color: '#fff',
    letterSpacing: 1.5,
  },
  cancelBtn: {
    alignItems: 'center',
    paddingVertical: 14,
    marginTop: 4,
  },
  cancelBtnText: {
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    color: '#555',
  },
});
