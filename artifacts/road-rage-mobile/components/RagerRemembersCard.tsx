/**
 * RagerRemembersCard — shown at the start of the insult session if the driver
 * has a documented history of mistakes.  Rager references past sins.
 * This is NOT a modal; it's a small card shown in the map screen under the
 * search bar, auto-dismissed after a few seconds.
 */
import React, { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  FadeInDown,
  FadeOutUp,
} from 'react-native-reanimated';
import { Feather } from '@expo/vector-icons';
import colors from '@/constants/colors';

const c = colors.light;

interface Props {
  mistakes: string[];   // list of past-mistake strings
  onDismiss: () => void;
  /** Development capture helper; normal in-app cards keep their animations. */
  disableAnimation?: boolean;
}

export default function RagerRemembersCard({ mistakes, onDismiss, disableAnimation = false }: Props) {
  // Auto-dismiss after 8 seconds
  useEffect(() => {
    const t = setTimeout(onDismiss, 8000);
    return () => clearTimeout(t);
  }, [onDismiss]);

  if (!mistakes.length) return null;

  return (
    <Animated.View
      entering={disableAnimation ? undefined : FadeInDown.springify().damping(18)}
      exiting={disableAnimation ? undefined : FadeOutUp.duration(180)}
      style={styles.card}
    >
      <View style={styles.header}>
        <Feather name="zap" size={14} color={c.primary} />
        <Text style={styles.headerText}>RAGER REMEMBERS</Text>
        <Pressable onPress={onDismiss} hitSlop={8}>
          <Feather name="x" size={14} color={c.mutedForeground} />
        </Pressable>
      </View>
      {mistakes.slice(0, 2).map((m, i) => (
        <Text key={i} style={styles.mistake} numberOfLines={2}>{m}</Text>
      ))}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#1a0000',
    borderWidth: 1,
    borderColor: c.primary,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 4,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  headerText: {
    flex: 1,
    color: c.primary,
    fontFamily: 'Inter_700Bold',
    fontSize: 10,
    letterSpacing: 2,
  },
  mistake: {
    color: c.mutedForeground,
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    lineHeight: 17,
  },
});
