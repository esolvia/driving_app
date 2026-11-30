/**
 * RagingModal — driver vents, Rager goes nuclear on their behalf for ~60s.
 *
 * States:
 *   idle       → tap mic to start recording
 *   recording  → tap 🛑 to stop early (auto-stops at 15s)
 *   transcribing → uploading + transcribing audio
 *   ranting    → Rager is generating + playing the rant
 *   error      → something broke
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { Audio } from 'expo-av';
import { startRecording, stopRecording, StreamingPcmPlayer } from '@/lib/audio';
import { transcribeClip } from '@/hooks/useWakeWord';
import { normalizeRantTranscript, splitSseBuffer, parseRantSsePart, finaliseRant, createRantGate } from '@/lib/rantHelpers';
import { registerSpeechInterruptTarget } from '@/lib/speechInterrupt';

type Stage = 'idle' | 'recording' | 'transcribing' | 'ranting' | 'error';

interface Props {
  visible: boolean;
  rageLevel: number;
  driverName?: string;
  /** When true, non-Karen companions rant protectively in character instead of going nuclear. */
  badDayMode?: boolean;
  /** Client-cached companion character type — server persona fallback. */
  characterHint?: string;
  onClose: () => void;
}

const API_BASE = `${process.env.EXPO_PUBLIC_API_SCHEME || 'https'}://${process.env.EXPO_PUBLIC_DOMAIN}/api`;
const MAX_RECORD_MS = 15_000;

const STAGE_TITLE: Record<Stage, string> = {
  idle:         'TELL ME WHAT HAPPENED',
  recording:    "I'M LISTENING...",
  transcribing: 'LOADING YOUR RAGE...',
  ranting:      'RAGER IS GOING OFF...',
  error:        'SOMETHING BLEW UP',
};

const STAGE_SUB: Record<Stage, string> = {
  idle:         'Tap the mic and let it out. I will handle the rest.',
  recording:    'Vent it. Tap 🛑 to stop early or wait 15 seconds.',
  transcribing: 'Transcribing your grievance...',
  ranting:      'Stand by. Nuclear launch in progress.',
  error:        'Rager broke something. Tap below to try again.',
};

