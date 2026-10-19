/**
 * WizardSlider — a custom horizontal slider for the companion creation wizard.
 * Works on iOS, Android, and web without any native slider package.
 */
import React, { useCallback, useRef, useState } from 'react';
import {
  PanResponder,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import colors from '@/constants/colors';

interface Props {
  value: number;          // 0–100
  onChange: (v: number) => void;
  onChangeEnd?: (v: number) => void;
  labelLeft: string;
  labelRight: string;
}

const c = colors.light;

export default function WizardSlider({ value, onChange, onChangeEnd, labelLeft, labelRight }: Props) {
  const [trackWidth, setTrackWidth] = useState(0);
  const trackWidthRef = useRef(0);
  const valueRef = useRef(value);
  valueRef.current = value;

  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    setTrackWidth(w);
    trackWidthRef.current = w;
  }, []);

  const clamp = (v: number) => Math.max(0, Math.min(100, Math.round(v)));

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (evt) => {
        const x = evt.nativeEvent.locationX;
        if (trackWidthRef.current > 0) {
          onChange(clamp((x / trackWidthRef.current) * 100));
        }
      },
      onPanResponderMove: (evt) => {
        const x = evt.nativeEvent.locationX;
        if (trackWidthRef.current > 0) {
          onChange(clamp((x / trackWidthRef.current) * 100));
        }
      },
      onPanResponderRelease: () => {
        onChangeEnd?.(valueRef.current);
      },
    }),
  ).current;

  const thumbPos = trackWidth > 0 ? (value / 100) * (trackWidth - THUMB_SIZE) : 0;

  return (
    <View style={styles.root}>
      <View style={styles.trackOuter} onLayout={onLayout} {...panResponder.panHandlers}>
        {/* Filled portion */}
        <View style={[styles.trackFill, { width: thumbPos + THUMB_SIZE / 2 }]} />
        {/* Thumb */}
        {trackWidth > 0 && (
          <View style={[styles.thumb, { left: thumbPos }]} />
        )}
      </View>
      <View style={styles.labels}>
        <Text style={styles.label}>{labelLeft}</Text>
        <Text style={styles.label}>{labelRight}</Text>
      </View>
    </View>
  );
}

const THUMB_SIZE = 24;

const styles = StyleSheet.create({
  root: {
    width: '100%',
    paddingHorizontal: 4,
  },
  trackOuter: {
    height: 32,
    justifyContent: 'center',
    backgroundColor: c.border,
    position: 'relative',
  },
  trackFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    backgroundColor: c.primary,
  },
  thumb: {
    position: 'absolute',
    top: (32 - THUMB_SIZE) / 2,
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    backgroundColor: c.foreground,
    borderWidth: 2,
    borderColor: c.primary,
  },
  labels: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 6,
  },
  label: {
    fontFamily: 'Inter_500Medium',
    fontSize: 11,
    color: c.mutedForeground,
    textTransform: 'uppercase',
  },
});
