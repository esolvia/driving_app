/**
 * RagingButton — floating pill that opens the "I'M RAGING" vent modal.
 *
 * Idle: pulsing red "🤬 I'M RAGING" pill.
 * Disabled: grayed out while a rant is already playing.
 */
import React, { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet, Text } from 'react-native';

interface Props {
  disabled?: boolean;
  top?: number;
  onPress: () => void;
}

export default function RagingButton({ disabled, top, onPress }: Props) {
  const pulseAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (disabled) {
      pulseAnim.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 1.06, duration: 650, useNativeDriver: true }),
        Animated.timing(pulseAnim, { toValue: 1, duration: 650, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [disabled, pulseAnim]);

  return (
    <Animated.View
      style={[styles.wrap, top !== undefined && { top }, { transform: [{ scale: pulseAnim }] }]}
    >
      <Pressable
        onPress={disabled ? undefined : onPress}
        style={[styles.pill, disabled ? styles.pillDisabled : styles.pillIdle]}
        hitSlop={8}
      >
        <Text style={styles.emoji}>🤬</Text>
        <Text style={[styles.label, disabled ? styles.labelDisabled : styles.labelIdle]}>
          I'M RAGING
        </Text>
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
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
    borderWidth: 1,
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  pillIdle: {
    backgroundColor: '#2a0a0a',
    borderColor: '#ef4444',
  },
  pillDisabled: {
    backgroundColor: '#1a1a1a',
    borderColor: '#444',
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
    color: '#ef4444',
  },
  labelDisabled: {
    color: '#555',
  },
});
