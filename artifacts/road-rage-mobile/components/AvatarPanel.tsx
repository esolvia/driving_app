/**
 * Live avatar panel — a small corner overlay showing the LiveAvatar stream.
 * Video (and the avatar's voice) arrive via a LiveKit viewer page rendered
 * in a WebView (native) or iframe (web). Speech is driven server-side.
 */
import React from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { Feather } from '@expo/vector-icons';
import colors from '@/constants/colors';

const c = colors.light;

/**
 * Official idle loop of the same character (animated webp, black background).
 * Shown instantly while the live session connects, so there's never dead air;
 * the viewer page crossfades to the live feed once real frames arrive.
 */
export const IDLE_LOOP_URL =
  'https://files2.heygen.ai/avatar/v3/fe78bf59639d4eb2ade0cde74cee984b_55790/preview_talk_1.webp';

let NativeWebView: React.ComponentType<{
  source: { uri: string };
  style?: object;
  mediaPlaybackRequiresUserAction?: boolean;
  allowsInlineMediaPlayback?: boolean;
  javaScriptEnabled?: boolean;
}> | null = null;
if (Platform.OS !== 'web') {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  NativeWebView = require('react-native-webview').WebView;
}

interface Props {
  viewerUrl: string | null;
  starting: boolean;
  onClose?: () => void;
  width?: number;
  height?: number;
}

export default function AvatarPanel({
  viewerUrl,
  starting,
  onClose,
  width,
  height,
}: Props) {
  return (
    <View
      style={[
        styles.panel,
        width !== undefined && height !== undefined ? { width, height } : null,
      ]}
    >
      {starting || !viewerUrl ? (
        <Image
          source={{ uri: IDLE_LOOP_URL }}
          style={styles.idleLoop}
          contentFit="cover"
          autoplay
        />
      ) : Platform.OS === 'web' ? (
        <iframe
          src={viewerUrl}
          style={{ width: '100%', height: '100%', border: 'none', background: '#000' }}
          allow="autoplay"
          title="Shotgun Navigator avatar"
        />
      ) : NativeWebView ? (
        <NativeWebView
          source={{ uri: viewerUrl }}
          style={styles.webview}
          mediaPlaybackRequiresUserAction={false}
          allowsInlineMediaPlayback
          javaScriptEnabled
        />
      ) : null}
      {onClose ? (
        <Pressable testID="avatar-close" onPress={onClose} style={styles.closeBtn} hitSlop={8}>
          <Feather name="x" size={14} color={c.foreground} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    width: 118,
    height: 158,
    backgroundColor: '#000',
    overflow: 'hidden',
  },
  webview: { flex: 1, backgroundColor: '#000' },
  idleLoop: { flex: 1, backgroundColor: '#000' },
  closeBtn: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 20,
    height: 20,
    backgroundColor: 'rgba(10,10,10,0.7)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
