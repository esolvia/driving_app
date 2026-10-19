/**
 * Wizard layout — wraps all 8 companion creation steps.
 * Provides WizardProvider context and a shared progress header.
 * On mount, loads the current companion profile to pre-populate settings.
 */
import React, { useEffect } from 'react';
import { Stack, usePathname } from 'expo-router';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import colors from '@/constants/colors';
import {
  WizardProvider,
  useWizard,
  KID_SAFE_CHARACTERS,
  type CulturalVoice,
  type Sex,
  type AgeBracket,
  type ProfanityLevel,
  type SexualContentLevel,
} from '@/contexts/WizardContext';
import { getCompanionProfile } from '@/lib/companionApi';
import { resolveWizardCharacterType } from '@/lib/companionSelection';
import type { Ethnicity } from '@/contexts/WizardContext';

const c = colors.light;

const STEP_SLUGS = ['step1', 'step2', 'step3', 'step4', 'step5', 'step6', 'step7'];

function WizardHeader() {
  const pathname = usePathname();
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const stepIdx = STEP_SLUGS.findIndex((s) => pathname.includes(s));
  const stepNum = stepIdx + 1;
  const progress = stepNum > 0 ? stepNum / 7 : 0;

  return (
    <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
      <Pressable
        onPress={() => router.back()}
        style={styles.backBtn}
        hitSlop={12}
      >
        <Feather name="x" size={20} color={c.foreground} />
      </Pressable>

      <View style={styles.progressOuter}>
        <View style={[styles.progressFill, { width: `${progress * 100}%` }]} />
      </View>

      <Text style={styles.stepLabel}>
        {stepNum > 0 ? `${stepNum} / 7` : ''}
      </Text>
    </View>
  );
}

/**
 * Loads the existing companion profile on mount and pre-populates wizard state.
 * Must be a child of WizardProvider to access the context.
 */
function WizardInit() {
  const { updateSettings, setIsEditing, setPreviousCompanionName } = useWizard();

  useEffect(() => {
    getCompanionProfile()
      .then((profile) => {
        if (!profile) return;
        setPreviousCompanionName(profile.companion_name ?? null);
        setIsEditing(true);
        // Neutral Buddy is an unselected placeholder, not a wizard option.
        // Legacy Karen placeholders migrate to Buddy before this screen opens,
        // so keep the picker empty until the driver makes a real choice.
        const characterType = resolveWizardCharacterType(profile.character_type);
        // Kid-safe invariant on hydration: kid-safe characters must always be
        // G-rated. Force profanity + sexual content to 'none' regardless of
        // whatever (possibly legacy/unsafe) levels the profile carried.
        const kidSafe = characterType != null && KID_SAFE_CHARACTERS.includes(characterType);
        updateSettings({
          characterType,
          culturalVoice: (profile.cultural_voice as CulturalVoice) ?? 'american',
          sex: (profile.sex as Sex) ?? 'female',
          ageBracket: (profile.age_bracket as AgeBracket) ?? 'middle',
          personalityDial: Number(profile.personality_dial ?? 50),
          toneDial: Number(profile.tone_dial ?? 50),
          profanityLevel: kidSafe ? 'none' : ((profile.profanity_level as ProfanityLevel) ?? 'heavy'),
          sexualContentLevel: kidSafe ? 'none' : ((profile.sexual_content_level as SexualContentLevel) ?? 'none'),
          frequencyDial: Number(profile.frequency_dial ?? 75),
          companionName: profile.companion_name ?? '',
          ethnicity: (profile.ethnicity as Ethnicity) ?? 'white',
        });
      })
      .catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return null;
}

export default function WizardLayout() {
  return (
    <WizardProvider>
      <WizardInit />
      <View style={styles.root}>
        <WizardHeader />
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: c.background },
            animation: 'slide_from_right',
          }}
        >
          <Stack.Screen name="step1" />
          <Stack.Screen name="step2" />
          <Stack.Screen name="step-ethnicity" />
          <Stack.Screen name="step3" />
          <Stack.Screen name="step4" />
          <Stack.Screen name="step5" />
          <Stack.Screen name="step6" />
          <Stack.Screen name="step7" />
        </Stack>
      </View>
    </WizardProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: c.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingBottom: 12,
    backgroundColor: c.background,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
    gap: 12,
  },
  backBtn: {
    width: 32,
    height: 32,
    justifyContent: 'center',
    alignItems: 'center',
  },
  progressOuter: {
    flex: 1,
    height: 3,
    backgroundColor: c.border,
  },
  progressFill: {
    height: '100%',
    backgroundColor: c.primary,
  },
  stepLabel: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 12,
    color: c.mutedForeground,
    width: 36,
    textAlign: 'right',
  },
});
