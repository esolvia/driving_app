/**
 * TripReportCard — end-of-trip summary modal.
 * Shows rage score, stats, Rager's verdict, and share options.
 * Spec grades: 0–10=A, 11–30=B, 31–50=C, 51–75=D, 76+=F
 * Clean run (#49): golden badge + "Share Rager's Best Moment" button for score
 * ≤ CLEAN_RUN_MAX_SCORE, zero wrong turns, zero speeding.
 */
import React, { useRef, useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { Feather } from '@expo/vector-icons';
import colors, { ui } from '@/constants/colors';
import { formatDistance, formatDuration } from '@/lib/nav';
import type { TripSummary } from '@/lib/tripHistory';
import { grade } from '@/lib/tripGrade';
import { buildTripReportShareText } from '@/lib/tripReportShareText';
import { useRage } from '@/contexts/RageContext';
import { resolveQuoteCardProps } from '@/lib/quoteCardProps';
import RagerQuoteCard from '@/components/RagerQuoteCard';
import { sendQuoteText } from '@/lib/rageApi';
import { pickBestMomentQuote } from '@/lib/bestMomentQuote';
import { didTripHaveBadDay } from '@/lib/tripReportBadDay';
const c = colors.light;

interface Props {
  visible: boolean;
  trip: TripSummary | null;
  onDismiss: () => void;
  /** Called when user taps "Drive Again" — should reset search state. */
  onDriveAgain?: () => void;
  /** Called when user taps "Go Somewhere New" — clears destination/route/query. */
  onGoSomewhereNew?: () => void;
  /** Development capture helper; normal trip reports keep the slide animation. */
  disableAnimation?: boolean;
}


export default function TripReportCard({ visible, trip, onDismiss, onDriveAgain, onGoSomewhereNew, disableAnimation = false }: Props) {
  const cardRef = useRef<View>(null);
  const quoteCardRef = useRef<View>(null);

  const { resolvedAvatarId } = useRage();
  const { characterName, avatarThumb } = resolveQuoteCardProps(resolvedAvatarId);

  // "Text quote to a friend" box — phone digits only (no +1, it's implied).
  const [showTextBox, setShowTextBox] = useState(false);
  const [friendDigits, setFriendDigits] = useState('');
  // Synchronous one-shot guard: state updates land on the next render, so a
  // rapid double-tap on SEND could otherwise fire two texts.
  const sendFiredRef = useRef(false);

  // Reset the box whenever the report is hidden so a dismissed card never
  // reopens with a stale half-typed number.
  React.useEffect(() => {
    if (!visible) {
      setShowTextBox(false);
      setFriendDigits('');
    }
  }, [visible]);

  if (!trip) return null;
  const { letter, color } = grade(trip.rageScore);
  const isClean = Boolean(trip.cleanRun);
  const isWalking = trip.travelMode === 'walking';
  const hadBadDay = didTripHaveBadDay(trip);

  /** Share card as image (native) or fall back to text (web/error). */
  const handleShare = async () => {
    Haptics.selectionAsync().catch(() => {});

    // Attempt image capture on native platforms
    if (Platform.OS !== 'web') {
      try {
        const { captureRef } = await import('react-native-view-shot');
        const Sharing = await import('expo-sharing');
        const uri = await captureRef(cardRef, { format: 'png', quality: 1 });
        if (await Sharing.isAvailableAsync()) {
          await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: 'Share your Shotgun Navigator Report Card' });
          return;
        }
      } catch {
        // fall through to text share
      }
    }

    // Text fallback (web or when image capture fails)
    try {
      await Share.share({
        message: buildTripReportShareText(trip),
      });
    } catch {
      // dismissed
    }
  };

  /** Share the last Rager quote as a styled card image (#49). */
  const handleShareBestMoment = async () => {
    Haptics.selectionAsync().catch(() => {});
    const quote = pickBestMomentQuote(trip.lastRagerQuote, trip.finalVerdict);

    // Attempt image capture of the dedicated quote card on native platforms
    if (Platform.OS !== 'web') {
      try {
        const { captureRef } = await import('react-native-view-shot');
        const Sharing = await import('expo-sharing');
        const uri = await captureRef(quoteCardRef, { format: 'png', quality: 1 });
        if (await Sharing.isAvailableAsync()) {
          await Sharing.shareAsync(uri, {
            mimeType: 'image/png',
            dialogTitle: "Share Rager's Best Moment",
          });
          return;
        }
      } catch {
        // fall through to text share
      }
    }

    // Text-only fallback
    try {
      await Share.share({
        message:
          `🤬 Rager's Best Moment from my Shotgun Navigator trip to ${trip.destinationName || 'Unknown destination'}:\n\n` +
          `"${quote}"\n\n` +
          `${isClean ? '✓ CLEAN RUN — She had nothing to yell about. She hated it.' : `Grade: ${letter} · Rage Score: ${trip.rageScore}/100`}`,
      });
    } catch {
      // dismissed
    }
  };

  /**
   * Text the quote to a friend — strictly fire-and-forget. One request, no
   * await, no retry, no error UI: the box closes immediately and we're done
   * whether or not the text actually landed (freeze-avoidance by design).
   */
  const handleSendQuoteText = () => {
    if (sendFiredRef.current) return;
    sendFiredRef.current = true;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    const digits = friendDigits.replace(/\D/g, '');
    if (digits.length === 10) {
      const quotes = trip.quotes?.length
        ? trip.quotes
        : [pickBestMomentQuote(trip.lastRagerQuote, trip.finalVerdict)];
      sendQuoteText(`+1${digits}`, quotes, characterName);
    }
    setShowTextBox(false);
    setFriendDigits('');
  };

  const handleCancelQuoteText = () => {
    Haptics.selectionAsync().catch(() => {});
    setShowTextBox(false);
    setFriendDigits('');
  };

  const handleDriveAgain = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    onDismiss();
    onDriveAgain?.();
  };

  const handleGoSomewhereNew = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    onDismiss();
    onGoSomewhereNew?.();
  };

  const handleDone = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    onDismiss();
  };

  const quote = pickBestMomentQuote(trip.lastRagerQuote, trip.finalVerdict);

  const content = (
    <>
      {/*
        Off-screen quote card — rendered here so react-native-view-shot can
        capture it as a PNG. Positioned far off-screen so it is never visible
        but is fully laid out (required for captureRef to work correctly).
      */}
      <View
        ref={quoteCardRef}
        collapsable={false}
        style={styles.offScreen}
      >
        <RagerQuoteCard
          quote={quote}
          characterName={characterName}
          destinationName={trip.destinationName || 'Unknown destination'}
          isClean={isClean}
          avatarThumb={avatarThumb}
        />
      </View>

      <View style={styles.overlay}>
        {/* ViewShot target — wraps just the card content */}
        <View ref={cardRef} collapsable={false} style={styles.card}>
          {/* header */}
          <View style={[styles.header, isClean && styles.headerClean]}>
            <Text style={[styles.headerTitle, isClean && styles.headerTitleClean]}>TRIP REPORT</Text>
            <Text style={styles.headerSub}>{trip.destinationName || 'Unknown destination'}</Text>
          </View>

          {/* grade */}
          <View style={styles.gradeRow}>
            <View style={[styles.gradeBadge, { borderColor: color }]}>
              <Text style={[styles.gradeLetter, { color }]}>{letter}</Text>
            </View>
            <View style={styles.gradeStats}>
              <Text style={styles.rageScoreLabel}>RAGE SCORE</Text>
              <Text style={styles.rageScore}>{trip.rageScore}<Text style={styles.rageScoreMax}>/100</Text></Text>
            </View>
            {/* Clean Run badge (#49) */}
            {isClean && (
              <View style={styles.cleanBadge}>
                <Feather name="check" size={13} color="#f59e0b" />
                <Text style={styles.cleanBadgeText}>CLEAN RUN</Text>
              </View>
            )}
          </View>

          {/* Bad Day mode badge — suppressed on clean runs (clean badge takes priority) */}
          {hadBadDay && !isClean && (
            <View style={styles.badDayBanner}>
              <Text style={styles.badDayBannerText}>😤 Bad Day Mode was on — Rager went easy on you</Text>
            </View>
          )}

          {/* stats grid */}
          <View style={styles.statsGrid}>
            <View style={styles.statCell}>
              <Feather name="map" size={16} color={c.mutedForeground} />
              <Text style={styles.statVal}>{formatDistance(trip.distanceMeters)}</Text>
              <Text style={styles.statLbl}>Distance</Text>
            </View>
            <View style={styles.statDivider} />
            <View style={styles.statCell}>
              <Feather name="clock" size={16} color={c.mutedForeground} />
              <Text style={styles.statVal}>{formatDuration(trip.durationSeconds)}</Text>
              <Text style={styles.statLbl}>Duration</Text>
            </View>
            <View style={styles.statDivider} />
            <View style={styles.statCell}>
              <Feather name="navigation" size={16} color={trip.wrongTurns > 0 ? c.primary : c.mutedForeground} />
              <Text style={[styles.statVal, trip.wrongTurns > 0 && { color: c.primary }]}>{trip.wrongTurns}</Text>
              <Text style={styles.statLbl}>Wrong turns</Text>
            </View>
            <View style={styles.statDivider} />
            {/* Speeding stat — hidden in walking mode (#105) */}
            {!isWalking && (
              <View style={styles.statCell}>
                <Feather name="zap" size={16} color={trip.speedingEvents > 0 ? c.primary : c.mutedForeground} />
                <Text style={[styles.statVal, trip.speedingEvents > 0 && { color: c.primary }]}>{trip.speedingEvents}</Text>
                <Text style={styles.statLbl}>Speeding</Text>
              </View>
            )}
          </View>

          {/* verdict */}
          <View style={[styles.verdictCard, isClean && styles.verdictCardClean]}>
            <Text style={[styles.verdictLabel, isClean && styles.verdictLabelClean]}>RAGER'S VERDICT</Text>
            <Text style={styles.verdictText}>"{trip.finalVerdict}"</Text>
          </View>

          {/* actions */}
          <View style={styles.actionRow}>
            <Pressable
              style={styles.shareBtn}
              onPress={handleShare}
            >
              <Feather name="share-2" size={15} color={c.primary} />
              <Text style={styles.shareBtnText}>SHARE SHAME</Text>
            </Pressable>
            <Pressable
              testID="trip-report-drive-again"
              style={styles.driveAgainBtn}
              onPress={handleDriveAgain}
            >
              <Feather name="navigation" size={15} color={c.mutedForeground} />
              <Text style={styles.driveAgainBtnText}>{isWalking ? 'WALK AGAIN' : 'DRIVE AGAIN'}</Text>
            </Pressable>
            <Pressable
              testID="trip-report-dismiss"
              style={styles.doneBtn}
              onPress={handleDone}
            >
              <Text style={styles.doneBtnText}>DONE</Text>
            </Pressable>
          </View>

          {/* Go Somewhere New — clear destination and land on idle search */}
          <Pressable
            testID="trip-report-go-somewhere-new"
            style={styles.goSomewhereNewBtn}
            onPress={handleGoSomewhereNew}
          >
            <Feather name="search" size={14} color={c.mutedForeground} />
            <Text style={styles.goSomewhereNewText}>GO SOMEWHERE NEW</Text>
          </Pressable>

          {/* Share Rager's Best Moment — always available (#49) */}
          <Pressable
            style={styles.clipShareBtn}
            onPress={handleShareBestMoment}
            testID="share-best-moment"
          >
            <Feather name="mic" size={14} color="#f59e0b" />
            <Text style={styles.clipShareText}>SHARE RAGER'S BEST MOMENT</Text>
          </Pressable>

          {/* Text the quote to a friend's phone */}
          <Pressable
            style={styles.textFriendBtn}
            onPress={() => {
              Haptics.selectionAsync().catch(() => {});
              sendFiredRef.current = false;
              setShowTextBox(true);
            }}
            testID="text-quote-friend"
          >
            <Feather name="message-circle" size={14} color={c.mutedForeground} />
            <Text style={styles.textFriendText}>TEXT QUOTE TO A FRIEND</Text>
          </Pressable>
        </View>

        {/* Phone-number box — sends once and closes immediately, no waiting */}
        {showTextBox && (
          <View style={styles.textBoxOverlay}>
            <View style={styles.textBoxCard}>
              <Text style={styles.textBoxTitle}>TEXT THIS QUOTE</Text>
              <Text style={styles.textBoxQuote} numberOfLines={3}>
                AI picks {characterName}'s best line from this trip and texts
                it to your friend.
              </Text>
              <View style={styles.phoneRow}>
                <Text style={styles.phonePrefix}>+1</Text>
                <TextInput
                  style={styles.phoneInput}
                  value={friendDigits}
                  onChangeText={(t) => setFriendDigits(t.replace(/\D/g, '').slice(0, 10))}
                  keyboardType="phone-pad"
                  placeholder="Friend's number"
                  placeholderTextColor={c.mutedForeground}
                  maxLength={10}
                  autoFocus
                  testID="text-quote-phone-input"
                />
              </View>
              <View style={styles.textBoxActions}>
                <Pressable
                  style={styles.textBoxCancelBtn}
                  onPress={handleCancelQuoteText}
                  testID="text-quote-cancel"
                >
                  <Text style={styles.textBoxCancelText}>CANCEL</Text>
                </Pressable>
                <Pressable
                  style={[
                    styles.textBoxSendBtn,
                    friendDigits.length !== 10 && styles.textBoxSendBtnDisabled,
                  ]}
                  disabled={friendDigits.length !== 10}
                  onPress={handleSendQuoteText}
                  testID="text-quote-send"
                >
                  <Feather name="send" size={14} color="#fff" />
                  <Text style={styles.textBoxSendText}>SEND</Text>
                </Pressable>
              </View>
            </View>
          </View>
        )}
      </View>
    </>
  );
  if (disableAnimation) return <View style={styles.captureRoot}>{content}</View>;
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onDismiss}>
      {content}
    </Modal>
  );
}

