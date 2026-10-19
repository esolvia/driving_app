/**
 * Step 4 — Conversation Level
 * How much does your buddy talk? Heavy / Medium / Light / Super Light.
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
import { useWizard, hidesSpicePages } from '@/contexts/WizardContext';

const c = colors.light;

interface ConvOption {
  label: string;
  tag: string;
  frequencyDial: number;
  description: string;
  example: string;
}

const CONV_OPTIONS: ConvOption[] = [
  {
    label: 'HEAVY',
    tag: '🔊🔊🔊🔊',
    frequencyDial: 90,
    description: 'Never a quiet moment. Full conversations on every drive — directions, gossip, opinions, commentary. Warning: they will not stop.',
    example: '"OK so anyway, like I was saying about Karen at work — wait, turn left here — but ANYWAY she had the audacity to—"',
  },
  {
    label: 'MEDIUM',
    tag: '🔊🔊🔊',
    frequencyDial: 65,
    description: 'A solid balance. Regular commentary and real conversation alongside your directions. Talkative without being overwhelming.',
    example: '"Nice driving back there. So how was your day? Oh and heads up — merge right in half a mile."',
  },
  {
    label: 'LIGHT',
    tag: '🔊🔊',
    frequencyDial: 35,
    description: 'Mostly directions with occasional check-ins. They\'ll have something to say, just not about everything.',
    example: '"Turn right in 200 feet. You look stressed. Everything okay?"',
  },
  {
    label: 'SUPER LIGHT',
    tag: '🔊',
    frequencyDial: 10,
    description: 'Directions and the essentials only. Great if you just want a quiet ride with a voice when it matters.',
    example: '"In 500 feet, turn left. Destination ahead."',
  },
  {
    label: 'NEVER',
    tag: '🔇',
    frequencyDial: 0,
    description: 'Silence unless spoken to. No check-ins, no chatter — your buddy only answers when you start the conversation. Directions still speak.',
    example: '"…" (until you say something first)',
  },
];

function getSelectedIndex(dial: number): number {
  if (dial >= 80) return 0;
  if (dial >= 50) return 1;
  if (dial >= 20) return 2;
  if (dial > 0) return 3;
  return 4;
}

export default function Step4() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { settings, updateSettings } = useWizard();

  const selectedIdx = getSelectedIndex(settings.frequencyDial);

  return (
    <View style={styles.root}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 100 }]}
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.title}>HOW MUCH DO THEY TALK?</Text>
        <Text style={styles.sub}>
          Set the conversation level. You can always change this later.
        </Text>

        {CONV_OPTIONS.map((opt, idx) => {
          const active = selectedIdx === idx;
          return (
            <Pressable
              key={opt.label}
              testID={`wizard-conv-${opt.label.toLowerCase().replace(' ', '_')}`}
              onPress={() => updateSettings({ frequencyDial: opt.frequencyDial })}
              style={[styles.card, active && styles.cardActive]}
            >
              <View style={styles.cardHeader}>
                <Text style={[styles.label, active && styles.labelActive]}>{opt.label}</Text>
                <Text style={styles.tag}>{opt.tag}</Text>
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
          testID="wizard-step4-next"
          style={styles.nextBtn}
          onPress={() =>
            router.push(
              (hidesSpicePages(settings.characterType)
                ? '/(wizard)/step-lang'
                : '/(wizard)/step5') as any,
            )
          }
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
  label: {
    fontFamily: 'Inter_700Bold',
    fontSize: 16,
    color: c.foreground,
    letterSpacing: 1,
    flex: 1,
  },
  labelActive: { color: c.primary },
  tag: {
    fontSize: 14,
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
