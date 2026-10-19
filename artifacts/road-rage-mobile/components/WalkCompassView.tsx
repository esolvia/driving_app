/**
 * Walking "point me" mode — full-screen camera passthrough with a compass
 * arrow overlaid, pointing at the next maneuver on the walking route.
 *
 * Hold the phone up: you see the real street through the camera, a big arrow
 * shows which way to walk, plus the next instruction and distance. Heading
 * comes from expo-location's compass watcher (true heading when available),
 * bearing from GPS position → next step. No AR anchoring — it's a smart
 * compass, which is all a walking arrow actually needs.
 *
 * Native only — the parent must not render this on web.
 */
import { Feather } from '@expo/vector-icons';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Location from 'expo-location';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import {
  arrowRotationDeg,
  pickWalkTarget,
  walkBearing,
  walkDistanceLabel,
  type LatLon,
  type WalkStep,
} from '@/lib/walkArrow';

type Props = {
  visible: boolean;
  onClose: () => void;
  /** Live walker position (GPS). */
  pos: LatLon | null;
  steps: readonly WalkStep[];
  /** Route-progress cursor — steps before this index are behind the walker. */
  nextStepIdx: number;
  destination: LatLon | null;
  destinationName?: string;
  /**
   * Called once whenever the targeted step index changes to a new maneuver
   * that has a speakable instruction. Returns true when the parent accepted
   * the line for playback, false when it was dropped (e.g. voice turn busy).
   * The component only commits its dedup ref on acceptance so a dropped line
   * can be retried on the next GPS tick instead of being silently lost.
   */
  onStepAnnounced?: (stepIdx: number, instruction: string) => boolean;
};

export default function WalkCompassView({
  visible,
  onClose,
  pos,
  steps,
  nextStepIdx,
  destination,
  destinationName,
  onStepAnnounced,
}: Props) {
  const [permission, requestPermission] = useCameraPermissions();
  const [heading, setHeading] = useState(0);
  const headingSubRef = useRef<Location.LocationSubscription | null>(null);
  // Set of step indices announced this session — cleared on close/trip-end.
  // A Set (not a single index) prevents re-speech when GPS jitter oscillates
  // pickWalkTarget between the lookback step and the forward step near a corner.
  const announcedStepsRef = useRef<Set<number>>(new Set<number>());

  useEffect(() => {
    if (!visible) return;
    if (!permission?.granted) requestPermission().catch(() => {});
    let cancelled = false;
    (async () => {
      try {
        const sub = await Location.watchHeadingAsync((h) => {
          // trueHeading is -1 when unavailable — fall back to magnetic.
          setHeading(h.trueHeading >= 0 ? h.trueHeading : h.magHeading);
        });
        if (cancelled) sub.remove();
        else headingSubRef.current = sub;
      } catch {
        // no compass — arrow stays north-up; distance/instruction still useful
      }
    })();
    return () => {
      cancelled = true;
      headingSubRef.current?.remove();
      headingSubRef.current = null;
      // Clear the announced-step set so re-opening the view re-speaks the current maneuver.
      announcedStepsRef.current = new Set<number>();
    };
  }, [visible, permission?.granted, requestPermission]);

  // Recompute the walk target whenever position or route cursor changes.
  // Placed before the early return so the effect below can safely reference it.
  const target = useMemo(
    () => (pos && destination ? pickWalkTarget(steps, pos, destination, nextStepIdx) : null),
    [pos, destination, steps, nextStepIdx],
  );

  // Speak each new maneuver once while the AR view is open.
  useEffect(() => {
    if (!visible || !onStepAnnounced) return;
    const { stepIdx, instruction } = target ?? { stepIdx: -2, instruction: undefined };
    // stepIdx -1 = destination (no instruction to speak); -2 = no target at all.
    if (stepIdx < 0 || !instruction) return;
    // Set-based dedup: once a step is spoken it is never re-spoken, even if
    // GPS jitter causes pickWalkTarget to oscillate back to it near a corner.
    if (announcedStepsRef.current.has(stepIdx)) return;
    // Only commit after the parent accepts — if speak() is busy (voice turn in
    // progress) it returns false and we leave the set uncommitted so the next
    // GPS tick retries automatically.
    const accepted = onStepAnnounced(stepIdx, instruction);
    if (accepted) announcedStepsRef.current.add(stepIdx);
  }, [visible, target, onStepAnnounced]);

  if (!visible) return null;

  const rotation =
    pos && target ? arrowRotationDeg(heading, walkBearing(pos, target.point)) : 0;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={styles.root}>
        {permission?.granted ? (
          <CameraView style={StyleSheet.absoluteFill} facing="back" />
        ) : (
          <View style={[StyleSheet.absoluteFill, styles.noCam]}>
            <Text style={styles.noCamText}>
              Camera is off — the arrow still points the right way.
            </Text>
          </View>
        )}

        {/* Direction arrow */}
        <View style={styles.arrowWrap} pointerEvents="none">
          <View style={[styles.arrowCircle, { transform: [{ rotate: `${rotation}deg` }] }]}>
            <Feather name="navigation-2" size={96} color="#fff" />
          </View>
        </View>

        {/* Next instruction + distance */}
        <View style={styles.infoCard} pointerEvents="none">
          <Text style={styles.infoDistance}>
            {target ? walkDistanceLabel(target.distanceM) : '—'}
          </Text>
          <Text style={styles.infoText} numberOfLines={2}>
            {target?.instruction ??
              (destinationName ? `Head toward ${destinationName}` : 'Head toward your destination')}
          </Text>
        </View>

        <Pressable testID="walk-compass-close" style={styles.closeBtn} onPress={onClose}>
          <Feather name="x" size={22} color="#fff" />
          <Text style={styles.closeText}>MAP</Text>
        </Pressable>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  noCam: { alignItems: 'center', justifyContent: 'center', padding: 32 },
  noCamText: { color: '#9ca3af', fontFamily: 'Inter_500Medium', fontSize: 14, textAlign: 'center' },
  arrowWrap: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
  arrowCircle: {
    width: 160,
    height: 160,
    borderRadius: 80,
    backgroundColor: 'rgba(0,0,0,0.45)',
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  infoCard: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 110,
    backgroundColor: 'rgba(0,0,0,0.65)',
    borderRadius: 16,
    padding: 16,
    alignItems: 'center',
  },
  infoDistance: { color: '#fff', fontFamily: 'Inter_700Bold', fontSize: 28 },
  infoText: {
    color: '#d1d5db',
    fontFamily: 'Inter_500Medium',
    fontSize: 15,
    marginTop: 4,
    textAlign: 'center',
  },
  closeBtn: {
    position: 'absolute',
    top: 54,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  closeText: { color: '#fff', fontFamily: 'Inter_700Bold', fontSize: 13, letterSpacing: 1.2 },
});
