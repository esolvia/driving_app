/**
 * RagerQuoteCard — shareable quote card for "Share Rager's Best Moment".
 * Renders a fixed-width social-media-friendly card showing:
 *   • Road Rage branding
 *   • Rager emoji identity + voice character name
 *   • The quote in large italic text
 *   • Trip destination
 *   • Golden CLEAN RUN strip when applicable
 */
import React from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';


export const QUOTE_CARD_WIDTH = 360;

interface Props {
  /** The Rager quote to feature */
  quote: string;
  /** Voice/character label, e.g. "BITCH BETTY" */
  characterName: string;
  /** Trip destination shown at the bottom */
  destinationName: string;
  /** Show the golden CLEAN RUN strip */
  isClean: boolean;
  /** Avatar thumbnail CDN URL; null shows a character-initial placeholder */
  avatarThumb: string | null;
}

export default function RagerQuoteCard({
  quote,
  characterName,
  destinationName,
  isClean,
  avatarThumb,
}: Props) {
  return (
    <View style={styles.card}>
      {/* Branding bar */}
      <View style={styles.brandBar}>
        <Text style={styles.brandText}>🤬 ROAD RAGE</Text>
        <Text style={styles.brandSub}>NAVIGATOR</Text>
      </View>

      {/* Clean Run strip */}
      {isClean && (
        <View style={styles.cleanStrip}>
          <Feather name="check-circle" size={13} color="#1a1500" />
          <Text style={styles.cleanStripText}>CLEAN RUN — She had nothing to yell about. She hated it.</Text>
        </View>
      )}

      {/* Character identity */}
      <View style={styles.identityRow}>
        {avatarThumb ? (
          <Image source={{ uri: avatarThumb }} style={styles.avatarThumb} />
        ) : (
          <View style={styles.avatarInitial}>
            <Text style={styles.avatarInitialText}>{characterName.charAt(0)}</Text>
          </View>
        )}
        <View style={styles.identityMeta}>
          <Text style={styles.characterName}>{characterName}</Text>
          <Text style={styles.characterSub}>NAVIGATOR FROM HELL</Text>
        </View>
      </View>

      {/* Quote */}
      <View style={styles.quoteBlock}>
        <Text style={styles.quoteMarks}>"</Text>
        <Text style={[styles.quoteText, quote.length > 120 && styles.quoteTextLong]}>{quote}</Text>
        <Text style={[styles.quoteMarks, styles.quoteMarksClose]}>"</Text>
      </View>

      {/* Footer */}
      <View style={styles.footer}>
        <Feather name="map-pin" size={11} color="#6b6b6b" />
        <Text style={styles.footerDest} numberOfLines={1}>{destinationName}</Text>
        <Text style={styles.footerHash}>#NavigatorFromHell</Text>
      </View>
    </View>
  );
}

const RED = '#ef4444';
const GOLD = '#f59e0b';
const BG = '#0a0a0a';
const SURFACE = '#141414';
const BORDER = '#222';
const MUTED = '#6b6b6b';

const styles = StyleSheet.create({
  card: {
    width: QUOTE_CARD_WIDTH,
    backgroundColor: BG,
    borderWidth: 1,
    borderColor: BORDER,
  },
  brandBar: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
    backgroundColor: '#0e0e0e',
    borderBottomWidth: 1,
    borderBottomColor: BORDER,
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  brandText: {
    color: RED,
    fontFamily: 'Inter_700Bold',
    fontSize: 15,
    letterSpacing: 2,
  },
  brandSub: {
    color: MUTED,
    fontFamily: 'Inter_400Regular',
    fontSize: 10,
    letterSpacing: 3,
  },
  cleanStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: GOLD,
    paddingHorizontal: 18,
    paddingVertical: 7,
  },
  cleanStripText: {
    color: '#1a1500',
    fontFamily: 'Inter_700Bold',
    fontSize: 10,
    letterSpacing: 1,
    flex: 1,
  },
  identityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 18,
    paddingTop: 20,
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: BORDER,
  },
  avatarThumb: {
    width: 56,
    height: 56,
    borderWidth: 2,
    borderColor: RED,
    borderRadius: 4,
  },
  avatarInitial: {
    width: 56,
    height: 56,
    backgroundColor: '#1a0505',
    borderWidth: 2,
    borderColor: RED,
    borderRadius: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitialText: {
    color: RED,
    fontFamily: 'Inter_700Bold',
    fontSize: 24,
  },
  identityMeta: {
    gap: 3,
    flex: 1,
  },
  characterName: {
    color: '#ffffff',
    fontFamily: 'Inter_700Bold',
    fontSize: 17,
    letterSpacing: 1.5,
  },
  characterSub: {
    color: MUTED,
    fontFamily: 'Inter_400Regular',
    fontSize: 11,
    letterSpacing: 1,
  },
  quoteBlock: {
    paddingHorizontal: 18,
    paddingTop: 20,
    paddingBottom: 20,
    backgroundColor: SURFACE,
    borderBottomWidth: 1,
    borderBottomColor: BORDER,
  },
  quoteMarks: {
    color: RED,
    fontFamily: 'Inter_700Bold',
    fontSize: 40,
    lineHeight: 32,
  },
  quoteMarksClose: {
    textAlign: 'right',
  },
  quoteText: {
    color: '#ffffff',
    fontFamily: 'Inter_500Medium',
    fontSize: 18,
    lineHeight: 26,
    fontStyle: 'italic',
    paddingHorizontal: 4,
    paddingVertical: 6,
  },
  quoteTextLong: {
    fontSize: 14,
    lineHeight: 21,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  footerDest: {
    color: MUTED,
    fontFamily: 'Inter_400Regular',
    fontSize: 11,
    flex: 1,
  },
  footerHash: {
    color: RED,
    fontFamily: 'Inter_700Bold',
    fontSize: 10,
    letterSpacing: 1,
  },
});
