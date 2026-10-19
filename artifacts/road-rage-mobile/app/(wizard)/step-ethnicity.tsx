/**
 * Step 2b — Choose Appearance
 * Ethnicity selection for the companion's profile portrait.
 */
import React from 'react';
import { View, Text, Pressable, StyleSheet, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import colors from '@/constants/colors';
import { useWizard, type Ethnicity } from '@/contexts/WizardContext';

const c = colors.light;

interface EthnicityOption {
  id: Ethnicity;
  label: string;
}

const ETHNICITIES: EthnicityOption[] = [
  { id: 'black', label: 'Black' },
  { id: 'white', label: 'White' },
  { id: 'east_asian', label: 'East Asian' },
  { id: 'south_asian', label: 'South Asian' },
  { id: 'latino', label: 'Latino / Hispanic' },
  { id: 'middle_eastern', label: 'Middle Eastern' },
  { id: 'native_american', label: 'Native American' },
];

export default function StepEthnicity() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { settings, updateSettings } = useWizard();

  return (
    <View style={styles.root}>
      <ScrollView
        style={styles.content}
        contentContainerStyle={{ paddingTop: 28, paddingBottom: 20, gap: 12 }}
      >
        <Text style={styles.title}>PICK AN APPEARANCE</Text>
        <Text style={styles.sub}>
          What should your Shotgun Buddy look like? This picks their profile picture.
        </Text>

        <View style={styles.cards}>
          {ETHNICITIES.map((e) => {
            const active = settings.ethnicity === e.id;
            return (
              <Pressable
                key={e.id}
                testID={`wizard-ethnicity-${e.id}`}
                onPress={() => updateSettings({ ethnicity: e.id })}
                style={[styles.card, active && styles.cardActive]}
              >
                <Text style={[styles.label, active && styles.labelActive]}>{e.label}</Text>
                {active && (
                  <View style={styles.checkBadge}>
                    <Text style={styles.checkText}>✓</Text>
                  </View>
                )}
              </Pressable>
            );
          })}
        </View>
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + 16 }]}>
        <Pressable
          testID="wizard-step-ethnicity-next"
          style={styles.nextBtn}
          onPress={() => router.push('/(wizard)/step3' as any)}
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
  content: { flex: 1, paddingHorizontal: 20 },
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
  cards: { gap: 10 },
  card: {
    backgroundColor: c.card,
    borderWidth: 1,
    borderColor: c.border,
    paddingVertical: 16,
    paddingHorizontal: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  cardActive: { borderColor: c.primary, backgroundColor: c.accent ?? c.card },
  label: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 16,
    color: c.foreground,
  },
  labelActive: { color: c.primary },
  checkBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: c.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  footer: { paddingHorizontal: 20, gap: 10 },
  nextBtn: {
    backgroundColor: c.primary,
    paddingVertical: 16,
    alignItems: 'center',
  },
  nextBtnText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 16,
    color: '#fff',
    letterSpacing: 1,
  },
  backBtn: { paddingVertical: 8, alignItems: 'center' },
  backBtnText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 14,
    color: c.mutedForeground,
  },
});
