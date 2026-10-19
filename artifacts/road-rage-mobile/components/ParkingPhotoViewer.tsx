import React, { useCallback, useEffect } from 'react';
import { Modal, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  runOnJS,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getFocalZoomTranslation } from '../lib/photoZoom';

const MIN_SCALE = 1;
const MAX_SCALE = 6;

interface Props {
  visible: boolean;
  uri: string | null;
  onClose: () => void;
}

/**
 * Fullscreen photo viewer for the parked-car photo (#953).
 * Pinch to zoom, pan while zoomed, double-tap to toggle zoom,
 * single tap (when not zoomed) or the ✕ button to dismiss.
 */
export default function ParkingPhotoViewer({ visible, uri, onClose }: Props) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();

  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const savedTranslateX = useSharedValue(0);
  const savedTranslateY = useSharedValue(0);

  // Reset zoom/pan every time the viewer opens so a previous zoom doesn't linger.
  useEffect(() => {
    if (visible) {
      scale.value = 1;
      savedScale.value = 1;
      translateX.value = 0;
      translateY.value = 0;
      savedTranslateX.value = 0;
      savedTranslateY.value = 0;
    }
  }, [visible, scale, savedScale, translateX, translateY, savedTranslateX, savedTranslateY]);

  const clampPan = (s: number, tx: number, ty: number) => {
    'worklet';
    // Keep the image from being panned fully off-screen.
    const maxX = (width * (s - 1)) / 2;
    const maxY = (height * (s - 1)) / 2;
    return {
      x: Math.min(maxX, Math.max(-maxX, tx)),
      y: Math.min(maxY, Math.max(-maxY, ty)),
    };
  };

  const pinch = Gesture.Pinch()
    .onUpdate((e) => {
      const prev = scale.value;
      const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, savedScale.value * e.scale));
      scale.value = next;
      if (next !== prev) {
        // Zoom toward the pinch focal point, keeping the image point under the
        // fingers fixed. The helper applies t' = f - ratio * (f - t).
        const fx = e.focalX - width / 2;
        const fy = e.focalY - height / 2;
        const p = getFocalZoomTranslation({
          previousScale: prev,
          nextScale: next,
          focalX: fx,
          focalY: fy,
          translateX: translateX.value,
          translateY: translateY.value,
          viewportWidth: width,
          viewportHeight: height,
        });
        translateX.value = p.x;
        translateY.value = p.y;
      }
    })
    .onEnd(() => {
      savedScale.value = scale.value;
      if (scale.value <= MIN_SCALE + 0.01) {
        translateX.value = withTiming(0);
        translateY.value = withTiming(0);
        savedTranslateX.value = 0;
        savedTranslateY.value = 0;
      } else {
        const p = clampPan(scale.value, translateX.value, translateY.value);
        translateX.value = withTiming(p.x);
        translateY.value = withTiming(p.y);
        savedTranslateX.value = p.x;
        savedTranslateY.value = p.y;
      }
    });

  const pan = Gesture.Pan()
    .minPointers(1)
    .onUpdate((e) => {
      if (scale.value <= MIN_SCALE + 0.01) return;
      const p = clampPan(
        scale.value,
        savedTranslateX.value + e.translationX,
        savedTranslateY.value + e.translationY,
      );
      translateX.value = p.x;
      translateY.value = p.y;
    })
    .onEnd(() => {
      savedTranslateX.value = translateX.value;
      savedTranslateY.value = translateY.value;
    });

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd((e) => {
      if (scale.value > MIN_SCALE + 0.01) {
        scale.value = withTiming(1);
        savedScale.value = 1;
        translateX.value = withTiming(0);
        translateY.value = withTiming(0);
        savedTranslateX.value = 0;
        savedTranslateY.value = 0;
      } else {
        const next = 2.5;
        // Match pinch and wheel zoom: preserve the image point at the tap
        // location rather than always zooming around the image center.
        const fx = e.x - width / 2;
        const fy = e.y - height / 2;
        const ratio = next / scale.value;
        const p = clampPan(
          next,
          fx - ratio * (fx - translateX.value),
          fy - ratio * (fy - translateY.value),
        );
        scale.value = withTiming(next);
        savedScale.value = next;
        translateX.value = withTiming(p.x);
        translateY.value = withTiming(p.y);
        savedTranslateX.value = p.x;
        savedTranslateY.value = p.y;
      }
    });

  const singleTap = Gesture.Tap()
    .numberOfTaps(1)
    .requireExternalGestureToFail(doubleTap)
    .onEnd(() => {
      // Tap dismisses only when not zoomed in (otherwise taps are for navigation feel).
      if (scale.value <= MIN_SCALE + 0.01) {
        runOnJS(onClose)();
      }
    });

  const gesture = Gesture.Simultaneous(pinch, pan, Gesture.Exclusive(doubleTap, singleTap));

  // Web-only: mouse wheel / trackpad scroll zooms the photo (#973).
  const handleWheel = useCallback(
    (e: { preventDefault?: () => void; deltaY: number; clientX?: number; clientY?: number }) => {
      e.preventDefault?.();
      const prev = scale.value;
      const factor = Math.exp(-e.deltaY * 0.002);
      const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, prev * factor));
      scale.value = next;
      savedScale.value = next;
      if (next <= MIN_SCALE + 0.01) {
        translateX.value = 0;
        translateY.value = 0;
        savedTranslateX.value = 0;
        savedTranslateY.value = 0;
      } else {
        // Zoom toward the cursor: keep the image point under the pointer fixed.
        // Screen point p relates to translation t and scale s (center origin) by
        // p = t + s * c, so keeping p fixed across s -> s' gives
        // t' = p - (s'/s) * (p - t).
        const px = (e.clientX ?? width / 2) - width / 2;
        const py = (e.clientY ?? height / 2) - height / 2;
        const ratio = next / prev;
        const rawX = px - ratio * (px - translateX.value);
        const rawY = py - ratio * (py - translateY.value);
        const maxX = (width * (next - 1)) / 2;
        const maxY = (height * (next - 1)) / 2;
        const tx = Math.min(maxX, Math.max(-maxX, rawX));
        const ty = Math.min(maxY, Math.max(-maxY, rawY));
        translateX.value = tx;
        translateY.value = ty;
        savedTranslateX.value = tx;
        savedTranslateY.value = ty;
      }
    },
    [width, height, scale, savedScale, translateX, translateY, savedTranslateX, savedTranslateY],
  );

  const wheelProps = Platform.OS === 'web' ? ({ onWheel: handleWheel } as object) : undefined;

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      { scale: scale.value },
    ],
  }));

  if (!uri) return null;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <GestureDetector gesture={gesture}>
          <Animated.View style={styles.imageWrap} collapsable={false} {...wheelProps}>
            <Animated.Image
              source={{ uri }}
              style={[styles.image, animatedStyle]}
              resizeMode="contain"
            />
          </Animated.View>
        </GestureDetector>
        <Pressable
          testID="parking-photo-close"
          style={[styles.closeBtn, { top: insets.top + 12 }]}
          onPress={onClose}
          hitSlop={12}
        >
          <Text style={styles.closeText}>✕</Text>
        </Pressable>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.96)',
  },
  imageWrap: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
  },
  image: {
    width: '100%',
    height: '100%',
  },
  closeBtn: {
    position: 'absolute',
    right: 16,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.15)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  closeText: {
    color: '#fff',
    fontSize: 18,
    fontWeight: '600',
  },
});
