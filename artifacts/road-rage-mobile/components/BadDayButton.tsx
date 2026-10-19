/**
 * BadDayButton — floating pill that toggles "I'm Having a Bad Day" mode.
 *
 * Inactive: a soft pink "😭 BAD DAY?" pill inviting the driver to tap.
 * Active:   a calming teal "😌 RAGER IS NICE" pill, pulsing gently.
 *           A colour-coded draining strip inside the pill and a matching
 *           border glow give the driver an at-a-glance countdown cue:
 *             teal  = plenty of time (> 15 min)
 *             amber = warning zone  (5–15 min)
 *             red   = expiring soon (< 5 min)
 *           Tapping while active does nothing (mode expires on its own / at trip end).
 */
import React, { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';

import {
  TOTAL_MINUTES,
  COLOR_FULL,
  COLOR_WARN,
  COLOR_URGENT,
  countdownColor,
  stripWidthFraction,
  pulseDuration,
} from '@/lib/badDayCountdown';

interface Props {
  active: boolean;
  minutesLeft?: number; // only relevant when active
  onPress: () => void;
  top?: number;
  bottom?: number;
}

// ─────────────────────────────────────────────────────────────────────────────

export default function BadDayButton({ active, minutesLeft = 0, onPress, top, bottom }: Props) {
  // ── Scale pulse ──────────────────────────────────────────────────────────
  const pulseAnim = useRef(new Animated.Value(1)).current;

  // ── Glow pulse (shadowOpacity, JS-driven) ────────────────────────────────
  const glowAnim = useRef(new Animated.Value(0.3)).current;

  useEffect(() => {
    if (active) {
      const dur = pulseDuration(minutesLeft);

      const scaleLoop = Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim, { toValue: 1.06, duration: dur, useNativeDriver: true }),
          Animated.timing(pulseAnim, { toValue: 1,    duration: dur, useNativeDriver: true }),
        ]),
      );

      const glowLoop = Animated.loop(
        Animated.sequence([
          Animated.timing(glowAnim, { toValue: 0.9,  duration: dur, useNativeDriver: false }),
          Animated.timing(glowAnim, { toValue: 0.55, duration: dur, useNativeDriver: false }),
        ]),
      );

      scaleLoop.start();
      glowLoop.start();
      return () => {
        scaleLoop.stop();
        glowLoop.stop();
      };
    } else {
      pulseAnim.setValue(1);
      glowAnim.setValue(0.3);
    }
  }, [active, minutesLeft, pulseAnim, glowAnim]);

  // ── Countdown progress (0 = no time, 1 = full hour) ─────────────────────
  // useNativeDriver: false — we need to drive layout (width %).
  const progressAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (!active) {
      progressAnim.setValue(1);
      return;
    }
    const target = stripWidthFraction(minutesLeft);
    Animated.timing(progressAnim, {
      toValue: target,
      duration: 600,
      useNativeDriver: false,
    }).start();
  }, [active, minutesLeft, progressAnim]);

  // Percentage string output — '0%' … '100%'
  const stripWidthPct = progressAnim.interpolate({
    inputRange:  [0, 1],
    outputRange: ['0%', '100%'],
    extrapolate: 'clamp',
  });

  // Dynamic colours (JS-driven, updates on each minutesLeft tick)
  const accentColor = active ? countdownColor(minutesLeft) : COLOR_FULL;
  const borderColor = active ? accentColor : '#c084a0';
  const shadowColor = active ? accentColor : '#000';

  return (
    <Animated.View
      style={[
        styles.wrap,
        top !== undefined ? { top } : { bottom },
        {
          transform: [{ scale: pulseAnim }],
          shadowColor,
          shadowOpacity: glowAnim,
          shadowRadius: 8,
          shadowOffset: { width: 0, height: 2 },
          elevation: 4,
        },
      ]}
    >
      <Pressable
        onPress={onPress}
        style={[
          styles.pill,
          active ? styles.pillActive : styles.pillIdle,
          { borderColor },
        ]}
        hitSlop={8}
      >
        {/* ── Label row ── */}
        <View style={styles.row}>
          <Text style={styles.emoji}>{active ? '🌸' : '😭'}</Text>
          <Text style={[styles.label, active ? styles.labelActive : styles.labelIdle]}>
            {active ? 'SHUT UP BITCH' : "I'M HAVING A BAD DAY"}
          </Text>
        </View>

        {/* ── Draining countdown strip (only when active) ── */}
        {active && (
          <View style={styles.stripTrack} pointerEvents="none">
            <Animated.View
              style={[styles.stripFill, { width: stripWidthPct, backgroundColor: accentColor }]}
            />
          </View>
        )}
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 12,
    zIndex: 60,
  },
  pill: {
    paddingHorizontal: 14,
    paddingTop: 9,
    paddingBottom: 7,
    borderRadius: 999,
    borderWidth: 1.5,
    overflow: 'hidden',
    minWidth: 140,
  },
  pillIdle: {
    backgroundColor: '#2a1a1f',
    borderColor: '#c084a0',
  },
  pillActive: {
    backgroundColor: '#0d2426',
    borderColor: '#2dd4bf',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  emoji: {
    fontSize: 16,
  },
  label: {
    fontSize: 11,
    fontFamily: 'Inter_700Bold',
    letterSpacing: 0.6,
  },
  labelIdle: {
    color: '#e0a0b8',
  },
  labelActive: {
    color: '#2dd4bf',
  },

  // ── Countdown strip ───────────────────────────────────────────────────────
  stripTrack: {
    width: '100%',
    height: 3,
    borderRadius: 2,
    marginTop: 5,
    backgroundColor: 'rgba(255,255,255,0.08)',
    overflow: 'hidden',
  },
  stripFill: {
    height: 3,
    borderRadius: 2,
  },
});
