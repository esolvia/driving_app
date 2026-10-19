/**
 * GrudgeBar — shows Karen's accumulated grudge level (0–5) from past trips.
 *
 * A level-0 bar is hidden entirely so it never clutters a fresh install.
 * Levels 1–5 display as a row of 5 pips that fill left-to-right, going
 * from deep burgundy → bright blood-red as the driver's history gets worse.
 */
import React, { useEffect, useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { grudgeBadgeEmoji } from '../lib/grudge';

const LABELS: Record<number, string> = {
  1: 'She remembers.',
  2: "She's keeping score.",
  3: 'Karen holds grudges.',
  4: "You've made an enemy.",
  5: 'KAREN NEVER FORGETS.',
};

const PIP_COLORS: Record<number, string> = {
  1: '#7f1d1d',
  2: '#991b1b',
  3: '#b91c1c',
  4: '#dc2626',
  5: '#ef4444',
};

interface Props {
  level: number; // 0–5
}

export default function GrudgeBar({ level }: Props) {
  const clampedLevel = Math.max(0, Math.min(5, Math.round(level)));

  // Shake animation when level > 0 on first mount
  const shakeX = useSharedValue(0);
  const prevLevel = useRef(clampedLevel);

  useEffect(() => {
    if (clampedLevel > 0 && clampedLevel !== prevLevel.current) {
      shakeX.value = withSequence(
        withTiming(-4, { duration: 60 }),
        withTiming(4, { duration: 60 }),
        withTiming(-3, { duration: 60 }),
        withTiming(3, { duration: 60 }),
        withTiming(0, { duration: 60 }),
      );
    }
    prevLevel.current = clampedLevel;
  }, [clampedLevel, shakeX]);

  const shakeStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: shakeX.value }],
  }));

  if (clampedLevel === 0) return null;

  const pipColor = PIP_COLORS[clampedLevel] ?? '#ef4444';
  const label = LABELS[clampedLevel] ?? '';

  return (
    <Animated.View style={[styles.container, shakeStyle]}>
      {/* Icon + label */}
      <View style={styles.header}>
        <Text style={styles.skull}>{grudgeBadgeEmoji(clampedLevel)}</Text>
        <Text style={styles.label}>{label}</Text>
      </View>

      {/* Pip row */}
      <View style={styles.pipRow}>
        {Array.from({ length: 5 }).map((_, i) => (
          <View
            key={i}
            style={[
              styles.pip,
              i < clampedLevel
                ? [styles.pipFilled, { backgroundColor: pipColor }]
                : styles.pipEmpty,
            ]}
          />
        ))}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginHorizontal: 16,
    marginBottom: 8,
    backgroundColor: '#110000',
    borderWidth: 1,
    borderColor: '#3f0000',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  skull: {
    fontSize: 14,
  },
  label: {
    fontFamily: 'Inter_700Bold',
    fontSize: 11,
    color: '#ef4444',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    flex: 1,
  },
  pipRow: {
    flexDirection: 'row',
    gap: 6,
  },
  pip: {
    flex: 1,
    height: 6,
    borderRadius: 3,
  },
  pipFilled: {
    // backgroundColor set inline
  },
  pipEmpty: {
    backgroundColor: '#2a0000',
  },
});