export default function RagingModal({
  visible,
  rageLevel,
  driverName,
  badDayMode,
  characterHint,
  onClose,
}: Props) {
  const [stage, setStage] = useState<Stage>('idle');
  const recRef = useRef<Audio.Recording | null>(null);
  const autoStopRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  // Single-flight gate: blocks a second rant flow while one is in flight
  // (e.g. a second tap while finaliseRant is still awaiting play()).
  const rantGateRef = useRef(createRantGate());

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  // Reset to idle whenever modal becomes visible
  useEffect(() => {
    if (visible) setStage('idle');
  }, [visible]);

  const runRantFlow = useCallback(async (rec: Audio.Recording) => {
    recRef.current = null;
    if (!mountedRef.current) return;
    setStage('transcribing');

    let transcript: string;
    try {
      const clip = await stopRecording(rec);
      transcript = clip ? await transcribeClip(clip) : '';
    } catch {
      if (mountedRef.current) setStage('error');
      return;
    }

    // Fall back to a generic vent if no speech was detected
    transcript = normalizeRantTranscript(transcript);

    if (!mountedRef.current) return;
    setStage('ranting');

    // Start the serialized player before opening the stream. It waits for the
    // initial buffer internally, while audio chunks below make the reply
    // audible before the server has finished generating the full rant.
    const player = new StreamingPcmPlayer();
    const playPromise = player.play();
    // Barge-in (#barge-everywhere): the driver talking over the rant stops
    // it — same interrupt ear as every other companion speech path. No
    // spoken-text reference is available (audio-only stream), so the echo
    // filter runs against an empty baseline; the voice-chat session's
    // hardware AEC is the primary echo defence here.
    const unregister = registerSpeechInterruptTarget({
      getSpokenText: () => '',
      interrupt: () => player.stop(),
    });
    let ttsUnavailable = false;
    let streamFailed = false;
    try {
      const res = await fetch(`${API_BASE}/openai/rage/rant`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transcript, rageLevel, driverName, badDayMode: badDayMode ?? false, ...(characterHint ? { characterHint } : {}) }),
      });
      if (!res.ok || !res.body) throw new Error('rant request failed');

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let streamDone = false;
      while (!streamDone) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const { parts, remainder } = splitSseBuffer(buf);
        buf = remainder;
        for (const part of parts) {
          const msg = parseRantSsePart(part);
          if (!msg) continue;
          if (msg.done || msg.error) { streamDone = true; break; }
          if (msg.type === 'tts_unavailable') { ttsUnavailable = true; continue; }
          if (msg.type === 'audio' && msg.data) player.add(msg.data);
        }
      }
    } catch {
      streamFailed = true;
    } finally {
      // end() is required even when fetch or SSE parsing fails: otherwise
      // playPromise would keep waiting for chunks that will never arrive.
      player.end();
    }

    try {
      await playPromise;
      if (streamFailed || ttsUnavailable) {
        // Both TTS providers failed, or the stream failed before finishing —
        // show the error state rather than leaving the driver in silence.
        if (mountedRef.current) setStage('error');
        return;
      }
      // finaliseRant owns the existing close-on-finished and concurrent-close
      // semantics. Reuse the already-started play promise so it does not start
      // a second playback after the stream has settled.
      await finaliseRant({ play: () => playPromise }, onClose, () => mountedRef.current);
    } catch {
      if (mountedRef.current) setStage('error');
    } finally {
      unregister();
    }
  }, [rageLevel, driverName, badDayMode, characterHint, onClose]);

  // Single-flight wrapper: a second rant must be a no-op while one is still
  // in flight (finaliseRant may still be awaiting play()). Two concurrent
  // flows would race on onClose — double-dismiss or ghost audio playback.
  const processRecording = useCallback(async (rec: Audio.Recording) => {
    if (!rantGateRef.current.begin()) return;
    try {
      await runRantFlow(rec);
    } finally {
      rantGateRef.current.end();
    }
  }, [runRantFlow]);

  const handleMicPress = useCallback(async () => {
    if (stage === 'recording') {
      // stop early
      if (autoStopRef.current) { clearTimeout(autoStopRef.current); autoStopRef.current = null; }
      const rec = recRef.current;
      if (rec) await processRecording(rec);
      return;
    }
    if (stage !== 'idle') return;

    const rec = await startRecording({ metering: false });
    if (!rec) { setStage('error'); return; }
    recRef.current = rec;
    setStage('recording');

    // auto-stop at 15s
    autoStopRef.current = setTimeout(async () => {
      autoStopRef.current = null;
      const r = recRef.current;
      if (r) await processRecording(r);
    }, MAX_RECORD_MS);
  }, [stage, processRecording]);

  const handleClose = useCallback(() => {
    if (autoStopRef.current) { clearTimeout(autoStopRef.current); autoStopRef.current = null; }
    const rec = recRef.current;
    recRef.current = null;
    if (rec) rec.stopAndUnloadAsync().catch(() => {});
    setStage('idle');
    onClose();
  }, [onClose]);

  // Retry: clear the error state and let the driver record again from scratch.
  const handleRetry = useCallback(() => {
    setStage('idle');
  }, []);

  const busy = stage === 'transcribing' || stage === 'ranting';
  const isRecording = stage === 'recording';

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={handleClose}
    >
      <View style={styles.overlay}>
        <View style={styles.card}>
          {/* Header */}
          <Text style={styles.title}>{STAGE_TITLE[stage]}</Text>
          <Text style={styles.sub}>{STAGE_SUB[stage]}</Text>

          {/* Body */}
          {busy ? (
            <ActivityIndicator size="large" color="#ef4444" style={styles.spinner} />
          ) : (
            <Pressable
              onPress={handleMicPress}
              disabled={stage === 'error'}
              style={[
                styles.micBtn,
                isRecording && styles.micBtnRecording,
                stage === 'error' && styles.micBtnError,
              ]}
            >
              <Text style={styles.micEmoji}>
                {isRecording ? '🛑' : stage === 'error' ? '💥' : '🎤'}
              </Text>
              <Text style={styles.micLabel}>
                {isRecording ? 'TAP TO STOP' : stage === 'error' ? 'BROKEN' : 'TAP TO SPEAK'}
              </Text>
            </Pressable>
          )}

          {/* Footer */}
          {stage === 'error' && (
            <Pressable onPress={handleRetry} style={styles.retryBtn} hitSlop={8}>
              <Text style={styles.retryText}>TRY AGAIN</Text>
            </Pressable>
          )}
          {(stage === 'idle' || stage === 'error') && (
            <Pressable onPress={handleClose} style={styles.cancelBtn} hitSlop={8}>
              <Text style={styles.cancelText}>NEVER MIND</Text>
            </Pressable>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.75)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: '#0f0f0f',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#ef4444',
    padding: 28,
    alignItems: 'center',
    gap: 16,
  },
  title: {
    fontFamily: 'Inter_700Bold',
    fontSize: 18,
    color: '#ef4444',
    letterSpacing: 1,
    textAlign: 'center',
  },
  sub: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    color: '#aaa',
    textAlign: 'center',
    lineHeight: 18,
  },
  spinner: {
    marginVertical: 16,
  },
  micBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: '#1a0505',
    borderWidth: 2,
    borderColor: '#ef4444',
    gap: 6,
    marginVertical: 8,
  },
  micBtnRecording: {
    backgroundColor: '#2a0000',
    borderColor: '#ff6b6b',
  },
  micBtnError: {
    borderColor: '#555',
    backgroundColor: '#111',
  },
  micEmoji: {
    fontSize: 36,
  },
  micLabel: {
    fontFamily: 'Inter_700Bold',
    fontSize: 10,
    color: '#ef4444',
    letterSpacing: 0.8,
  },
  retryBtn: {
    paddingVertical: 10,
    paddingHorizontal: 28,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#ef4444',
    backgroundColor: '#1a0505',
  },
  retryText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 13,
    color: '#ef4444',
    letterSpacing: 1,
  },
  cancelBtn: {
    marginTop: 4,
  },
  cancelText: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    color: '#555',
    letterSpacing: 0.5,
  },
});
