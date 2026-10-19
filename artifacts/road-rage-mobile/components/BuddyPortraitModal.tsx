/**
 * BuddyPortraitModal — a friendly bottom-sheet card that shows the driver's
 * companion ("buddy") anytime, not just during signup.
 *
 * Displays a large bundled portrait, the buddy's name (custom name if set,
 * else the sex-appropriate default), and their character role/tagline.
 *
 * Works for every character including the kid, dragon (single portrait),
 * and bad_kid. When the profile hasn't loaded or its fields are missing, it
 * degrades gracefully: the portrait is hidden and a generic buddy emoji is
 * shown in its place.
 */
import React from 'react';
import { Image, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import colors from '@/constants/colors';
import type { CharacterType, Sex, Ethnicity } from '@/contexts/WizardContext';
import { getCompanionPortrait } from '@/lib/companionPortraits';
import type { CompanionPortraitSource } from '@/lib/companionPortraitDisplay';
import {
  CHARACTER_LABELS,
  CHARACTER_TAGLINES,
  CHARACTER_EMOJIS,
  isCharacterType,
  resolveCompanionName,
} from '@/lib/companionMeta';

const c = colors.light;

export interface BuddyProfile {
  characterType: string | null;
  sex: string | null;
  ethnicity: string | null;
  /** Custom name the user gave their buddy, if any. */
  companionName: string | null;
  /** Resolved permanent object-storage URL, or null for bundled portraits. */
  portraitUrl: string | null;
}

interface Props {
  visible: boolean;
  onClose: () => void;
  profile: BuddyProfile | null;
  portraitSource?: CompanionPortraitSource | null;
  onPortraitError?: () => void;
}

/** Normalise a raw sex string into the Sex union (defaults to female). */
function normSex(raw: string | null): Sex {
  return raw === 'male' ? 'male' : raw === 'nonbinary' ? 'nonbinary' : 'female';
}

const VALID_ETHNICITIES: Ethnicity[] = [
  'black', 'white', 'east_asian', 'south_asian',
  'latino', 'middle_eastern', 'native_american',
];

export default function BuddyPortraitModal({
  visible,
  onClose,
  profile,
  portraitSource: selectedPortraitSource,
  onPortraitError,
}: Props) {
  const insets = useSafeAreaInsets();

  const characterType: CharacterType | null =
    profile && isCharacterType(profile.characterType) ? profile.characterType : null;

  const sex = normSex(profile?.sex ?? null);
  const rawEthnicity = profile?.ethnicity ?? null;
  const ethnicity: Ethnicity | null =
    rawEthnicity && (VALID_ETHNICITIES as string[]).includes(rawEthnicity)
      ? (rawEthnicity as Ethnicity)
      : null;

  // Portrait resolves for the dragon without ethnicity; every other character
  // needs a valid ethnicity. When unavailable we show the emoji fallback.
  const bundledPortraitSource =
    characterType != null && (characterType === 'dragon' || ethnicity != null)
      ? getCompanionPortrait(characterType, sex, (ethnicity ?? 'white') as Ethnicity)
      : null;
  const portraitSource = selectedPortraitSource ?? bundledPortraitSource;

  const displayName = characterType
    ? resolveCompanionName(characterType, sex, profile?.companionName ?? null)
    : 'Your Buddy';
  const roleLabel = characterType ? CHARACTER_LABELS[characterType] : 'Shotgun Buddy';
  const tagline = characterType ? CHARACTER_TAGLINES[characterType] : null;
  const fallbackEmoji = characterType ? CHARACTER_EMOJIS[characterType] : '🧑‍🤝‍🧑';

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} testID="buddy-modal-backdrop">
        <Pressable
          style={[styles.sheet, { paddingBottom: insets.bottom + 24 }]}
          onPress={(e) => e.stopPropagation()}
        >
          <View style={styles.handle} />

          <Pressable
            testID="buddy-modal-close"
            style={styles.closeBtn}
            onPress={onClose}
            hitSlop={12}
          >
            <Feather name="x" size={20} color={c.mutedForeground} />
          </Pressable>

          {/* Large portrait (or emoji fallback) */}
          <View style={styles.portraitWrap}>
            {portraitSource != null ? (
              <Image
                testID="buddy-modal-portrait"
                source={portraitSource}
                onError={onPortraitError}
                style={styles.portrait}
                resizeMode="cover"
              />
            ) : (
              <View testID="buddy-modal-fallback" style={[styles.portrait, styles.portraitFallback]}>
                <Text style={styles.fallbackEmoji}>{fallbackEmoji}</Text>
              </View>
            )}
          </View>

          {/* Name + role */}
          <Text style={styles.name} numberOfLines={1}>{displayName}</Text>
          <Text style={styles.role} numberOfLines={1}>{roleLabel}</Text>

          {/* Tagline */}
          {tagline && (
            <Text style={styles.tagline} numberOfLines={3}>{tagline}</Text>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const PORTRAIT_SIZE = 168;

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: c.card,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    borderColor: c.border,
    paddingHorizontal: 24,
    paddingTop: 12,
    alignItems: 'center',
  },
  handle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: c.border,
    marginBottom: 16,
  },
  closeBtn: {
    position: 'absolute',
    top: 14,
    right: 14,
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: c.muted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  portraitWrap: {
    width: PORTRAIT_SIZE,
    height: PORTRAIT_SIZE,
    borderRadius: PORTRAIT_SIZE / 2,
    borderWidth: 3,
    borderColor: c.primary,
    overflow: 'hidden',
    marginBottom: 18,
    backgroundColor: c.muted,
  },
  portrait: {
    width: '100%',
    height: '100%',
  },
  portraitFallback: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  fallbackEmoji: {
    fontSize: 72,
  },
  name: {
    fontSize: 24,
    fontFamily: 'Inter_700Bold',
    fontWeight: '700',
    color: c.foreground,
    textAlign: 'center',
  },
  role: {
    fontSize: 14,
    fontFamily: 'Inter_600SemiBold',
    fontWeight: '600',
    color: c.primary,
    textAlign: 'center',
    marginTop: 4,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  tagline: {
    fontSize: 15,
    color: c.mutedForeground,
    fontStyle: 'italic',
    textAlign: 'center',
    marginTop: 14,
    lineHeight: 21,
  },
});
