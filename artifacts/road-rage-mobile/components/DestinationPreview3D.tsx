/**
 * DestinationPreview3D — full-screen photorealistic 3D flyover of the
 * destination (Google Photorealistic 3D Tiles via CesiumJS in a WebView).
 * Native implementation; see DestinationPreview3D.web.tsx for the iframe one.
 */
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { WebView } from 'react-native-webview';
import { fetch3DMapKey } from '@/lib/nav';
import { build3DPreviewHtml } from '@/lib/preview3dHtml';

interface Props {
  name: string;
  lat: number;
  lon: number;
  onClose: () => void;
}

export default function DestinationPreview3D({ name, lat, lon, onClose }: Props) {
  const [html, setHtml] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch3DMapKey().then((key) => {
      if (!alive) return;
      if (key) setHtml(build3DPreviewHtml(lat, lon, key));
      else setFailed(true);
    });
    return () => {
      alive = false;
    };
  }, [lat, lon]);

  return (
    <View style={styles.overlay} testID="preview-3d">
      {html ? (
        <WebView
          source={{ html }}
          originWhitelist={['*']}
          style={styles.web}
          javaScriptEnabled
          domStorageEnabled
          onMessage={(e) => {
            if (e.nativeEvent.data === 'error') setFailed(true);
          }}
        />
      ) : failed ? null : (
        <View style={styles.center}>
          <ActivityIndicator color="#f97316" size="large" />
        </View>
      )}
      {failed && (
        <View style={styles.center}>
          <Text style={styles.failText}>3D imagery isn't available for this spot yet.</Text>
        </View>
      )}
      {/* Header: place name + close */}
      <View style={styles.header} pointerEvents="box-none">
        <View style={styles.nameChip}>
          <Feather name="box" size={13} color="#f97316" />
          <Text style={styles.nameText} numberOfLines={1}>
            {name}
          </Text>
        </View>
        <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={10} testID="preview-3d-close">
          <Feather name="x" size={20} color="#fff" />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#000',
    zIndex: 300,
    elevation: 30,
  },
  web: { flex: 1, backgroundColor: '#000' },
  center: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
  failText: { color: '#e5e7eb', fontSize: 15, textAlign: 'center', paddingHorizontal: 32 },
  header: {
    position: 'absolute',
    top: 54,
    left: 14,
    right: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  nameChip: {
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(0,0,0,0.7)',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  nameText: { color: '#fff', fontSize: 14, fontWeight: '700', flexShrink: 1 },
  closeBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(0,0,0,0.7)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