const styles = StyleSheet.create({
  captureRoot: {
    flex: 1,
    backgroundColor: c.background,
  },
  offScreen: {
    position: 'absolute',
    top: -9999,
    left: -9999,
  },
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.75)',
    justifyContent: 'flex-end',
  },
  card: {
    backgroundColor: c.card,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.10)',
    borderTopLeftRadius: ui.radiusCard,
    borderTopRightRadius: ui.radiusCard,
    overflow: 'hidden',
    paddingBottom: 32,
    ...ui.shadowStrong,
  },
  header: {
    backgroundColor: '#0e0e0e',
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
  },
  headerClean: {
    backgroundColor: '#1a1500',
    borderBottomColor: '#92400e',
  },
  headerTitle: {
    color: c.primary,
    fontFamily: 'Inter_700Bold',
    fontSize: 13,
    letterSpacing: 3,
  },
  headerTitleClean: {
    color: '#f59e0b',
  },
  headerSub: {
    color: c.foreground,
    fontFamily: 'Inter_700Bold',
    fontSize: 20,
    marginTop: 4,
  },
  gradeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 20,
    paddingHorizontal: 20,
    paddingVertical: 20,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
  },
  gradeBadge: {
    width: 72,
    height: 72,
    borderWidth: 3,
    borderRadius: ui.radiusCtl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gradeLetter: { fontFamily: 'Inter_700Bold', fontSize: 36, lineHeight: 40 },
  gradeStats: { gap: 4, flex: 1 },
  rageScoreLabel: {
    color: c.mutedForeground,
    fontFamily: 'Inter_600SemiBold',
    fontSize: 10,
    letterSpacing: 2,
  },
  rageScore: { color: c.foreground, fontFamily: 'Inter_700Bold', fontSize: 40, lineHeight: 42 },
  rageScoreMax: { color: c.mutedForeground, fontFamily: 'Inter_400Regular', fontSize: 18 },
  cleanBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#1a1500',
    borderWidth: 1.5,
    borderColor: '#f59e0b',
    borderRadius: ui.radiusPill,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  cleanBadgeText: {
    color: '#f59e0b',
    fontFamily: 'Inter_700Bold',
    fontSize: 10,
    letterSpacing: 1.5,
  },
  badDayBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0d1a2e',
    borderBottomWidth: 1,
    borderBottomColor: '#1e3a5f',
    paddingVertical: 8,
    paddingHorizontal: 20,
  },
  badDayBannerText: {
    color: '#60a5fa',
    fontFamily: 'Inter_500Medium',
    fontSize: 11,
    letterSpacing: 0.5,
  },
  statsGrid: {
    flexDirection: 'row',
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
  },
  statCell: { flex: 1, alignItems: 'center', gap: 4 },
  statDivider: { width: 1, backgroundColor: c.border, marginVertical: 4 },
  statVal: { color: c.foreground, fontFamily: 'Inter_700Bold', fontSize: 16 },
  statLbl: { color: c.mutedForeground, fontFamily: 'Inter_400Regular', fontSize: 10 },
  verdictCard: {
    marginHorizontal: 20,
    marginVertical: 16,
    backgroundColor: '#0e0e0e',
    borderWidth: 1,
    borderColor: c.primary,
    padding: 14,
    gap: 6,
  },
  verdictCardClean: {
    borderColor: '#f59e0b',
  },
  verdictLabel: {
    color: c.primary,
    fontFamily: 'Inter_600SemiBold',
    fontSize: 10,
    letterSpacing: 2,
  },
  verdictLabelClean: {
    color: '#f59e0b',
  },
  verdictText: {
    color: c.foreground,
    fontFamily: 'Inter_500Medium',
    fontSize: 15,
    lineHeight: 22,
    fontStyle: 'italic',
  },
  actionRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 20,
  },
  shareBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: c.primary,
    paddingVertical: 13,
  },
  shareBtnText: { color: c.primary, fontFamily: 'Inter_700Bold', fontSize: 11, letterSpacing: 1 },
  driveAgainBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: c.border,
    paddingVertical: 13,
  },
  driveAgainBtnText: { color: c.mutedForeground, fontFamily: 'Inter_700Bold', fontSize: 11, letterSpacing: 1 },
  doneBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.primary,
    paddingVertical: 13,
  },
  doneBtnText: { color: c.primaryForeground, fontFamily: 'Inter_700Bold', fontSize: 13, letterSpacing: 1 },
  goSomewhereNewBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginHorizontal: 20,
    marginTop: 10,
    borderWidth: 1,
    borderColor: c.border,
    paddingVertical: 12,
  },
  goSomewhereNewText: {
    color: c.mutedForeground,
    fontFamily: 'Inter_700Bold',
    fontSize: 11,
    letterSpacing: 1,
  },
  clipShareBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    marginHorizontal: 20,
    marginTop: 10,
    borderWidth: 1,
    borderColor: '#92400e',
    paddingVertical: 12,
    backgroundColor: '#1a1500',
  },
  clipShareText: {
    color: '#f59e0b',
    fontFamily: 'Inter_700Bold',
    fontSize: 11,
    letterSpacing: 1.5,
  },
  textFriendBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    marginHorizontal: 20,
    marginTop: 10,
    borderWidth: 1,
    borderColor: c.border,
    paddingVertical: 12,
    backgroundColor: c.secondary,
  },
  textFriendText: {
    color: c.mutedForeground,
    fontFamily: 'Inter_700Bold',
    fontSize: 11,
    letterSpacing: 1.5,
  },
  textBoxOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    padding: 24,
  },
  textBoxCard: {
    backgroundColor: c.card,
    borderWidth: 1,
    borderColor: c.border,
    padding: 20,
    gap: 12,
  },
  textBoxTitle: {
    color: c.foreground,
    fontFamily: 'Inter_700Bold',
    fontSize: 13,
    letterSpacing: 2,
  },
  textBoxQuote: {
    color: c.mutedForeground,
    fontFamily: 'Inter_500Medium',
    fontSize: 13,
    fontStyle: 'italic',
    lineHeight: 18,
  },
  phoneRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.secondary,
  },
  phonePrefix: {
    color: c.foreground,
    fontFamily: 'Inter_700Bold',
    fontSize: 15,
    paddingHorizontal: 12,
  },
  phoneInput: {
    flex: 1,
    color: c.foreground,
    fontFamily: 'Inter_500Medium',
    fontSize: 15,
    paddingVertical: 12,
    paddingRight: 12,
  },
  textBoxActions: {
    flexDirection: 'row',
    gap: 10,
  },
  textBoxCancelBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: c.border,
  },
  textBoxCancelText: {
    color: c.mutedForeground,
    fontFamily: 'Inter_700Bold',
    fontSize: 11,
    letterSpacing: 1.5,
  },
  textBoxSendBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 12,
    backgroundColor: c.primary,
  },
  textBoxSendBtnDisabled: {
    opacity: 0.4,
  },
  textBoxSendText: {
    color: '#fff',
    fontFamily: 'Inter_700Bold',
    fontSize: 11,
    letterSpacing: 1.5,
  },
});
