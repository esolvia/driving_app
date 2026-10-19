/**
 * Step 6b — Speak Language
 * What language should the companion speak in?
 * Inserted between step6 (adult content) and step7 (meet your buddy).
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
import { useWizard, type SpeakLanguage } from '@/contexts/WizardContext';

const c = colors.light;

interface LangOption {
  id: SpeakLanguage;
  flag: string;
  label: string;
  description: string;
}

const LANG_OPTIONS: LangOption[] = [
  {
    id: 'en',
    flag: '🇺🇸',
    label: 'ENGLISH',
    description: 'Your buddy speaks English — the classic Road Rage experience.',
  },
  {
    id: 'es',
    flag: '🇪🇸',
    label: 'ESPAÑOL',
    description: 'Tu compañero hablará en español. Toda la experiencia en tu idioma.',
  },
  {
    id: 'fr',
    flag: '🇫🇷',
    label: 'FRANÇAIS',
    description: 'Votre compagnon s\'exprimera en français, avec tout le caractère habituel.',
  },
  {
    id: 'de',
    flag: '🇩🇪',
    label: 'DEUTSCH',
    description: 'Ihr Begleiter spricht auf Deutsch — präzise, direkt, und mit Charakter.',
  },
  {
    id: 'it',
    flag: '🇮🇹',
    label: 'ITALIANO',
    description: 'Il tuo compagno parlerà in italiano. Tutto il dramma, in italiano.',
  },
  {
    id: 'pt',
    flag: '🇧🇷',
    label: 'PORTUGUÊS',
    description: 'Seu companheiro fala português — todo o drama, no seu idioma.',
  },
  {
    id: 'zh',
    flag: '🇨🇳',
    label: '中文 (MANDARIN)',
    description: '您的同伴将用普通话交流，带来完整的道路愤怒体验。',
  },
  {
    id: 'ja',
    flag: '🇯🇵',
    label: '日本語',
    description: 'あなたのバディは日本語で話します。すべての体験を日本語で。',
  },
  {
    id: 'ko',
    flag: '🇰🇷',
    label: '한국어',
    description: '당신의 동반자가 한국어로 말합니다. 모든 경험을 한국어로.',
  },
  {
    id: 'ar',
    flag: '🇸🇦',
    label: 'ARABIC / عربي',
    description: 'سيتحدث رفيقك باللغة العربية — كل التجربة بلغتك.',
  },
  {
    id: 'hi',
    flag: '🇮🇳',
    label: 'HINDI / हिन्दी',
    description: 'आपका साथी हिंदी में बात करेगा — पूरा अनुभव आपकी भाषा में।',
  },
  {
    id: 'nl',
    flag: '🇳🇱',
    label: 'NEDERLANDS',
    description: 'Uw buddy spreekt Nederlands — de volledige beleving in uw taal.',
  },
];

export default function StepLang() {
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
        <Text style={styles.title}>LANGUAGE</Text>
        <Text style={styles.sub}>
          What language should your buddy speak in?
        </Text>

        {LANG_OPTIONS.map((opt) => {
          const active = settings.speakLanguage === opt.id;
          return (
            <Pressable
              key={opt.id}
              testID={`wizard-lang-${opt.id}`}
              onPress={() => updateSettings({ speakLanguage: opt.id })}
              style={[styles.card, active && styles.cardActive]}
            >
              <View style={styles.cardHeader}>
                <Text style={styles.cardFlag}>{opt.flag}</Text>
                <Text style={[styles.cardLabel, active && styles.cardLabelActive]}>
                  {opt.label}
                </Text>
                {active && <Text style={styles.checkmark}>✓</Text>}
              </View>
              <Text style={[styles.cardDesc, active && styles.cardDescActive]}>
                {opt.description}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + 16 }]}>
        <Pressable
          testID="wizard-lang-next"
          style={styles.nextBtn}
          onPress={() => router.push('/(wizard)/step7' as any)}
        >
          <Text style={styles.nextBtnText}>MEET YOUR BUDDY →</Text>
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
    lineHeight: 20,
  },
  card: {
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.card,
    padding: 16,
    gap: 6,
  },
  cardActive: {
    borderColor: c.primary,
    backgroundColor: c.primary,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  cardFlag: {
    fontSize: 22,
  },
  cardLabel: {
    fontFamily: 'Inter_700Bold',
    fontSize: 14,
    color: c.foreground,
    letterSpacing: 1,
    flex: 1,
  },
  cardLabelActive: {
    color: c.primaryForeground,
  },
  checkmark: {
    fontFamily: 'Inter_700Bold',
    fontSize: 16,
    color: c.primaryForeground,
  },
  cardDesc: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    color: c.mutedForeground,
    lineHeight: 18,
  },
  cardDescActive: {
    color: c.primaryForeground,
    opacity: 0.85,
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
    padding: 18,
    alignItems: 'center',
  },
  nextBtnText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 14,
    color: '#fff',
    letterSpacing: 1,
  },
  backBtn: {
    padding: 14,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: c.border,
  },
  backBtnText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 13,
    color: c.mutedForeground,
    letterSpacing: 1,
  },
});
