/**
 * RageOMeter — live trip-score bar shown in the navigation HUD.
 * Pulses when rage is added.  Shows 0–100 fill + score number.
 * Tap to expand an overlay listing the last few rage events.
 */
import React, { useEffect, useState } from 'react';
import {
  AppState,
  Keyboard,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableWithoutFeedback,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import colors from '@/constants/colors';
import { rageColor } from '@/lib/rageOMeterColor';
import { rageLabel } from '@/lib/rageOMeterLabel';
import {
  computePanelMaxHeight,
  computePanelChromeHeight,
  computeEventListMaxHeight,
} from '@/lib/rageOMeterLayout';

const c = colors.light;

// RageEvent is defined in lib/rageEventHelpers (no React-Native deps) so Node
// test runners can import it directly. Re-exported here for backward compat.
import type { RageEvent } from '@/lib/rageEventHelpers';
import { relativeTime, createAppStateTimestampTimer } from '@/lib/rageEventHelpers';
export type { RageEvent };

interface Props {
  score: number;        // 0–100
  events?: RageEvent[]; // last N rage events for the overlay
  /** Opens the real event panel immediately for deterministic store captures. */
  initialExpanded?: boolean;
  /**
   * Distance from the top of the screen to the bottom of the NavigationHUD
   * (topOffset + measured HUD height via onLayout).  When provided, the
   * tap-to-expand panel is anchored immediately below the HUD instead of being
   * centred in the viewport, preventing it from covering the turn arrow on
   * narrow screens.
   */
  topInset?: number;
}
export default function RageOMeter({ score, events = [], initialExpanded = false, topInset }: Props) {
  const fill   = useSharedValue(0);
  const pulse  = useSharedValue(1);
  const prev   = useSharedValue(score);
  const [expanded, setExpanded] = useState(initialExpanded);
  const [now, setNow] = useState(() => Date.now());
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  const { height: screenHeight, fontScale } = useWindowDimensions();
  const { bottom: bottomInset } = useSafeAreaInsets();

  // This overlay can be opened while a destination or voice-search field
  // elsewhere in navigation still owns the keyboard. Keep its footer above the
  // keyboard instead of relying solely on the safe-area bottom inset.
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', (event) => {
      setKeyboardHeight(event.endCoordinates.height);
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => {
      setKeyboardHeight(0);
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  /**
   * When the panel is anchored below the HUD (`topInset` is set), cap its
   * height so it never extends beyond the safe-area bottom or keyboard.
   *   topInset + 8  = paddingTop applied to the backdrop
   *   bottomInset   = safe-area bottom (home-indicator / chin)
   *   keyboardHeight = visible software keyboard
   *   16            = breathing room above the bottom edge
   */
  const panelMaxHeight = computePanelMaxHeight(
    screenHeight,
    topInset,
    bottomInset,
    keyboardHeight,
  );
  const eventListMaxHeight = computeEventListMaxHeight(
    panelMaxHeight,
    computePanelChromeHeight(fontScale),
  );

  // Refresh relative timestamps every 30 s while the overlay is open and the
  // app is foregrounded. The helper owns the AppState subscription so closing
  // the panel also tears down the listener.
  useEffect(() => {
    if (expanded) {
      const timer = createAppStateTimestampTimer(setNow, AppState);
      timer.start();
      return () => timer.stop();
    }
  }, [expanded]);

  useEffect(() => {
    fill.value = withSpring(score / 100, { damping: 18, stiffness: 200 });
    if (score > prev.value) {
      pulse.value = withSequence(
        withTiming(1.15, { duration: 100 }),
        withTiming(1, { duration: 200 }),
      );
    }
    prev.value = score;
  }, [score, fill, pulse, prev]);

  const barStyle = useAnimatedStyle(() => ({
    width: `${fill.value * 100}%` as `${number}%`,
    backgroundColor: rageColor(fill.value),
  }));

  const containerStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pulse.value }],
  }));

  const label = rageLabel(score);

  const scoreColor = rageColor(score / 100);

  return (
    <>
      <Pressable
        onPress={() => setExpanded(true)}
        accessibilityLabel={`Rage-O-Meter: ${score}. Tap to see why.`}
        accessibilityRole="button"
      >
        <Animated.View style={[styles.container, containerStyle]}>
          <Text style={styles.flame}>🔥</Text>
          <View style={styles.track}>
            <Animated.View testID="rage-o-meter-fill" style={[styles.fill, barStyle]} />
          </View>
          <View style={styles.scoreBox}>
            <Text style={styles.scoreNum}>{score}</Text>
            <Text style={styles.scoreLabel}>{label}</Text>
          </View>
          {events.length > 0 && (
            <View style={styles.tapHint}>
              <Text style={styles.tapHintText}>▲</Text>
            </View>
          )}
        </Animated.View>
      </Pressable>

      {/* Tap-to-expand event log */}
      <Modal
        visible={expanded}
        transparent
        animationType={initialExpanded ? 'none' : 'fade'}
        onRequestClose={() => setExpanded(false)}
        statusBarTranslucent
      >
        <TouchableWithoutFeedback onPress={() => setExpanded(false)}>
          <View style={[styles.backdrop, topInset !== undefined && { justifyContent: 'flex-start', paddingTop: topInset + 8 }]}>
            <TouchableWithoutFeedback onPress={(e) => e.stopPropagation()}>
              <View style={[styles.panel, panelMaxHeight !== undefined && { maxHeight: panelMaxHeight }]}>
                {/* header */}
                <View style={styles.panelHeader}>
                  <Text style={styles.panelTitle}>🔥 Why Your Score Is {score}</Text>
                  <Pressable
                    onPress={() => setExpanded(false)}
                    hitSlop={12}
                    accessibilityLabel="Close"
                  >
                    <Text style={styles.closeBtn}>✕</Text>
                  </Pressable>
                </View>

                {/* score bar */}
                <View style={styles.panelBar}>
                  <View style={styles.panelTrack}>
                    <View
                      style={[
                        styles.panelFill,
                        { width: `${score}%` as `${number}%`, backgroundColor: scoreColor },
                      ]}
                    />
                  </View>
                  <Text style={[styles.panelScore, { color: scoreColor }]}>{score}</Text>
                </View>

                {/* event list */}
                {events.length === 0 ? (
                  <View style={styles.emptyState}>
                    <Text style={styles.emptyText}>No rage events yet. Don't get comfortable.</Text>
                  </View>
                ) : (
                  <ScrollView style={[styles.eventList, { maxHeight: eventListMaxHeight }]} bounces={false}>
                    {events.map((ev) => (
                      <View key={ev.id} style={styles.eventRow}>
                        <Text style={styles.eventIcon}>{ev.icon}</Text>
                        <View style={styles.eventMeta}>
                          <Text style={styles.eventLabel} numberOfLines={2}>{ev.label}</Text>
                          <Text style={styles.eventTime}>{relativeTime(ev.timestamp, now)}</Text>
                        </View>
                        <View style={[styles.ptsBadge, { borderColor: scoreColor }]}>
                          <Text style={[styles.ptsText, { color: scoreColor }]}>+{ev.pts}</Text>
                        </View>
                      </View>
                    ))}
                  </ScrollView>
                )}

                <Text style={styles.panelFooter}>Tap outside to dismiss</Text>
              </View>
            </TouchableWithoutFeedback>
          </View>
        </TouchableWithoutFeedback>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  flame: { fontSize: 14 },
  track: {
    flex: 1,
    height: 6,
    backgroundColor: c.border,
    overflow: 'hidden',
  },
  fill: { height: '100%' },
  scoreBox: { flexDirection: 'row', alignItems: 'baseline', gap: 3, minWidth: 60 },
  scoreNum: { color: c.foreground, fontFamily: 'Inter_700Bold', fontSize: 16 },
  scoreLabel: { color: c.mutedForeground, fontFamily: 'Inter_400Regular', fontSize: 10 },
  tapHint: {
    width: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tapHintText: { color: c.mutedForeground, fontSize: 8 },

  // modal
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  panel: {
    backgroundColor: '#111',
    borderWidth: 1,
    borderColor: c.border,
    width: '100%',
    maxWidth: 360,
    overflow: 'hidden',
  },
  panelHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
  },
  panelTitle: {
    color: c.foreground,
    fontFamily: 'Inter_700Bold',
    fontSize: 15,
    flex: 1,
  },
  closeBtn: {
    color: c.mutedForeground,
    fontSize: 16,
    paddingLeft: 12,
  },
  panelBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
  },
  panelTrack: {
    flex: 1,
    height: 8,
    backgroundColor: c.border,
    overflow: 'hidden',
  },
  panelFill: { height: '100%' },
  panelScore: { fontFamily: 'Inter_700Bold', fontSize: 20, minWidth: 30, textAlign: 'right' },
  // flex fills only the bounded space left by the panel chrome; maxHeight is
  // applied dynamically to reserve room for the footer on short screens.
  eventList: { flex: 1 },
  eventRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#1e1e1e',
  },
  eventIcon: { fontSize: 20, width: 28, textAlign: 'center' },
  eventMeta: { flex: 1, gap: 2 },
  eventLabel: {
    color: c.foreground,
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    lineHeight: 17,
  },
  eventTime: {
    color: c.mutedForeground,
    fontFamily: 'Inter_400Regular',
    fontSize: 11,
  },
  ptsBadge: {
    borderWidth: 1,
    paddingHorizontal: 6,
    paddingVertical: 2,
    minWidth: 38,
    alignItems: 'center',
  },
  ptsText: { fontFamily: 'Inter_700Bold', fontSize: 12 },
  emptyState: { padding: 20, alignItems: 'center' },
  emptyText: {
    color: c.mutedForeground,
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    textAlign: 'center',
  },
  panelFooter: {
    color: c.mutedForeground,
    fontFamily: 'Inter_400Regular',
    fontSize: 11,
    textAlign: 'center',
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
});
