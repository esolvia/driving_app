/**
 * Step 2 — Choose Gender
 * Male or Female selection for the companion.
 */
import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import colors from '@/constants/colors';
import { useWizard, type Sex } from '@/contexts/WizardContext';

const c = colors.light;

interface GenderOption {
  id: Sex;
  emoji: string;
  label: string;
  description: string;
}

const GENDERS: GenderOption[] = [
  {
    id: 'female',
    emoji: '👩',
    label: 'Female',
    description: 'She, her. Your companion will present as female in voice, name, and personality.',
  },
  {
    id: 'male',
    emoji: '👨',
    label: 'Male',
    description: 'He, him. Your companion will present as male in voice, name, and personality.',
  },
];

export default function Step2() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { settings, updateSettings } = useWizard();

  return (
    <View style={styles.root}>
      <View style={[styles.content, { paddingTop: 28 }]}>
        <Text style={styles.title}>PICK A GENDER</Text>
        <Text style={styles.sub}>Is your Shotgun Buddy male or female?</Text>

        <View style={styles.cards}>
          {GENDERS.map((g) => {
            const active = settings.sex === g.id;
            return (
              <Pressable
                key={g.id}
                testID={`wizard-gender-${g.id}`}
                onPress={() => updateSettings({ sex: g.id })}
                style={[styles.card, active && styles.cardActive]}
              >
                <Text style={styles.emoji}>{g.emoji}</Text>
                <Text style={[styles.label, active && styles.labelActive]}>{g.label}</Text>
                <Text style={styles.desc}>{g.description}</Text>
                {active && (
                  <View style={styles.checkBadge}>
                    <Text style={styles.checkText}>✓</Text>
                  </View>
                )}
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={[styles.footer, { paddingBottom: insets.bottom + 16 }]}>
        <Pressable
          testID="wizard-step2-next"
          style={styles.nextBtn}
          onPress={() => router.push('/(wizard)/step-ethnicity' as any)}
        >
          <Text style={styles.nextBtnText}>NEXT →</Text>
        </Pressable>
        <Pressable
          style={styles.backBtn}
          onPress={() => router.back()}
        >
          <Text style={styles.backBtnText}>← BACK</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: c.background },
  content: { flex: 1, padding: 20, gap: 12 },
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
    marginBottom: 16,
  },
  cards: {
    flexDirection: 'row',
    gap: 14,
  },
  card: {
    flex: 1,
    backgroundColor: c.card,
    borderWidth: 1,
    borderColor: c.border,
    padding: 20,
    alignItems: 'center',
    gap: 10,
    position: 'relative',
  },
  cardActive: {
    borderColor: c.primary,
    backgroundColor: '#1a0600',
  },
  emoji: { fontSize: 48 },
  label: {
    fontFamily: 'Inter_700Bold',
    fontSize: 18,
    color: c.foreground,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  labelActive: { color: c.primary },
  desc: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    color: c.mutedForeground,
    textAlign: 'center',
    lineHeight: 18,
  },
  checkBadge: {
    position: 'absolute',
    top: 10,
    right: 10,
    width: 22,
    height: 22,
    backgroundColor: c.primary,
    justifyContent: 'center',
    alignItems: 'center',
  },
  checkText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 12,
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
  backBtn: {
    padding: 12,
    alignItems: 'center',
  },
  backBtnText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 14,
    color: c.mutedForeground,
    letterSpacing: 1,
  },
});
