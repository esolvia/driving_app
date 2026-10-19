import React, { useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { Audio } from 'expo-av';
import { Feather } from '@expo/vector-icons';
import { useRage } from '@/contexts/RageContext';
import { useRageAuth } from '@/context/AuthContext';

// Push-token registration is handled by AuthContext on every authenticated
// session load — no need to repeat it here.

export default function MicPermissionScreen() {
  const { setVoiceOn, setWakeOn } = useRage();
  const { getToken: _getToken } = useRageAuth();
  const [asked, setAsked] = useState(false);
  const [denied, setDenied] = useState(false);

  // If mic is already granted (e.g. reinstall), skip straight in
  React.useEffect(() => {
    Audio.getPermissionsAsync().then(({ status }) => {
      if (status === 'granted') {
        setVoiceOn(true);
        setWakeOn(true);
        router.replace('/');
      }
    }).catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleAllow = async () => {
    setAsked(true);
    try {
      const { status } = await Audio.requestPermissionsAsync();
      if (status === 'granted') {
        setVoiceOn(true);
        await setWakeOn(true);
        router.replace('/');
      } else {
        setDenied(true);
      }
    } catch {
      setDenied(true);
    }
  };

  const handleSkip = () => {
    router.replace('/');
  };

  return (
    <View style={styles.root}>
      {/* Mic icon */}
      <View style={styles.iconRing}>
        <Feather name="mic" size={52} color="#ef4444" />
      </View>

      <Text style={styles.headline}>HANDS FREE.</Text>
      <Text style={styles.body}>
        Allow microphone access and your companion responds the moment you speak —
        no button tapping while you drive.
      </Text>
      <Text style={styles.safety}>
        Safer, faster, and completely{'\n'}hands-free while you drive.
      </Text>

      {denied ? (
        <>
          <View style={styles.deniedBox}>
            <Text style={styles.deniedText}>
              Microphone access was denied. You can enable it later in your
              device Settings → Shotgun Navigator → Microphone.
            </Text>
          </View>
          <Pressable style={styles.skipLink} onPress={handleSkip}>
            <Text style={styles.skipText}>Continue anyway →</Text>
          </Pressable>
        </>
      ) : (
        <>
          <Pressable
            style={[styles.btn, asked && styles.btnDisabled]}
            onPress={handleAllow}
            disabled={asked}
          >
            <Feather name="mic" size={18} color="#fff" style={{ marginRight: 8 }} />
            <Text style={styles.btnText}>
              {Platform.OS === 'web' ? 'Allow Microphone' : 'Allow Microphone Access'}
            </Text>
          </Pressable>

          <Pressable style={styles.skipLink} onPress={handleSkip}>
            <Text style={styles.skipText}>Not now — I'll tap buttons like a peasant</Text>
          </Pressable>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#0a0a0a',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 36,
  },

  iconRing: {
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: 'rgba(239,68,68,0.12)',
    borderColor: 'rgba(239,68,68,0.3)',
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 36,
  },

  headline: {
    fontFamily: 'Inter_700Bold',
    fontSize: 32,
    color: '#ef4444',
    letterSpacing: 1,
    marginBottom: 16,
    textAlign: 'center',
  },

  body: {
    fontFamily: 'Inter_400Regular',
    fontSize: 16,
    color: '#ccc',
    textAlign: 'center',
    lineHeight: 24,
    marginBottom: 12,
  },

  safety: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    color: '#555',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 44,
  },

  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ef4444',
    borderRadius: 12,
    paddingVertical: 17,
    paddingHorizontal: 32,
    width: '100%',
    justifyContent: 'center',
    marginBottom: 20,
  },
  btnDisabled: { opacity: 0.4 },
  btnText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 16,
    color: '#fff',
    letterSpacing: 0.5,
  },

  skipLink: {
    paddingVertical: 12,
    paddingHorizontal: 8,
  },
  skipText: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    color: '#444',
    textAlign: 'center',
  },

  deniedBox: {
    backgroundColor: 'rgba(239,68,68,0.08)',
    borderColor: 'rgba(239,68,68,0.2)',
    borderWidth: 1,
    borderRadius: 10,
    padding: 16,
    marginBottom: 20,
    width: '100%',
  },
  deniedText: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    color: '#aaa',
    lineHeight: 20,
    textAlign: 'center',
  },
});
