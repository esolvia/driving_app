/**
 * Step 3 — Choose Background / Cultural Voice
 * Shapes your companion's accent, expressions, and cultural references.
 */
import React from 'react';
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
import { useWizard, type CulturalVoice } from '@/contexts/WizardContext';

const c = colors.light;

interface BackgroundOption {
  id: CulturalVoice;
  emoji: string;
  label: string;
  description: string;
}

const BACKGROUNDS: BackgroundOption[] = [
  {
    id: 'american',
    emoji: '🇺🇸',
    label: 'American',
    description: 'Standard American. Neutral accent, everyday expressions, broadly relatable.',
  },
  {
    id: 'african_american',
    emoji: '✊',
    label: 'African American',
    description: 'Rich cultural voice, expressive language, and a lot of personality.',
  },
  {
    id: 'latino',
    emoji: '🌶️',
    label: 'Latino / Latina',
    description: 'Warm, spirited, and passionate. Occasional Spanish flair.',
  },
  {
    id: 'southern',
    emoji: '🤠',
    label: 'Southern US',
    description: 'Southern charm, slow drawl, and a whole lot of "bless your heart."',
  },
  {
    id: 'new_york',
    emoji: '🗽',
    label: 'New Yorker',
    description: 'Fast-talking, no-nonsense, and completely convinced they know a better route.',
  },
  {
    id: 'british',
    emoji: '🇬🇧',
    label: 'British',
    description: 'Dry wit, polite condescension, and impeccable vocabulary.',
  },
  {
    id: 'southern_baptist',
    emoji: '⛪',
    label: 'Southern Baptist',
    description: 'Fire, brimstone, and the Lord\'s own commentary on your driving.',
  },
];

export default function Step3() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { settings, updateSettings } = useWizard();

  return (
    <View style={styles.root}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 100 }]}
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.title}>PICK A BACKGROUND</Text>
        <Text style={styles.sub}>
          This shapes your buddy's accent, expressions, and cultural references.
        </Text>

        {BACKGROUNDS.map((bg) => {
          const active = settings.culturalVoice === bg.id;
          return (
            <Pressable
              key={bg.id}
              testID={`wizard-bg-${bg.id}`}
              onPress={() => updateSettings({ culturalVoice: bg.id })}
              style={[styles.card, active && styles.cardActive]}
            >
              <View style={styles.cardLeft}>
                <Text style={styles.emoji}>{bg.emoji}</Text>
              </View>
              <View style={styles.cardBody}>
                <Text style={[styles.label, active && styles.labelActive]}>{bg.label}</Text>
                <Text style={styles.desc}>{bg.description}</Text>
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
          testID="wizard-step3-next"
          style={styles.nextBtn}
          onPress={() => router.push('/(wizard)/step4' as any)}
        >
          <Text style={styles.nextBtnText}>NEXT →</Text>
        </Pressable>
        <Pressable style={styles.backBtn} onPress={() => router.back()}>
          <Text style={styles.backBtnText}>← BACK</Text>
        </Pressable>
      </View>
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
    alignItems: 'center',
    backgroundColor: c.card,
    borderWidth: 1,
    borderColor: c.border,
    padding: 14,
    gap: 14,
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
  cardBody: { flex: 1, gap: 4 },
  label: {
    fontFamily: 'Inter_700Bold',
    fontSize: 15,
    color: c.foreground,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  labelActive: { color: c.primary },
  desc: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    color: c.mutedForeground,
    lineHeight: 17,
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
    gap: 10,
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
  backBtn: { padding: 12, alignItems: 'center' },
  backBtnText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 14,
    color: c.mutedForeground,
    letterSpacing: 1,
  },
});
