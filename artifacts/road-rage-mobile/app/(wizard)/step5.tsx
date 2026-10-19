/**
 * Step 5 — Profanity Level
 * None / PG / PG-13 / R
 */
import React, { useEffect } from 'react';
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
import { useWizard, hidesSpicePages, type ProfanityLevel } from '@/contexts/WizardContext';

const c = colors.light;

interface ProfOption {
  id: ProfanityLevel;
  rating: string;
  label: string;
  description: string;
  example: string;
}

const PROF_OPTIONS: ProfOption[] = [
  {
    id: 'none',
    rating: '🟢',
    label: 'NONE',
    description: 'Clean language only. Not a single curse word, guaranteed. Your buddy keeps it completely G-rated.',
    example: '"Oh my goodness, that driver just cut us off! The nerve of some people."',
  },
  {
    id: 'mild',
    rating: '🟡',
    label: 'PG',
    description: 'Very occasional mild language — the kind your grandma might let slide. Mostly clean with a rare slip.',
    example: '"What the heck was that guy thinking? Jeez."',
  },
  {
    id: 'medium',
    rating: '🟠',
    label: 'PG-13',
    description: 'Some swearing when the situation calls for it. Nothing extreme, but they won\'t hold back when traffic gets real.',
    example: '"Are you kidding me right now? That guy is such an ass."',
  },
  {
    id: 'heavy',
    rating: '🔴',
    label: 'R',
    description: 'Strong language throughout. This is a full adult conversation. If colorful language bothers you, pick something above.',
    example: '"What the f*** is wrong with this guy?! Absolute idiot."',
  },
];

export default function Step5() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { settings, updateSettings } = useWizard();

  // Entry guard: kid-safe (and other clean) characters must never see the
  // profanity page. If we somehow land here — deep link, back-nav, hydrated
  // character change — redirect forward to the next appropriate step instead
  // of rendering the spice options.
  const skipSpice = hidesSpicePages(settings.characterType);
  useEffect(() => {
    if (skipSpice) {
      router.replace('/(wizard)/step-lang' as any);
    }
  }, [skipSpice, router]);
  if (skipSpice) return null;

  return (
    <View style={styles.root}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 100 }]}
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.title}>HOW MUCH SWEARING?</Text>
        <Text style={styles.sub}>
          Set the profanity level. This applies to your buddy only — say whatever you want.
        </Text>

        {PROF_OPTIONS.map((opt) => {
          const active = settings.profanityLevel === opt.id;
          return (
            <Pressable
              key={opt.id}
              testID={`wizard-prof-${opt.id}`}
              onPress={() => updateSettings({ profanityLevel: opt.id })}
              style={[styles.card, active && styles.cardActive]}
            >
              <View style={styles.cardHeader}>
                <Text style={styles.rating}>{opt.rating}</Text>
                <Text style={[styles.label, active && styles.labelActive]}>{opt.label}</Text>
                {active && (
                  <View style={styles.check}>
                    <Text style={styles.checkText}>✓</Text>
                  </View>
                )}
              </View>
              <Text style={styles.desc}>{opt.description}</Text>
              <View style={styles.exampleBox}>
                <Text style={styles.exampleLabel}>EXAMPLE</Text>
                <Text style={styles.example}>{opt.example}</Text>
              </View>
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + 16 }]}>
        <Pressable
          testID="wizard-step5-next"
          style={styles.nextBtn}
          onPress={() => router.push('/(wizard)/step6' as any)}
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
  content: { padding: 20, gap: 14 },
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
    backgroundColor: c.card,
    borderWidth: 1,
    borderColor: c.border,
    padding: 16,
    gap: 10,
  },
  cardActive: {
    borderColor: c.primary,
    backgroundColor: '#1a0600',
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  rating: { fontSize: 18 },
  label: {
    fontFamily: 'Inter_700Bold',
    fontSize: 16,
    color: c.foreground,
    letterSpacing: 1,
    flex: 1,
  },
  labelActive: { color: c.primary },
  check: {
    width: 24,
    height: 24,
    backgroundColor: c.primary,
    justifyContent: 'center',
    alignItems: 'center',
  },
  checkText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 12,
    color: '#fff',
  },
  desc: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    color: c.secondaryForeground,
    lineHeight: 19,
  },
  exampleBox: {
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderLeftWidth: 2,
    borderLeftColor: c.border,
    paddingLeft: 10,
    paddingVertical: 6,
    gap: 3,
  },
  exampleLabel: {
    fontFamily: 'Inter_700Bold',
    fontSize: 9,
    color: c.mutedForeground,
    letterSpacing: 2,
  },
  example: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    color: c.mutedForeground,
    fontStyle: 'italic',
    lineHeight: 17,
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
