/**
 * RageMoodBar — full-width split bar across the top of the map.
 *
 * Left half:  "I'M HAVING A BAD DAY" — pink idle, teal when active.
 * Right half: "I'M RAGING"           — red, always idle-ready.
 *
 * Replaces the two separate floating pills.
 */
import React, { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';

interface Props {
  badDayActive: boolean;
  top?: number;
  onBadDayPress: () => void;
  onRagingPress: () => void;
}

export default function RageMoodBar({ badDayActive, top, onBadDayPress, onRagingPress }: Props) {
  const badDayPulse = useRef(new Animated.Value(1)).current;
  const ragePulse = useRef(new Animated.Value(1)).current;

  // Bad Day side pulses when active
  useEffect(() => {
    if (badDayActive) {
      const loop = Animated.loop(
        Animated.sequence([
          Animated.timing(badDayPulse, { toValue: 1.015, duration: 900, useNativeDriver: true }),
          Animated.timing(badDayPulse, { toValue: 1, duration: 900, useNativeDriver: true }),
        ]),
      );
      loop.start();
      return () => loop.stop();
    } else {
      badDayPulse.setValue(1);
    }
  }, [badDayActive, badDayPulse]);

  // Rage side always pulses gently
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(ragePulse, { toValue: 1.015, duration: 650, useNativeDriver: true }),
        Animated.timing(ragePulse, { toValue: 1, duration: 650, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [ragePulse]);

  return (
    <View style={[styles.wrap, top !== undefined && { top }]}>
      {/* Bad Day half */}
      <Animated.View style={[styles.half, { transform: [{ scale: badDayPulse }] }]}>
        <Pressable
          onPress={onBadDayPress}
          style={[styles.btn, styles.btnLeft, badDayActive ? styles.btnBadDayActive : styles.btnBadDayIdle]}
          android_ripple={{ color: 'rgba(255,255,255,0.1)' }}
        >
          <Text style={styles.emoji}>{badDayActive ? '🌸' : '😭'}</Text>
          <Text style={[styles.label, badDayActive ? styles.labelBadDayActive : styles.labelBadDayIdle]} numberOfLines={1}>
            {badDayActive ? 'SHUT UP BITCH' : "BAD DAY?"}
          </Text>
        </Pressable>
      </Animated.View>

      {/* Divider */}
      <View style={styles.divider} />

      {/* Raging half */}
      <Animated.View style={[styles.half, { transform: [{ scale: ragePulse }] }]}>
        <Pressable
          onPress={onRagingPress}
          style={[styles.btn, styles.btnRight, styles.btnRaging]}
          android_ripple={{ color: 'rgba(255,255,255,0.1)' }}
        >
          <Text style={styles.emoji}>🤬</Text>
          <Text style={[styles.label, styles.labelRaging]} numberOfLines={1}>
            I'M RAGING
          </Text>
        </Pressable>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 60,
    flexDirection: 'row',
    borderRadius: 10,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#333',
    shadowColor: '#000',
    shadowOpacity: 0.4,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 5,
  },
  half: {
    flex: 1,
  },
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 11,
  },
  btnLeft: {
    borderTopLeftRadius: 9,
    borderBottomLeftRadius: 9,
  },
  btnRight: {
    borderTopRightRadius: 9,
    borderBottomRightRadius: 9,
  },
  btnBadDayIdle: {
    backgroundColor: '#1e0d14',
  },
  btnBadDayActive: {
    backgroundColor: '#071a1c',
  },
  btnRaging: {
    backgroundColor: '#1a0505',
  },
  divider: {
    width: 1,
    backgroundColor: '#333',
  },
  emoji: {
    fontSize: 15,
  },
  label: {
    fontSize: 11,
    fontFamily: 'Inter_700Bold',
    letterSpacing: 0.5,
  },
  labelBadDayIdle: {
    color: '#c084a0',
  },
  labelBadDayActive: {
    color: '#2dd4bf',
  },
  labelRaging: {
    color: '#ef4444',
  },
});
