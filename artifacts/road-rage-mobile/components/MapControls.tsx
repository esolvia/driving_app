/**
 * MapControls — zoom in / zoom out buttons on the right side of the map.
 * During active navigation an optional hazard-report button also appears.
 * Styled to the premium nav design language: rounded floating stack,
 * strong shadow, brand-tinted press states.
 */
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import colors, { ui } from '@/constants/colors';

const c = colors.light;

interface Props {
  onZoomIn: () => void;
  onZoomOut: () => void;
  bottomOffset: number;
  /** When provided, a hazard-report button is shown (active navigation only). */
  onReport?: () => void;
  /** When provided, an ALPR camera-layer toggle button is shown. */
  onToggleCameras?: () => void;
  /** Whether the ALPR camera layer is currently on (drives button tint). */
  camerasOn?: boolean;
  /** When provided (only while the camera layer is on), a "report a camera
   *  here" button is shown directly below the camera-layer toggle. */
  onReportCamera?: () => void;
  /** When provided, a map-type (layers) button opens the Choose Map sheet. */
  onChooseMap?: () => void;
  /** When provided, a recenter button snaps back to the follow/street view —
   *  the one-tap "take me back to driving view" after panning around. */
  onRecenter?: () => void;
  // accepted but unused — kept so callers don't need changes
  onSettings?: () => void;
  showCompass?: boolean;
}

export default function MapControls({
  onZoomIn,
  onZoomOut,
  onReport,
  onToggleCameras,
  camerasOn,
  onReportCamera,
  onChooseMap,
  onRecenter,
  bottomOffset,
}: Props) {
  return (
    <View style={[styles.container, { bottom: bottomOffset }]}>
    {/* inner clip wrapper — keeps the iOS shadow un-clipped */}
    <View style={styles.clip}>
      {/* Recenter — snap back to the car / street-level driving view */}
      {onRecenter && (
        <>
          <Pressable
            testID="recenter-btn"
            onPress={onRecenter}
            style={({ pressed }) => [styles.btn, pressed && styles.btnPressed]}
            hitSlop={8}
          >
            <Feather name="navigation" size={18} color="#3b82f6" />
          </Pressable>
          <View style={styles.divider} />
        </>
      )}

      {/* Map type / layers — opens the Choose Map sheet */}
      {onChooseMap && (
        <>
          <Pressable
            testID="choose-map-btn"
            onPress={onChooseMap}
            style={({ pressed }) => [styles.btn, pressed && styles.btnPressed]}
            hitSlop={8}
          >
            <Feather name="layers" size={18} color={c.foreground} />
          </Pressable>
          <View style={styles.divider} />
        </>
      )}

      {/* Hazard report — only shown during active navigation */}
      {onReport && (
        <>
          <Pressable
            testID="hazard-report-btn"
            onPress={onReport}
            style={({ pressed }) => [styles.btn, pressed && styles.btnPressed]}
            hitSlop={8}
          >
            <Feather name="alert-triangle" size={18} color="#f59e0b" />
          </Pressable>
          <View style={styles.divider} />
        </>
      )}

      {/* ALPR camera-layer toggle */}
      {onToggleCameras && (
        <>
          <Pressable
            testID="camera-layer-btn"
            onPress={onToggleCameras}
            style={({ pressed }) => [styles.btn, pressed && styles.btnPressed]}
            hitSlop={8}
          >
            <Feather name="video" size={18} color={camerasOn ? '#7c3aed' : c.foreground} />
          </Pressable>
          <View style={styles.divider} />
        </>
      )}

      {/* Report a camera — only while the camera layer is on */}
      {onReportCamera && (
        <>
          <Pressable
            testID="report-camera-btn"
            onPress={onReportCamera}
            style={({ pressed }) => [styles.btn, pressed && styles.btnPressed]}
            hitSlop={8}
          >
            <Feather name="plus-circle" size={18} color="#7c3aed" />
          </Pressable>
          <View style={styles.divider} />
        </>
      )}

      <Pressable
        testID="zoom-in-btn"
        onPress={onZoomIn}
        style={({ pressed }) => [styles.btn, pressed && styles.btnPressed]}
        hitSlop={8}
      >
        <Text style={styles.symbol}>+</Text>
      </Pressable>

      <View style={styles.divider} />

      <Pressable
        testID="zoom-out-btn"
        onPress={onZoomOut}
        style={({ pressed }) => [styles.btn, pressed && styles.btnPressed]}
        hitSlop={8}
      >
        <Text style={styles.symbol}>−</Text>
      </Pressable>
    </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    right: 12,
    borderRadius: ui.radiusCtl + 2,
    zIndex: 50,
    ...ui.shadowStrong,
  },
  // inner clip wrapper — keeps the iOS shadow un-clipped
  clip: {
    backgroundColor: 'rgba(18,18,18,0.94)',
    borderRadius: ui.radiusCtl + 2,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.10)',
    overflow: 'hidden',
  },
  btn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnPressed: {
    backgroundColor: ui.pressTint,
    transform: [{ scale: 0.94 }],
  },
  divider: {
    height: 1,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  symbol: {
    fontSize: 22,
    fontWeight: '400',
    color: c.foreground,
    lineHeight: 26,
    includeFontPadding: false,
  },
});
