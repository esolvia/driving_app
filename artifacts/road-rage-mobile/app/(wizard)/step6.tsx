/**
 * Step 6 — Sexual Content
 * None / Rarely / Occasionally / Whenever It Comes Up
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
import { useWizard, hidesSpicePages, type SexualContentLevel } from '@/contexts/WizardContext';

const c = colors.light;

interface SexOption {
  id: SexualContentLevel;
  emoji: string;
  label: string;
  description: string;
}

const SEX_OPTIONS: SexOption[] = [
  {
    id: 'none',
    emoji: '🚫',
    label: 'NONE',
    description: 'Sexual topics are completely off the table. Your buddy will steer any conversation that heads that direction right back to the road.',
  },
  {
    id: 'mild',
    emoji: '😏',
    label: 'RARELY',
    description: 'It might come up once in a while. When it does, your buddy handles it tastefully and moves on quickly.',
  },
  {
    id: 'medium',
    emoji: '🔥',
    label: 'OCCASIONALLY',
    description: 'Fair game from time to time. Your buddy won\'t shy away from it but won\'t dwell on it either.',
  },
  {
    id: 'explicit',
    emoji: '🌶️',
    label: 'WHENEVER IT COMES UP',
    description: 'No restrictions. If the topic fits naturally into the conversation, your buddy will go there without hesitation.',
  },
];

export default function Step6() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { settings, updateSettings } = useWizard();

  // Entry guard: kid-safe (and other clean) characters must never see the
  // sexual-content page. If we land here anyway, redirect forward to the next
  // appropriate step instead of rendering the spice options.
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
        <Text style={styles.title}>SEXUAL TOPICS</Text>
        <Text style={styles.sub}>
          How open should your buddy be when adult topics come up?
        </Text>

        {SEX_OPTIONS.map((opt) => {
          const active = settings.sexualContentLevel === opt.id;
          return (
            <Pressable
              key={opt.id}
              testID={`wizard-sex-${opt.id}`}
              onPress={() => updateSettings({ sexualContentLevel: opt.id })}
              style={[styles.card, active && styles.cardActive]}
            >
              <View style={styles.cardHeader}>
                <Text style={styles.emoji}>{opt.emoji}</Text>
                <Text style={[styles.label, active && styles.labelActive]}>{opt.label}</Text>
                {active && (
                  <View style={styles.check}>
                    <Text style={styles.checkText}>✓</Text>
                  </View>
                )}
              </View>
              <Text style={styles.desc}>{opt.description}</Text>
            </Pressable>
          );
        })}

        <View style={styles.notice}>
          <Text style={styles.noticeText}>
            ⚠️  This setting only affects your buddy's willingness to engage in sexual topics — it does not unlock explicit content by default. Content always remains within reasonable adult conversation.
          </Text>
        </View>
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + 16 }]}>
        <Pressable
          testID="wizard-step6-next"
          style={styles.nextBtn}
          onPress={() => router.push('/(wizard)/step-lang' as any)}
        >
          <Text style={styles.nextBtnText}>CONTINUE →</Text>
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
  emoji: { fontSize: 20 },
  label: {
    fontFamily: 'Inter_700Bold',
    fontSize: 15,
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
  notice: {
    backgroundColor: 'rgba(255,200,0,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,200,0,0.2)',
    padding: 14,
    marginTop: 4,
  },
  noticeText: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    color: c.mutedForeground,
    lineHeight: 18,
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
