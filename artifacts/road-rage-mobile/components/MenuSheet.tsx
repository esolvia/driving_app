/**
 * MenuSheet — slides up from the bottom, surfaces every built feature.
 *
 * Items:
 *   My Enemies  → navigate to /enemies (add rivals, send mean greetings)
 *   I'm Raging  → RagingModal (vent to Karen, she goes nuclear for ~60s)
 *   Last Trip   → TripReportCard for the most recent completed drive
 *   Get to Know You / Review Answers → personal companion interview
 *   Settings    → rage level, voice, account panel
 */
import React, { useEffect, useRef } from 'react';
import {
  Animated,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import KarenLogo from '@/components/KarenLogo';
import { Feather } from '@expo/vector-icons';

interface MenuItem {
  emoji: string;
  title: string;
  sub: string;
  onPress: () => void;
  disabled?: boolean;
  danger?: boolean;
}

interface Props {
  visible: boolean;
  hasLastTrip: boolean;
  /** Display name of the active companion (neutral "Buddy" until loaded). */
  companionName?: string;
  onClose: () => void;
  onEnemies: () => void;
  onRaging: () => void;
  onLastTrip: () => void;
  onInterview: () => void;
  onSettings: () => void;
  onQuoteOfDay: () => void;
}

export default function MenuSheet({
  visible,
  hasLastTrip,
  companionName = 'Buddy',
  onClose,
  onEnemies,
  onRaging,
  onLastTrip,
  onInterview,
  onSettings,
  onQuoteOfDay,
}: Props) {
  const insets = useSafeAreaInsets();
  const slideY = useRef(new Animated.Value(400)).current;
  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (visible) {
      Animated.parallel([
        Animated.timing(opacity, { toValue: 1, duration: 180, useNativeDriver: true }),
        Animated.spring(slideY, { toValue: 0, damping: 22, stiffness: 280, useNativeDriver: true }),
      ]).start();
    } else {
      Animated.parallel([
        Animated.timing(opacity, { toValue: 0, duration: 150, useNativeDriver: true }),
        Animated.timing(slideY, { toValue: 400, duration: 160, useNativeDriver: true }),
      ]).start();
    }
  }, [visible, opacity, slideY]);

  const items: MenuItem[] = [
    {
      emoji: '👋',
      title: 'Poke a Friend',
      sub: 'Their navigator delivers it. In character. From you.',
      onPress: () => { onClose(); setTimeout(onEnemies, 200); },
    },
    {
      emoji: '💬',
      title: 'Quote of the Day',
      sub: `Text ${companionName}'s best line to a friend.`,
      onPress: () => { onClose(); setTimeout(onQuoteOfDay, 200); },
    },
    {
      emoji: '🤬',
      title: "I'm Raging",
      sub: `Vent to ${companionName}. All that fury, on your side.`,
      onPress: () => { onClose(); setTimeout(onRaging, 200); },
    },
    {
      emoji: '🏆',
      title: 'Last Trip Report',
      sub: hasLastTrip ? 'See your verdict. Own your shame.' : 'No trips yet — go drive badly.',
      onPress: () => { onClose(); setTimeout(onLastTrip, 200); },
      disabled: !hasLastTrip,
    },
    {
      emoji: '🫱',
      title: 'Get to Know You',
      sub: 'Share a little so your companion knows you better.',
      onPress: () => { onClose(); setTimeout(onInterview, 200); },
    },
    {
      emoji: '⚙️',
      title: 'Settings',
      sub: 'Rage level, voice, account.',
      onPress: () => { onClose(); setTimeout(onSettings, 200); },
    },
  ];

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      onRequestClose={onClose}
    >
      {/* Scrim */}
      <Animated.View style={[styles.scrim, { opacity }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
      </Animated.View>

      {/* Sheet */}
      <Animated.View
        style={[
          styles.sheet,
          { paddingBottom: insets.bottom + 16, transform: [{ translateY: slideY }] },
        ]}
        pointerEvents="box-none"
      >
        {/* Handle */}
        <View style={styles.handle} />

        {/* Header */}
        <View style={styles.header}>
          {companionName === 'Karen' ? (
            <KarenLogo size={28} />
          ) : (
            <View style={{ width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: '#1f2937' }}>
              <Feather name="user" size={16} color="#9ca3af" />
            </View>
          )}
          <Text style={styles.headerTitle}>{companionName.toUpperCase()}'S MENU</Text>
        </View>

        {/* Items */}
        {items.map((item) => (
          <Pressable
            key={item.title}
            style={({ pressed }) => [
              styles.item,
              item.disabled && styles.itemDisabled,
              pressed && !item.disabled && styles.itemPressed,
            ]}
            onPress={item.onPress}
            disabled={item.disabled}
          >
            <Text style={styles.itemEmoji}>{item.emoji}</Text>
            <View style={styles.itemText}>
              <Text style={[styles.itemTitle, item.disabled && styles.itemTitleDisabled]}>
                {item.title}
              </Text>
              <Text style={styles.itemSub}>{item.sub}</Text>
            </View>
            {!item.disabled && (
              <Text style={styles.itemChevron}>›</Text>
            )}
          </Pressable>
        ))}
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  sheet: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: '#0f0f0f',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: 1,
    borderColor: '#222',
    paddingTop: 12,
    paddingHorizontal: 16,
    gap: 4,
  },
  handle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#333',
    alignSelf: 'center',
    marginBottom: 12,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderColor: '#1e1e1e',
    marginBottom: 8,
  },
  headerTitle: {
    fontFamily: 'Inter_700Bold',
    fontSize: 13,
    color: '#666',
    letterSpacing: 1.5,
  },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 14,
    paddingHorizontal: 4,
    borderRadius: 12,
  },
  itemDisabled: {
    opacity: 0.35,
  },
  itemPressed: {
    backgroundColor: '#1a1a1a',
  },
  itemEmoji: {
    fontSize: 26,
    width: 36,
    textAlign: 'center',
  },
  itemText: {
    flex: 1,
    gap: 2,
  },
  itemTitle: {
    fontFamily: 'Inter_700Bold',
    fontSize: 15,
    color: '#f5f5f5',
    letterSpacing: 0.3,
  },
  itemTitleDisabled: {
    color: '#555',
  },
  itemSub: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    color: '#666',
    lineHeight: 16,
  },
  itemChevron: {
    fontSize: 22,
    color: '#444',
    fontFamily: 'Inter_400Regular',
  },
});
