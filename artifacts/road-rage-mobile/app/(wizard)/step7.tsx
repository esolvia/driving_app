/**
 * Step 7 — Meet Your Shotgun Buddy
 * AI-generated portrait, narrative bio, settings summary.
 * Approve to save + enter the app, or Modify to go back.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  ScrollView,
  View,
  Text,
  Pressable,
  StyleSheet,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import colors from '@/constants/colors';
import { useWizard, type CharacterType, type CulturalVoice, DEFAULT_SETTINGS, hidesSpicePages, KID_SAFE_CHARACTERS } from '@/contexts/WizardContext';
import { useRage } from '@/contexts/RageContext';
import {
  getCompanionNames,
  getCompanionSampleQuote,
  type CompanionSampleQuoteResult,
  generateCompanionPortrait,
  deleteCompanionPortraitPreview,
  saveCompanionProfile,
  clearCompanionMemory,
} from '@/lib/companionApi';
import MemoryTransferSheet from '@/components/MemoryTransferSheet';
import { showConfirm, showAlert } from '@/lib/dialogs';
import { SHOTGUN_BUDDY_PROMPTED_KEY } from '@/lib/clearSessionStorage';
import { getCompanionPortrait } from '@/lib/companionPortraits';
import { PcmCollector } from '@/lib/audio';
import { streamSpeak } from '@/lib/rageApi';
import {
  buildWizardProfilePayload,
  buildWizardSavePayload,
} from '@/lib/wizardProfilePayload';
import { NameVoicePreviewController } from '@/lib/nameVoicePreview';

const c = colors.light;

// Auto-assigned names by character + sex
const NAME_DEFAULTS: Record<CharacterType, { female: string; male: string }> = {
  karen:       { female: 'Karen',        male: 'Kevin'       },
  best_friend: { female: 'Jamie',        male: 'Jake'        },
  reverend:    { female: 'Sister Mary',  male: 'Reverend Ray' },
  comedian:    { female: 'Nikki',        male: 'Dave'        },
  coach:       { female: 'Coach Taylor', male: 'Coach Mike'  },
  spouse:      { female: 'Diane',        male: 'Dan'         },
  enemy:       { female: 'Debra',        male: 'Doug'        },
  professor:   { female: 'Dr. Evans',    male: 'Dr. Evans'   },
  zen:         { female: 'Willow',       male: 'Bodhi'       },
  motivator:   { female: 'Alexis',       male: 'Tony'        },
  tour_guide:  { female: 'Rosie',        male: 'Gus'         },
  kid:         { female: 'Sunny',        male: 'Sunny'       },
  dragon:      { female: 'Blaze',        male: 'Blaze'       },
  bad_kid:     { female: 'Max',          male: 'Max'         },
  catladies:   { female: 'Cat Ladies', male: 'Cat Ladies' },
};

const CHARACTER_ROLE: Record<CharacterType, (name: string, pronoun: string) => string> = {
  karen:       (n) => `${n} is your Karen — the original road rager who has absolutely spoken to a manager about this traffic before`,
  best_friend: (n) => `${n} is your best friend — you two have been waiting all day for this drive together`,
  reverend:    (n, p) => `${n} is your spiritual guide — ${p} finds divine meaning in every merge lane and blessing in every red light`,
  comedian:    (n, p) => `${n} is your comedian — ${p} has a bit about every exit ramp and will roast you mercilessly`,
  coach:       (n, p) => `${n} is your personal coach — ${p} turns every red light into a teachable moment and every pothole into a metaphor`,
  spouse:      (n) => `${n} is your spouse / partner — expect everything from warm and loving to passively noting the speed limit`,
  enemy:       (n, p) => `${n} is your frenemy — ${p} pushes back on everything but is secretly completely on your side`,
  professor:   (n, p) => `${n} is your professor — ${p} knows the history of every interchange you pass and will share all of it`,
  zen:         (n, p) => `${n} is your zen guide — ${p} turns every red light into a breath and every traffic jam into a moving meditation`,
  motivator:   (n, p) => `${n} is your motivator — ${p} makes sure you walk into wherever you're going absolutely unstoppable`,
  tour_guide:  (n, p) => `${n} is your tour guide — ${p} knows the story behind every town, bridge, and hole-in-the-wall diner you pass`,
  kid:         (n) => `${n} is your little road buddy — plays I-Spy, counts cars, tells silly stories, and makes up goofy songs the whole way. 100% kid-safe`,
  dragon:      (n) => `${n} is your friendly dragon — a gentle giant who roars for fun, tells epic-but-silly dragon tales, and sings goofy songs. Never scary, always kind`,
  bad_kid:     (n) => `${n} is your cheeky prankster pal — always plotting harmless jokes and silly dares, but reminds you to drive safe so you don't get busted`,
  catladies:   () => `Jae & Adrienne are your Two Crazy Cat Ladies — two best friends riding shotgun together, trading cat facts, cat-care wisdom, and warm banter the whole way`,
};

const VOICE_LABELS: Record<CulturalVoice, string> = {
  american:        'American',
  african_american: 'African American',
  latino:          'Latino / Latina',
  southern:        'Southern US',
  new_york:        'New Yorker',
  british:         'British',
  southern_baptist: 'Southern Baptist',
};

function buildNarrative(settings: ReturnType<typeof useWizard>['settings'], name: string): string {
  const { characterType, sex, culturalVoice, frequencyDial, profanityLevel, sexualContentLevel } = settings;
  const pronoun = sex === 'female' ? 'she' : 'he';
  const possessive = sex === 'female' ? 'her' : 'his';

  const roleText = (characterType != null && CHARACTER_ROLE[characterType]?.(name, pronoun)) || `${name} is your companion`;

  const bgNote = culturalVoice !== 'american'
    ? ` ${possessive.charAt(0).toUpperCase() + possessive.slice(1)} voice and expressions reflect ${VOICE_LABELS[culturalVoice]} roots.`
    : '';

  const freqText =
    frequencyDial >= 80 ? `you two talk — a lot. Every drive is a full conversation, directions included`
    : frequencyDial >= 50 ? `you two chat regularly. Expect commentary and real conversation alongside your directions`
    : frequencyDial >= 20 ? `${name} will chime in from time to time, but mostly respect your quiet time`
    : `${name} sticks to directions and the essentials — perfect for when you just want to drive`;

  const profText =
    profanityLevel === 'none'   ? 'There will be no swearing. At all'
    : profanityLevel === 'mild' ? 'The language stays PG — very occasional mild words at most'
    : profanityLevel === 'medium' ? 'Expect some PG-13 language when the situation calls for it'
    : 'This is an R-rated ride — strong language throughout';

  const sexText =
    sexualContentLevel === 'none'     ? 'Sexual topics are completely off the table'
    : sexualContentLevel === 'mild'   ? 'Sexual topics will rarely come up and stay tasteful when they do'
    : sexualContentLevel === 'medium' ? 'Sexual topics may occasionally come up, handled casually'
    : 'Sexual topics are fair game whenever they come up naturally';

  // Kid-safe characters skip the profanity + sexual-content sentences entirely
  // and get a clear kid-safe promise instead.
  const spiceText = characterType != null && KID_SAFE_CHARACTERS.includes(characterType)
    ? 'Everything stays 100% clean and kid-safe'
    : `${profText}. ${sexText}`;

  return `${roleText}.${bgNote} In addition to turn-by-turn directions, ${freqText}. ${spiceText}. You can always change your Shotgun Buddy in Settings.`;
}

const PROF_DISPLAY: Record<string, string> = {
  none: 'None', mild: 'PG', medium: 'PG-13', heavy: 'R', unhinged: 'R+',
};
const SEX_DISPLAY: Record<string, string> = {
  none: 'None', mild: 'Rarely', medium: 'Occasionally', explicit: 'Whenever it comes up',
};
const CONV_DISPLAY = (dial: number) =>
  dial >= 80 ? 'Heavy' : dial >= 50 ? 'Medium' : dial >= 20 ? 'Light' : dial > 0 ? 'Super Light' : 'Never (only when spoken to)';

const CHARACTER_LABELS: Record<string, string> = {
  karen: 'Karen', best_friend: 'Best Friend', reverend: 'The Reverend',
  comedian: 'The Comedian', coach: 'The Coach', spouse: 'Spouse / Partner',
  enemy: 'The Enemy', professor: 'The Professor',
  zen: 'The Zen Guide', motivator: 'The Motivator', tour_guide: 'The Tour Guide',
  kid: 'The Kid', dragon: 'Blaze the Dragon', bad_kid: 'The Prankster',
  catladies: 'Two Crazy Cat Ladies',
};

export default function Step7() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const {
    settings,
    updateSettings,
    isEditing,
    previousCompanionName,
    nameOptions: suggestedNames,
    setNameOptions,
    sampleQuote,
    setSampleQuote,
  } = useWizard();
  const { setConsented } = useRage();

  const [loadingQuote, setLoadingQuote] = useState(false);
  const [quoteFailure, setQuoteFailure] = useState<Extract<CompanionSampleQuoteResult, { ok: false }> | null>(null);
  // Bundled portrait matching the chosen character + sex + appearance.
  // step7 is only reachable after step1 forces an explicit companion pick,
  // so characterType is non-null here.
  const portraitSource = getCompanionPortrait(
    settings.characterType!,
    settings.sex,
    settings.ethnicity,
  );
  const [portraitUrl, setPortraitUrl] = useState<string | null>(null);
  const [portraitStoragePath, setPortraitStoragePath] = useState<string | null>(null);
  const [portraitFailed, setPortraitFailed] = useState(false);
  const [loadingPortrait, setLoadingPortrait] = useState(false);
  const portraitStoragePathRef = useRef<string | null>(null);
  const portraitCommittedRef = useRef(false);
  const portraitSavePendingRef = useRef(false);
  const mountedRef = useRef(true);
  const [saving, setSaving] = useState(false);
  const [showMemorySheet, setShowMemorySheet] = useState(false);
  const [loadingNames, setLoadingNames] = useState(suggestedNames.length === 0);
  const generatedOnce = useRef(false);
  const [previewingName, setPreviewingName] = useState<string | null>(null);
  const [playingName, setPlayingName] = useState<string | null>(null);
  const namePreviewControllerRef = useRef<NameVoicePreviewController | null>(null);
  if (!namePreviewControllerRef.current) {
    namePreviewControllerRef.current = new NameVoicePreviewController(
      streamSpeak,
      () => new PcmCollector(),
      ({ name, phase }) => {
        setPreviewingName(phase === 'loading' ? name : null);
        setPlayingName(phase === 'playing' ? name : null);
      },
    );
  }
  const shouldChooseSuggestedNameRef = useRef(
    settings.characterType !== 'catladies' &&
    (!isEditing || !settings.companionName.trim()),
  );

  // Auto-assign companion name whenever it's empty — including in edit mode,
  // where step1 clears it on a character switch (#stale-companion-name).
  useEffect(() => {
    if (!settings.companionName.trim()) {
      const defaults = NAME_DEFAULTS[settings.characterType!];
      const autoName = settings.sex === 'female' ? defaults.female : defaults.male;
      updateSettings({ companionName: autoName });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const companionName = (() => {
    if (!settings.companionName.trim()) {
      const defaults = NAME_DEFAULTS[settings.characterType!];
      return settings.sex === 'female' ? defaults.female : defaults.male;
    }
    return settings.companionName;
  })();

  useEffect(() => {
    if (settings.characterType === 'catladies') {
      setLoadingNames(false);
      return;
    }
    let active = true;
    setLoadingNames(true);
    getCompanionNames(settings.sex, settings.culturalVoice)
      .then((names) => {
        if (!active) return;
        setNameOptions(names);
        if (shouldChooseSuggestedNameRef.current && names.length > 0) {
          shouldChooseSuggestedNameRef.current = false;
          updateSettings({ companionName: names[0] });
        }
      })
      .finally(() => {
        if (active) setLoadingNames(false);
      });
    return () => {
      active = false;
    };
  }, [settings.characterType, settings.sex, settings.culturalVoice, setNameOptions, updateSettings]);

  const displayNameOptions = settings.characterType === 'catladies'
    ? [companionName]
    : suggestedNames.slice(0, 4);

  useEffect(() => () => namePreviewControllerRef.current?.dispose(), []);

  const selectName = useCallback((name: string) => {
    updateSettings({ companionName: name });
    namePreviewControllerRef.current?.preview(name);
  }, [updateSettings]);

  const profilePayload = buildWizardProfilePayload(settings, companionName);
  const profilePayloadRef = useRef(profilePayload);
  profilePayloadRef.current = profilePayload;

  const generateSampleQuote = useCallback(async () => {
    setLoadingQuote(true);
    setQuoteFailure(null);
    setSampleQuote(null);
    const result = await getCompanionSampleQuote(profilePayloadRef.current);
    if (!mountedRef.current) return;
    if (result.ok) {
      setSampleQuote(result.quote);
    } else {
      setQuoteFailure(result);
    }
    setLoadingQuote(false);
  }, [setSampleQuote]);

  const generate = useCallback(async () => {
    void generateSampleQuote();
    setLoadingPortrait(true);

    generateCompanionPortrait(profilePayload)
      .then((portrait) => {
        if (portrait) {
          if (!mountedRef.current) {
            deleteCompanionPortraitPreview(portrait.storagePath);
            return;
          }
          setPortraitFailed(false);
          setPortraitStoragePath(portrait.storagePath);
          portraitStoragePathRef.current = portrait.storagePath;
          setPortraitUrl(portrait.displayUrl);
        }
      })
      .catch(() => {})
      .finally(() => setLoadingPortrait(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [generateSampleQuote]);

  useEffect(() => {
    if (!generatedOnce.current) {
      generatedOnce.current = true;
      generate();
    }
  }, [generate]);

  useEffect(() => () => {
    mountedRef.current = false;
    const previewPath = portraitStoragePathRef.current;
    if (
      previewPath &&
      !portraitCommittedRef.current &&
      !portraitSavePendingRef.current
    ) {
      deleteCompanionPortraitPreview(previewPath);
    }
  }, []);

  const doSave = useCallback(async (keepMemory: boolean) => {
    setSaving(true);
    const attachingPortrait = Boolean(
      portraitStoragePath && !portraitFailed
    );
    portraitSavePendingRef.current = attachingPortrait;
    try {
      const saved = await saveCompanionProfile(
        buildWizardSavePayload(
          settings,
          companionName,
          attachingPortrait
            ? { portraitUrl: portraitStoragePath }
            : { preserveExistingPortrait: true },
        ),
      );
      // Treat a null return (server rejected the payload) as a hard failure so the
      // catch block fires — the user stays on step 7 instead of entering a broken state.
      if (!saved) throw new Error('Profile save failed');
      portraitCommittedRef.current = Boolean(
        attachingPortrait &&
        saved.portrait_url === portraitStoragePath
      );
      portraitSavePendingRef.current = false;
      if (!keepMemory) {
        await clearCompanionMemory();
      }
      // Mark wizard as completed so the "Meet your Shotgun Buddy" banner never
      // shows again for this user (cleared on sign-out via SESSION_STORAGE_KEYS).
      AsyncStorage.setItem(SHOTGUN_BUDDY_PROMPTED_KEY, '1').catch(() => {});
      // Consume the legacy from-gate flag if an old install still has it.
      await AsyncStorage.removeItem('rr_wizard_from_gate').catch(() => {});
      // First-ever completion on this device — queue the buddy intro cue.
      // rr_wizard_ever_completed is a permanent per-device marker written once and kept.
      const everCompleted = await AsyncStorage.getItem('rr_wizard_ever_completed').catch(() => null);
      if (!everCompleted) {
        await AsyncStorage.setItem('rr_wizard_ever_completed', '1').catch(() => {});
        await AsyncStorage.setItem(
          'rr_buddy_intro_pending',
          '1',
        ).catch(() => {});
      }
      // Completing the wizard IS the consent step now that the old Karen gate
      // is gone — without this, index.tsx would bounce the user back to step1.
      setConsented(true);
      // Optional "get to know you" interview offer — new companions only.
      // Declining leaves the app exactly as before. (showConfirm: RN Alert is
      // a no-op on web — see lib/dialogs.)
      if (!isEditing) {
        showConfirm({
          title: `Want ${companionName} to get to know you now?`,
          message: 'Totally optional — a few quick questions, and you can skip any of them.',
          confirmText: 'Start',
          cancelText: 'Maybe later',
          onConfirm: () => router.replace('/interview' as any),
          onCancel: () => router.replace('/map'),
        });
      } else {
        router.replace('/map');
      }
    } catch {
      portraitSavePendingRef.current = false;
      if (!mountedRef.current && portraitStoragePath) {
        deleteCompanionPortraitPreview(portraitStoragePath);
      }
      // showAlert, not Alert.alert — RN Alert is a NO-OP on web, which made a
      // failed save look like a dead approve button (#silent-save-failure).
      showAlert('Error', 'Could not save your companion profile. Try again.');
    } finally {
      setSaving(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profilePayload, router, setConsented, isEditing, companionName]);

  const handleApprove = useCallback(() => {
    if (isEditing && previousCompanionName && previousCompanionName !== companionName) {
      setShowMemorySheet(true);
    } else {
      doSave(true);
    }
  }, [isEditing, previousCompanionName, companionName, doSave]);

  const narrative = buildNarrative(settings, companionName);

  return (
    <View style={styles.root}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 130 }]}
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.title}>MEET {companionName.toUpperCase()}</Text>
        <Text style={styles.sub}>Your Shotgun Buddy is ready.</Text>

        <View style={styles.namePicker}>
          <Text style={styles.namePickerLabel}>PICK A NAME — TAP TO HEAR THEIR VOICE</Text>
          {loadingNames ? (
            <ActivityIndicator color={c.primary} size="small" style={styles.namePickerLoading} />
          ) : (
            <View style={styles.nameGrid}>
              {displayNameOptions.map((name) => {
                const isSelected = name === companionName;
                const isLoading = name === previewingName;
                const isPlaying = name === playingName;
                return (
                  <Pressable
                    key={name}
                    testID={`wizard-step7-name-${name.toLowerCase().replace(/\s+/g, '-')}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected, busy: isLoading }}
                    style={[
                      styles.nameCard,
                      isSelected && styles.nameCardSelected,
                      (isLoading || isPlaying) && styles.nameCardPreviewing,
                    ]}
                    onPress={() => selectName(name)}
                  >
                    {isLoading ? (
                      <ActivityIndicator color={c.primary} size="small" />
                    ) : (
                      <Text style={[styles.nameCardText, isSelected && styles.nameCardTextSelected]}>
                        {isPlaying ? `▶  ${name}` : name}
                      </Text>
                    )}
                    <Text style={styles.nameCardHint}>
                      {isLoading ? 'LOADING...' : isPlaying ? 'PLAYING' : isSelected ? 'SELECTED · TAP TO REPLAY' : 'TAP TO PREVIEW'}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>

        {/* Portrait */}
        <View style={styles.portraitBox}>
          {portraitUrl && !portraitFailed ? (
            <Image
              source={{ uri: portraitUrl }}
              style={styles.portrait}
              resizeMode="cover"
              onError={() => setPortraitFailed(true)}
            />
          ) : portraitSource ? (
            <Image
              source={portraitSource}
              style={styles.portrait}
              resizeMode="cover"
            />
          ) : loadingPortrait ? (
            <View style={styles.portraitPlaceholder}>
              <ActivityIndicator color={c.primary} />
              <Text style={styles.generating}>Creating portrait…</Text>
            </View>
          ) : (
            <View style={styles.portraitPlaceholder}>
              <Text style={styles.portraitFallback}>🚗</Text>
              <Text style={styles.generating}>Portrait unavailable</Text>
            </View>
          )}
        </View>

        {/* Sample quote */}
        {(loadingQuote || sampleQuote || quoteFailure) ? (
          <View style={styles.quoteBox}>
            {loadingQuote ? (
              <ActivityIndicator color={c.primary} size="small" />
            ) : sampleQuote ? (
              <>
                <Text style={styles.quoteLabel}>{companionName.toUpperCase()} SAYS:</Text>
                <Text style={styles.quoteText}>"{sampleQuote}"</Text>
              </>
            ) : (
              <>
                <Text style={styles.quoteLabel}>SAMPLE QUOTE</Text>
                <Text style={styles.quoteUnavailable}>
                  {quoteFailure?.rateLimited
                    ? quoteFailure.retryAfterSeconds
                      ? `That preview needs a breather. Try again in ${quoteFailure.retryAfterSeconds} seconds.`
                      : 'That preview needs a breather. Please try again in a moment.'
                    : 'We couldn’t load a sample quote right now. Your buddy is still ready to roll.'}
                </Text>
                <Pressable
                  onPress={generateSampleQuote}
                  accessibilityRole="button"
                  accessibilityLabel="Retry sample quote"
                  style={({ pressed }) => [styles.quoteRetryButton, pressed && styles.quoteRetryButtonPressed]}
                >
                  <Text style={styles.quoteRetryText}>Try again</Text>
                </Pressable>
              </>
            )}
          </View>
        ) : null}

        {/* Narrative bio */}
        <View style={styles.bioBox}>
          <Text style={styles.bioLabel}>YOUR BUDDY AT A GLANCE</Text>
          <Text style={styles.bioText}>{narrative}</Text>
        </View>

        {/* Settings summary */}
        <View style={styles.summaryCard}>
          <Text style={styles.summaryTitle}>SELECTIONS</Text>
          {[
            ['Companion',    (settings.characterType && CHARACTER_LABELS[settings.characterType]) || settings.characterType || '—'],
            ['Gender',       settings.sex === 'female' ? 'Female' : 'Male'],
            ['Background',   VOICE_LABELS[settings.culturalVoice]],
            ['Conversation', CONV_DISPLAY(settings.frequencyDial)],
            // Characters that hide the spice pages don't show profanity / sexual
            // rows. Kid-safe characters get an explicit "Kid-safe" row; the
            // reverend / zen simply omit the rows (their tone is clean by nature).
            ...(settings.characterType != null && KID_SAFE_CHARACTERS.includes(settings.characterType)
              ? [['Content', 'Kid-safe'] as [string, string]]
              : hidesSpicePages(settings.characterType)
              ? []
              : [
                  ['Profanity', PROF_DISPLAY[settings.profanityLevel] ?? settings.profanityLevel] as [string, string],
                  ['Sexual topics', SEX_DISPLAY[settings.sexualContentLevel] ?? settings.sexualContentLevel] as [string, string],
                ]),
          ].map(([key, val]) => (
            <View key={key} style={styles.summaryRow}>
              <Text style={styles.summaryKey}>{key}</Text>
              <Text style={styles.summaryVal}>{val}</Text>
            </View>
          ))}
        </View>

        <Text style={styles.settingsNote}>
          💡 You can always change your Shotgun Buddy in Settings from the map screen.
        </Text>
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + 16 }]}>
        <Pressable
          testID="wizard-step7-approve"
          style={[styles.approveBtn, saving && styles.btnDisabled]}
          onPress={handleApprove}
          disabled={saving}
        >
          {saving ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.approveBtnText}>
              {isEditing ? '✓  SAVE CHANGES' : '✓  APPROVE MY SHOTGUN BUDDY'}
            </Text>
          )}
        </Pressable>

        <Pressable
          testID="wizard-step7-modify"
          style={[styles.modifyBtn, saving && styles.btnDisabled]}
          onPress={() => router.push('/(wizard)/step1' as any)}
          disabled={saving}
        >
          <Text style={styles.modifyBtnText}>MODIFY ←</Text>
        </Pressable>
      </View>

      <MemoryTransferSheet
        visible={showMemorySheet}
        oldName={previousCompanionName ?? 'your old companion'}
        newName={companionName}
        onTransfer={() => { setShowMemorySheet(false); doSave(true); }}
        onFresh={() => { setShowMemorySheet(false); doSave(false); }}
        onDismiss={() => setShowMemorySheet(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: c.background },
  scroll: { flex: 1 },
  content: { padding: 20, gap: 16 },
  title: {
    fontFamily: 'Inter_700Bold',
    fontSize: 26,
    color: c.foreground,
    letterSpacing: 3,
    marginBottom: 2,
  },
  sub: {
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    color: c.mutedForeground,
    marginBottom: 4,
  },
  namePicker: {
    backgroundColor: c.card,
    borderWidth: 1,
    borderColor: c.border,
    padding: 14,
    gap: 10,
  },
  namePickerLabel: {
    fontFamily: 'Inter_700Bold',
    fontSize: 10,
    color: c.mutedForeground,
    letterSpacing: 1.2,
  },
  namePickerLoading: { marginVertical: 20 },
  nameGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  nameCard: {
    width: '48%',
    minHeight: 64,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.background,
    padding: 8,
    gap: 3,
  },
  nameCardSelected: { borderColor: c.primary },
  nameCardPreviewing: { backgroundColor: c.card },
  nameCardText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 16,
    color: c.foreground,
  },
  nameCardTextSelected: { color: c.primary },
  nameCardHint: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 8,
    color: c.mutedForeground,
    letterSpacing: 0.6,
    textAlign: 'center',
  },
  portraitBox: {
    width: '100%',
    aspectRatio: 1,
    backgroundColor: c.card,
    borderWidth: 1,
    borderColor: c.border,
    overflow: 'hidden',
  },
  portrait: { width: '100%', height: '100%' },
  portraitPlaceholder: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 12,
  },
  portraitFallback: { fontSize: 60 },
  generating: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    color: c.mutedForeground,
  },
  quoteBox: {
    backgroundColor: '#1a0a00',
    borderLeftWidth: 3,
    borderLeftColor: c.primary,
    padding: 16,
    minHeight: 60,
    justifyContent: 'center',
    gap: 6,
  },
  quoteLabel: {
    fontFamily: 'Inter_700Bold',
    fontSize: 10,
    color: c.primary,
    letterSpacing: 2,
  },
  quoteText: {
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    color: c.foreground,
    fontStyle: 'italic',
    lineHeight: 20,
  },
  quoteUnavailable: {
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    color: c.foreground,
    lineHeight: 20,
  },
  quoteRetryButton: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: c.primary,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginTop: 4,
  },
  quoteRetryButtonPressed: { opacity: 0.7 },
  quoteRetryText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 12,
    color: c.primary,
  },
  bioBox: {
    backgroundColor: c.card,
    borderWidth: 1,
    borderColor: c.border,
    padding: 16,
    gap: 8,
  },
  bioLabel: {
    fontFamily: 'Inter_700Bold',
    fontSize: 10,
    color: c.primary,
    letterSpacing: 2,
  },
  bioText: {
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    color: c.foreground,
    lineHeight: 22,
  },
  summaryCard: {
    backgroundColor: c.card,
    borderWidth: 1,
    borderColor: c.border,
    padding: 16,
    gap: 10,
  },
  summaryTitle: {
    fontFamily: 'Inter_700Bold',
    fontSize: 11,
    color: c.mutedForeground,
    letterSpacing: 2,
    marginBottom: 4,
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 8,
  },
  summaryKey: {
    fontFamily: 'Inter_500Medium',
    fontSize: 12,
    color: c.mutedForeground,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    width: 110,
  },
  summaryVal: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 13,
    color: c.foreground,
    flex: 1,
    textAlign: 'right',
  },
  settingsNote: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    color: c.mutedForeground,
    textAlign: 'center',
    lineHeight: 18,
    paddingHorizontal: 8,
  },
  footer: {
    padding: 20,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: c.border,
    backgroundColor: c.background,
    gap: 10,
  },
  approveBtn: {
    backgroundColor: c.primary,
    padding: 18,
    alignItems: 'center',
  },
  btnDisabled: { opacity: 0.5 },
  approveBtnText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 15,
    color: '#fff',
    letterSpacing: 1,
  },
  modifyBtn: {
    padding: 14,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: c.border,
  },
  modifyBtnText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 13,
    color: c.mutedForeground,
    letterSpacing: 1,
  },
});
