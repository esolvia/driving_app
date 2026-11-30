/**
 * IntroReveal — full-screen branded overlay for the once-per-cold-start
 * splash-to-map cinematic reveal.
 *
 * Renders on top of the map with the same background color as the OS splash
 * (#030307 on iOS) so launch reads as one continuous branded moment. The overlay
 * stays FULLY OPAQUE until the camera dive actually begins (`beginFade` flips
 * true — driven by map.tsx once location resolved and the high-altitude start
 * camera is set), then fades out in sync with the dive. A tap skips at any
 * point; if a usable location never arrives within INTRO_MAX_WAIT_MS the
 * overlay gives up ('timeout') so the branded jump is never exposed behind a
 * transparent overlay.
 *
 * Silent by design — the companion must never speak automatically at app
 * open (silent-startup rule).
 */
import React, { useCallback, useEffect, useRef } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import Animated, {
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import KarenLogo from '@/components/KarenLogo';
import { INTRO_FADE_MS, INTRO_MAX_WAIT_MS, introFadeDelayMs } from '@/lib/introReveal';

export type IntroDoneReason = 'finished' | 'skipped' | 'timeout';

export default function IntroReveal({
  beginFade,
  onDone,
}: {
  /** True once the camera dive has started — the cue to reveal the map. */
  beginFade: boolean;
  /** Called exactly once when the overlay is done. */
  onDone: (reason: IntroDoneReason) => void;
}) {
  const opacity = useSharedValue(1);
  const doneRef = useRef(false);
  const beganFadeRef = useRef(false);
  const mountedAtRef = useRef(Date.now());

  const finish = useCallback(
    (reason: IntroDoneReason) => {
      if (doneRef.current) return;
      doneRef.current = true;
      onDone(reason);
    },
    [onDone],
  );
  const finishNatural = useCallback(() => finish('finished'), [finish]);

  // Location watchdog: if the dive hasn't begun by the deadline, abandon the
  // cinematic (map.tsx falls back to the ordinary auto-zoom when GPS lands).
  useEffect(() => {
    const t = setTimeout(() => {
      if (!beganFadeRef.current) finish('timeout');
    }, INTRO_MAX_WAIT_MS);
    return () => clearTimeout(t);
  }, [finish]);

  // Begin the fade in sync with the camera dive, honoring the minimum
  // opaque hold so a near-instant GPS fix doesn't blink the logo away.
  useEffect(() => {
    if (!beginFade || beganFadeRef.current || doneRef.current) return;
    beganFadeRef.current = true;
    const delay = introFadeDelayMs(Date.now() - mountedAtRef.current);
    opacity.value = withDelay(
      delay,
      withTiming(0, { duration: INTRO_FADE_MS }, (finished) => {
        'worklet';
        if (finished) runOnJS(finishNatural)();
      }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [beginFade]);

  useEffect(() => () => cancelAnimation(opacity), [opacity]);

  const handleSkip = useCallback(() => {
    cancelAnimation(opacity);
    opacity.value = withTiming(0, { duration: 150 });
    finish('skipped');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finish]);

  const anim = useAnimatedStyle(() => ({ opacity: opacity.value }));

  return (
    <Animated.View style={[StyleSheet.absoluteFillObject, styles.overlay, anim]}>
      <Pressable
        testID="intro-reveal-overlay"
        style={styles.press}
        onPress={handleSkip}
        accessibilityLabel="Skip intro"
      >
        <KarenLogo size={128} />
        <Text style={styles.wordmark}>SHOTGUN{'\n'}NAVIGATOR</Text>
        <Text style={styles.tagline}>Your AI backseat driver</Text>
        <Text style={styles.skipHint}>Tap to skip</Text>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    backgroundColor: '#030307',
    zIndex: 9999,
    elevation: 20,
  },
  press: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  wordmark: {
    marginTop: 20,
    color: '#f9fafb',
    fontSize: 30,
    lineHeight: 36,
    textAlign: 'center',
    fontFamily: 'Inter_700Bold',
    letterSpacing: 6,
  },
  tagline: {
    marginTop: 10,
    color: '#ef4444',
    fontSize: 13,
    letterSpacing: 2,
    textTransform: 'uppercase',
    fontFamily: 'Inter_600SemiBold',
  },
  skipHint: {
    position: 'absolute',
    bottom: 48,
    color: '#6b7280',
    fontSize: 12,
    letterSpacing: 1,
  },
});
