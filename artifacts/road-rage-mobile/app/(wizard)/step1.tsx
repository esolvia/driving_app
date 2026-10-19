/**
 * Step 1 — Choose Your Companion Type
 * 8 character cards with name, tagline, and description.
 */
import React, { useState } from 'react';
import {
  ScrollView,
  View,
  Text,
  Pressable,
  StyleSheet,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import colors from '@/constants/colors';
import {
  useWizard,
  type CharacterType,
  KID_SAFE_CHARACTERS,
} from '@/contexts/WizardContext';
import PaywallModal from '@/components/PaywallModal';
import { useRageAuth } from '@/context/AuthContext';
import { useSubscription } from '@/lib/revenuecat';
import { hasPremiumAccess, requiresCharacterPaywall } from '@/lib/premiumAccess';

const c = colors.light;

interface Character {
  id: CharacterType;
  emoji: string;
  name: string;
  tagline: string;
  description: string;
}

const CHARACTERS: Character[] = [
  {
    id: 'karen',
    emoji: '😤',
    name: 'Karen',
    tagline: '"I will absolutely be speaking to a manager about this traffic"',
    description: 'Road rage, outrage, dark humor, and pure chaos. The original.',
  },
  {
    id: 'best_friend',
    emoji: '😊',
    name: 'Best Friend',
    tagline: '"Girl / Man, I\'ve been waiting all day for this drive"',
    description: 'Warm, gossipy, supportive. Fills every silence with chatter.',
  },
  {
    id: 'reverend',
    emoji: '✝️',
    name: 'The Reverend',
    tagline: '"The Lord did not intend for this merge lane"',
    description: 'Spiritual and moral — from gentle wisdom to fire-and-brimstone.',
  },
  {
    id: 'comedian',
    emoji: '🎤',
    name: 'The Comedian',
    tagline: '"I\'ve got a bit about this exact exit ramp"',
    description: 'Roasts everything. Nothing is sacred. Keeps it light.',
  },
  {
    id: 'coach',
    emoji: '🏋️',
    name: 'The Coach',
    tagline: '"This traffic is a gift. Here\'s why."',
    description: 'Motivational. Turns every setback into a lesson. High energy.',
  },
  {
    id: 'spouse',
    emoji: '💍',
    name: 'Spouse / Partner',
    tagline: '"I\'m not saying anything. I\'m just noting the speed limit."',
    description: 'Ranges from loving to passive-aggressive depending on your settings.',
  },
  {
    id: 'enemy',
    emoji: '😈',
    name: 'The Enemy',
    tagline: '"You made that turn the wrong way. Again."',
    description: 'Antagonistic but secretly on your side. Pushes back on everything.',
  },
  {
    id: 'professor',
    emoji: '🎓',
    name: 'The Professor',
    tagline: '"Fascinating. Did you know this interchange was built in 1967?"',
    description: 'Intellectual. Every drive becomes a learning moment. Dry wit.',
  },
  {
    id: 'zen',
    emoji: '🧘',
    name: 'The Zen Guide',
    tagline: '"Breathe in... the traffic is not in your way. It is the way."',
    description: 'Calm, meditative, soothing. Turns every drive into a moving meditation.',
  },
  {
    id: 'motivator',
    emoji: '🔥',
    name: 'The Motivator',
    tagline: '"You were BORN for this meeting. Now DRIVE like it!"',
    description: 'Pure inspiration. Pumps you up for whatever you\'re driving toward.',
  },
  {
    id: 'tour_guide',
    emoji: '🗺️',
    name: 'The Tour Guide',
    tagline: '"Ohh, you\'re gonna love this — that bridge? 1892. Survived three floods."',
    description: 'Your road-trip buddy who knows every town, diner, and scenic detour worth taking.',
  },
  {
    id: 'kid',
    emoji: '🧒',
    name: 'The Kid',
    tagline: '"Ooooh look a doggie! Wanna play I-Spy? I spy something GREEN!"',
    description: 'A cheerful little road buddy who plays games, tells silly stories, and makes up goofy songs. 100% kid-safe.',
  },
  {
    id: 'dragon',
    emoji: '🐉',
    name: 'Blaze the Dragon',
    tagline: '"RAAAWR! Wanna hear an epic dragon tale? Also — got any snacks?"',
    description: 'A big, friendly, treasure-loving dragon who tells epic-but-silly tales and sings goofy songs. Gentle giant, never scary.',
  },
  {
    id: 'bad_kid',
    emoji: '😜',
    name: 'The Prankster',
    tagline: '"Heheh, betcha can\'t spot 5 red cars before the next light — GO!"',
    description: 'A giggly, mischievous kid who\'s always plotting harmless pranks and silly dares. Cheeky but kind — and reminds you to drive safe.',
  },
  {
    id: 'catladies',
    emoji: '🐱',
    name: 'Two Crazy Cat Ladies',
    tagline: '"Turn left ahead — ooh, and did you know cats have 32 muscles in each ear?"',
    description: 'Jae & Adrienne ride shotgun together — two warm, funny best friends trading cat facts, cat-care wisdom, and cozy banter the whole drive.',
  },
];

export default function Step1() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { settings, updateSettings } = useWizard();
  const { user } = useRageAuth();
  const { isSubscribed, isLoading: isSubscriptionLoading } = useSubscription();
  const [paywallTargetCharacter, setPaywallTargetCharacter] = useState<CharacterType | null>(null);
  const isPremium = hasPremiumAccess(!!user?.isFoundingMember, isSubscribed);
  const isPremiumStatusLoading = !user?.isFoundingMember && isSubscriptionLoading;

  const applySelection = (id: CharacterType) => {
    // Kid-safe characters must always stay 100% clean — force both spice
    // levels to none the moment one is selected (the profanity + sexual-content
    // wizard pages are also hidden for them).
    // Switching to a DIFFERENT character clears the companion name so step7
    // auto-assigns the new character's default (#stale-companion-name):
    // keeping the old name meant a driver who moved from Karen to the Cat
    // Ladies still saw — and had to say — "Karen" everywhere.
    const nameReset =
      settings.characterType != null && settings.characterType !== id
        ? { companionName: '' }
        : {};
    if (KID_SAFE_CHARACTERS.includes(id)) {
      updateSettings({
        characterType: id,
        profanityLevel: 'none',
        sexualContentLevel: 'none',
        ...nameReset,
      });
    } else {
      updateSettings({ characterType: id, ...nameReset });
    }
  };

  const select = (id: CharacterType) => {
    if (isPremiumStatusLoading && id !== 'karen') return;
    if (requiresCharacterPaywall(id, isPremium)) {
      setPaywallTargetCharacter(id);
      return;
    }
    applySelection(id);
  };

  const handleNext = () => {
    if (!settings.characterType) return;
    if (isPremiumStatusLoading && settings.characterType !== 'karen') return;
    if (requiresCharacterPaywall(settings.characterType, isPremium)) {
      setPaywallTargetCharacter(settings.characterType);
      return;
    }
    router.push('/(wizard)/step2' as any);
  };

  return (
    <View style={styles.root}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 100 }]}
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.title}>CHOOSE YOUR COMPANION</Text>
        <Text style={styles.sub}>
          {isPremiumStatusLoading ? 'Checking premium access…' : "Who's riding shotgun?"}
        </Text>

        {CHARACTERS.map((ch) => {
          const active = settings.characterType === ch.id;
          return (
            <Pressable
              key={ch.id}
              testID={`wizard-character-${ch.id}`}
              onPress={() => select(ch.id)}
              disabled={isPremiumStatusLoading && ch.id !== 'karen'}
              style={[
                styles.card,
                active && styles.cardActive,
                isPremiumStatusLoading && ch.id !== 'karen' && { opacity: 0.55 },
              ]}
            >
              <View style={styles.cardLeft}>
                <Text style={styles.emoji}>{ch.emoji}</Text>
              </View>
              <View style={styles.cardBody}>
                <Text style={[styles.charName, active && styles.charNameActive]}>
                  {ch.name}
                </Text>
                <Text style={styles.tagline} numberOfLines={2}>
                  {ch.tagline}
                </Text>
                <Text style={styles.desc}>{ch.description}</Text>
              </View>
              {active && (
                <View style={styles.check}>
                  <Text style={styles.checkText}>✓</Text>
                </View>
              )}
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + 16 }]}>
        <Pressable
          testID="wizard-step1-next"
          style={[styles.nextBtn, settings.characterType == null && { opacity: 0.4 }]}
          disabled={settings.characterType == null}
          onPress={handleNext}
        >
          <Text style={styles.nextBtnText}>{settings.characterType == null ? 'PICK A COMPANION' : 'NEXT →'}</Text>
        </Pressable>
      </View>

      <PaywallModal
        visible={paywallTargetCharacter !== null}
        onClose={() => setPaywallTargetCharacter(null)}
        onSuccess={() => {
          if (paywallTargetCharacter) {
            applySelection(paywallTargetCharacter);
          }
          setPaywallTargetCharacter(null);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: c.background },
  scroll: { flex: 1 },
  content: { padding: 20, gap: 12 },
  title: {
    fontFamily: 'Inter_700Bold',
    fontSize: 22,
    color: c.foreground,
    letterSpacing: 2,
    marginBottom: 4,
  },
  sub: {
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    color: c.mutedForeground,
    marginBottom: 8,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: c.card,
    borderWidth: 1,
    borderColor: c.border,
    padding: 14,
    gap: 12,
  },
  cardActive: {
    borderColor: c.primary,
    backgroundColor: '#1a0600',
  },
  cardLeft: {
    width: 44,
    height: 44,
    backgroundColor: c.secondary,
    justifyContent: 'center',
    alignItems: 'center',
  },
  emoji: { fontSize: 22 },
  cardBody: { flex: 1, gap: 3 },
  charName: {
    fontFamily: 'Inter_700Bold',
    fontSize: 15,
    color: c.foreground,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  charNameActive: { color: c.primary },
  tagline: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    color: c.mutedForeground,
    fontStyle: 'italic',
  },
  desc: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    color: c.secondaryForeground,
    marginTop: 2,
  },
  check: {
    width: 24,
    height: 24,
    backgroundColor: c.primary,
    justifyContent: 'center',
    alignItems: 'center',
  },
  checkText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 14,
    color: '#fff',
  },
  footer: {
    padding: 20,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: c.border,
    backgroundColor: c.background,
  },
  nextBtn: {
    backgroundColor: c.primary,
    padding: 16,
    alignItems: 'center',
  },
  nextBtnText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 16,
    color: '#fff',
    letterSpacing: 2,
  },
});
