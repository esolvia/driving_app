/**
 * JerkReportModal — dedicated bottom sheet for reporting a jerk driver.
 * Three instant-submit options: no scroll, no confirmation needed.
 */
import React from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import colors from '@/constants/colors';

const c = colors.light;

export type JerkType = 'cut_me_off' | 'brake_checked' | 'idiot';

export const JERK_OPTIONS: Array<{ kind: JerkType; emoji: string; label: string; note: string }> = [
  { kind: 'cut_me_off',    emoji: '🚗💨', label: 'CUT ME OFF',          note: 'Cut Me Off' },
  { kind: 'brake_checked', emoji: '🛑😤', label: 'BRAKE-CHECKED ME',     note: 'Brake-Checked Me' },
  { kind: 'idiot',         emoji: '🤡🚘', label: 'DRIVING LIKE AN IDIOT', note: 'Driving Like an Idiot' },
];

interface Props {
  visible: boolean;
  onReport: (kind: JerkType, note: string) => void;
  onDismiss: () => void;
}

export default function JerkReportModal({ visible, onReport, onDismiss }: Props) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onDismiss}>
      <Pressable style={styles.overlay} onPress={onDismiss}>
        <Pressable style={styles.sheet}>
          <View style={styles.handle} />
          <Text style={styles.title}>🤬 REPORT A JERK</Text>
          <Text style={styles.sub}>
            What did this clown do? Tap once — Rager handles the rest.
          </Text>
          <View style={styles.optionList}>
            {JERK_OPTIONS.map((opt) => (
              <Pressable
                key={opt.kind}
                testID={`jerk-report-${opt.kind}`}
                style={styles.optionBtn}
                onPress={() => {
                  Haptics.notificationAsync(
                    Haptics.NotificationFeedbackType.Warning,
                  ).catch(() => {});
                  onReport(opt.kind, opt.note);
                }}
              >
                <Text style={styles.optionEmoji}>{opt.emoji}</Text>
                <Text style={styles.optionLabel}>{opt.label}</Text>
              </Pressable>
            ))}
          </View>
          <Pressable onPress={onDismiss} style={styles.cancel}>
            <Text style={styles.cancelText}>CANCEL</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: c.card,
    borderTopWidth: 2,
    borderTopColor: '#ef4444',
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 32,
  },
  handle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    backgroundColor: '#ef4444',
    borderRadius: 2,
    marginBottom: 16,
  },
  title: {
    fontFamily: 'Inter_700Bold',
    fontSize: 18,
    color: '#ef4444',
    letterSpacing: 1.5,
    marginBottom: 4,
    textAlign: 'center',
  },
  sub: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    color: c.mutedForeground,
    marginBottom: 20,
    textAlign: 'center',
  },
  optionList: {
    gap: 12,
    marginBottom: 16,
  },
  optionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: '#1a0000',
    borderWidth: 1,
    borderColor: '#ef4444',
    paddingHorizontal: 20,
    paddingVertical: 18,
  },
  optionEmoji: {
    fontSize: 26,
  },
  optionLabel: {
    color: '#ef4444',
    fontFamily: 'Inter_700Bold',
    fontSize: 15,
    letterSpacing: 1,
    flex: 1,
  },
  cancel: {
    alignItems: 'center',
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: c.border,
    marginTop: 4,
  },
  cancelText: {
    color: c.mutedForeground,
    fontFamily: 'Inter_600SemiBold',
    fontSize: 13,
    letterSpacing: 1,
  },
});
