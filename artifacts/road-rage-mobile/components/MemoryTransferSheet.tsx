/**
 * MemoryTransferSheet — bottom sheet asking whether the new companion should
 * inherit the existing companion's memory summary.
 */
import React from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import colors from '@/constants/colors';

const c = colors.light;

interface Props {
  visible: boolean;
  oldName: string;
  newName: string;
  onTransfer: () => void;
  onFresh: () => void;
  onDismiss: () => void;
}

export default function MemoryTransferSheet({
  visible,
  oldName,
  newName,
  onTransfer,
  onFresh,
  onDismiss,
}: Props) {
  const insets = useSafeAreaInsets();

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onDismiss}
    >
      <Pressable style={styles.overlay} onPress={onDismiss}>
        <Pressable
          style={[styles.sheet, { paddingBottom: insets.bottom + 20 }]}
          onPress={(e) => e.stopPropagation()}
        >
          <View style={styles.handle} />

          <Text style={styles.title}>MEMORY TRANSFER</Text>

          <Text style={styles.body}>
            Want <Text style={styles.highlight}>{newName}</Text> to know what{' '}
            <Text style={styles.oldName}>{oldName}</Text> already knows about you?
          </Text>

          <Text style={styles.detail}>
            This includes things like your name, your family, your usual commute, and other facts{' '}
            {oldName} picked up over time. {newName} won't remember your past conversations —
            just the facts about your life.
          </Text>

          <Pressable
            testID="memory-transfer-yes"
            style={styles.yesBtn}
            onPress={onTransfer}
          >
            <Text style={styles.yesBtnText}>
              YES — {newName.toUpperCase()} GETS THE MEMORIES
            </Text>
          </Pressable>

          <Pressable
            testID="memory-transfer-no"
            style={styles.noBtn}
            onPress={onFresh}
          >
            <Text style={styles.noBtnText}>
              NO — {newName.toUpperCase()} STARTS FRESH
            </Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.7)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: c.card,
    borderTopWidth: 1,
    borderTopColor: c.border,
    padding: 24,
    gap: 14,
  },
  handle: {
    width: 36,
    height: 3,
    backgroundColor: c.border,
    alignSelf: 'center',
    marginBottom: 8,
  },
  title: {
    fontFamily: 'Inter_700Bold',
    fontSize: 18,
    color: c.foreground,
    letterSpacing: 2,
  },
  body: {
    fontFamily: 'Inter_400Regular',
    fontSize: 15,
    color: c.foreground,
    lineHeight: 22,
  },
  highlight: {
    fontFamily: 'Inter_700Bold',
    color: c.primary,
  },
  oldName: {
    fontFamily: 'Inter_600SemiBold',
    color: c.mutedForeground,
  },
  detail: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    color: c.mutedForeground,
    lineHeight: 18,
  },
  yesBtn: {
    backgroundColor: c.primary,
    padding: 16,
    alignItems: 'center',
    marginTop: 4,
  },
  yesBtnText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 13,
    color: '#fff',
    letterSpacing: 1,
  },
  noBtn: {
    padding: 14,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: c.border,
  },
  noBtnText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 13,
    color: c.mutedForeground,
    letterSpacing: 1,
  },
});
