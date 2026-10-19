/**
 * HazardReportModal — bottom sheet for reporting a new road hazard.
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
import { HAZARD_META, type HazardKind } from '@/lib/hazardsApi';

const c = colors.light;

const KINDS: HazardKind[] = ['jerk', 'camera', 'accident', 'police', 'hazard', 'closure'];

interface Props {
  visible: boolean;
  onReport: (kind: HazardKind) => void;
  onDismiss: () => void;
}

export default function HazardReportModal({ visible, onReport, onDismiss }: Props) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onDismiss}>
      <Pressable style={styles.overlay} onPress={onDismiss}>
        <Pressable style={styles.sheet}>
          <View style={styles.handle} />
          <Text style={styles.title}>REPORT A HAZARD</Text>
          <Text style={styles.sub}>Your report helps other drivers.  Rager appreciates nothing.</Text>
          <View style={styles.grid}>
            {KINDS.map((kind) => {
              const meta = HAZARD_META[kind];
              return (
                <Pressable
                  key={kind}
                  testID={`hazard-report-${kind}`}
                  style={styles.kindBtn}
                  onPress={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
                    onReport(kind);
                  }}
                >
                  <Text style={styles.kindEmoji}>{meta.emoji}</Text>
                  <Text style={styles.kindLabel}>{meta.label}</Text>
                </Pressable>
              );
            })}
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
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: c.card,
    borderTopWidth: 1,
    borderTopColor: c.border,
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 32,
  },
  handle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    backgroundColor: c.border,
    borderRadius: 2,
    marginBottom: 16,
  },
  title: {
    fontFamily: 'Inter_700Bold',
    fontSize: 16,
    color: c.foreground,
    letterSpacing: 1.5,
    marginBottom: 4,
  },
  sub: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    color: c.mutedForeground,
    marginBottom: 20,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 16,
  },
  kindBtn: {
    width: '30%',
    aspectRatio: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.background,
    borderWidth: 1,
    borderColor: c.border,
    gap: 6,
  },
  kindEmoji: { fontSize: 24 },
  kindLabel: {
    color: c.foreground,
    fontFamily: 'Inter_600SemiBold',
    fontSize: 10,
    textAlign: 'center',
    letterSpacing: 0.5,
  },
  cancel: {
    alignItems: 'center',
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  cancelText: {
    color: c.mutedForeground,
    fontFamily: 'Inter_600SemiBold',
    fontSize: 13,
    letterSpacing: 1,
  },
});
