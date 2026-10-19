/**
 * interview.tsx — Optional "get to know you" interview.
 *
 * One question at a time, in the companion's chat style. Every question has
 * Skip; "I'm done" ends the interview at any point. Answered facts are seeded
 * into the companion's permanent memory (source:'interview'); the two
 * preference questions update the profile (frequency dial / reply length).
 *
 * Reachable from the end of the wizard (offer after save) and from the map
 * screen's companion settings. Declining or skipping everything changes
 * nothing.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import colors from '@/constants/colors';
import { KID_SAFE_CHARACTERS, type CharacterType } from '@/contexts/WizardContext';
import {
  getCompanionProfile,
  saveCompanionProfile,
  saveInterviewAnswers,
  seedInterviewMemory,
} from '@/lib/companionApi';
import { emitCompanionFreqChange } from '@/lib/companionFreqSignal';
import {
  buildInterviewTurns,
  getInterviewQuestions,
  INTERVIEW_INTRO_TITLE,
  INTERVIEW_REASSURANCE,
  type InterviewAnswer,
  type InterviewChoice,
  type ReplyLengthPref,
  type QuestionId,
} from '@/lib/interviewContent';

const c = colors.light;

type Phase = 'loading' | 'intro' | 'questions' | 'saving' | 'done';

export default function InterviewScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const [phase, setPhase] = useState<Phase>('loading');
  const [companionName, setCompanionName] = useState('your companion');
  const [kidSafe, setKidSafe] = useState(false);
  const [characterType, setCharacterType] = useState<string | null>(null);
  const [idx, setIdx] = useState(0);
  const [draft, setDraft] = useState('');
  const [initialFrequencyDial, setInitialFrequencyDial] = useState<number | undefined>(undefined);
  const [initialReplyLength, setInitialReplyLength] = useState<ReplyLengthPref | undefined>(undefined);
  const answersRef = useRef<InterviewAnswer[]>([]);
  const prefsRef = useRef<{ frequencyDial?: number; replyLength?: ReplyLengthPref }>({});

  useEffect(() => {
    let alive = true;
    getCompanionProfile()
      .then((p) => {
        if (!alive) return;
        if (p?.companion_name) setCompanionName(p.companion_name);
        const ct = (p?.character_type ?? null) as CharacterType | null;
        setCharacterType(ct);
        setKidSafe(ct != null && KID_SAFE_CHARACTERS.includes(ct));
        // Pre-populate frequency_dial and reply_length so revisiting the
        // interview shows the driver's current setting highlighted and skipping
        // the question preserves the existing value rather than clearing it.
        if (p?.frequency_dial !== undefined) {
          setInitialFrequencyDial(p.frequency_dial);
          prefsRef.current.frequencyDial = p.frequency_dial;
        }
        if (p?.reply_length !== undefined) {
          setInitialReplyLength(p.reply_length as ReplyLengthPref);
          prefsRef.current.replyLength = p.reply_length as ReplyLengthPref;
        }
        setPhase('intro');
      })
      .catch(() => { if (alive) setPhase('intro'); });
    return () => { alive = false; };
  }, []);

  const questions = useMemo(
    () => getInterviewQuestions(kidSafe, characterType),
    [kidSafe, characterType],
  );
  const q = questions[idx];

  const finish = useCallback(async () => {
    setPhase('saving');
    try {
      const prefs = prefsRef.current;
      if (prefs.frequencyDial !== undefined || prefs.replyLength !== undefined) {
        await saveCompanionProfile({
          ...(prefs.frequencyDial !== undefined ? { frequency_dial: prefs.frequencyDial } : {}),
          ...(prefs.replyLength !== undefined ? { reply_length: prefs.replyLength } : {}),
        });
        // Notify the mounted map immediately so a mid-drive freq change takes
        // effect right now — not only on the next app restart.
        if (prefs.frequencyDial !== undefined) {
          emitCompanionFreqChange(prefs.frequencyDial);
        }
      }
      const turns = buildInterviewTurns(answersRef.current);
      if (turns.length) await seedInterviewMemory(turns);

      // Persist structured answers so the driver can review/edit them later.
      // Each answered fact question gets its questionId attached for the review UI.
      const storedAnswers = answersRef.current
        .filter((a) => a.answer.trim())
        .map((a) => {
          // Find matching question by question text to get the id
          const matched = questions.find((q) => q.question(companionName) === a.questionText);
          return {
            questionId: (matched?.id ?? 'anything_else') as QuestionId,
            questionText: a.questionText,
            answer: a.answer.trim(),
          };
        });
      await saveInterviewAnswers(storedAnswers, undefined, {
        ...(prefs.frequencyDial !== undefined ? { frequency_dial: prefs.frequencyDial } : {}),
        ...(prefs.replyLength !== undefined ? { reply_length: prefs.replyLength } : {}),
      });
    } catch {
      // Best-effort — the interview must never trap the user in an error state.
    }
    setPhase('done');
  }, [questions, companionName]);

  const advance = useCallback(() => {
    setDraft('');
    if (idx + 1 >= questions.length) {
      finish();
    } else {
      setIdx(idx + 1);
    }
  }, [idx, questions.length, finish]);

  const submitText = useCallback(() => {
    const answer = draft.trim();
    if (answer && q) {
      answersRef.current.push({ questionText: q.question(companionName), answer });
    }
    advance();
  }, [draft, q, companionName, advance]);

  const pickChoice = useCallback((choice: InterviewChoice) => {
    if (!q) return;
    if (q.pref === 'frequency' && choice.frequencyDial !== undefined) {
      prefsRef.current.frequencyDial = choice.frequencyDial;
    } else if (q.pref === 'replyLength' && choice.replyLength !== undefined) {
      prefsRef.current.replyLength = choice.replyLength;
    }
    advance();
  }, [q, advance]);

  const leave = useCallback(() => {
    router.replace('/map');
  }, [router]);

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.content, { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 30 }]}
        keyboardShouldPersistTaps="handled"
      >
        {phase === 'loading' && (
          <ActivityIndicator color={c.primary} size="large" style={{ marginTop: 80 }} />
        )}

        {phase === 'intro' && (
          <>
            <Text style={styles.title}>GET TO KNOW YOU</Text>
            <Text style={styles.sub}>
              Want {companionName} to know you from day one instead of learning slowly over trips?
            </Text>
            <View style={styles.reassureBox}>
              <Text style={styles.reassureLabel}>{INTERVIEW_INTRO_TITLE}</Text>
              <Text style={styles.reassureText}>{INTERVIEW_REASSURANCE}</Text>
            </View>
            <Pressable testID="interview-start" style={styles.primaryBtn} onPress={() => setPhase('questions')}>
              <Text style={styles.primaryBtnText}>LET'S DO IT</Text>
            </Pressable>
            <Pressable testID="interview-later" style={styles.ghostBtn} onPress={leave}>
              <Text style={styles.ghostBtnText}>Maybe later</Text>
            </Pressable>
          </>
        )}

        {phase === 'questions' && q && (
          <>
            <Text style={styles.progress}>
              {companionName.toUpperCase()} · QUESTION {idx + 1} OF {questions.length}
            </Text>
            <View style={styles.bubble}>
              <Text style={styles.bubbleText}>{q.question(companionName)}</Text>
            </View>
            {q.note ? <Text style={styles.note}>{q.note}</Text> : null}

            {q.kind === 'text' ? (
              <>
                <TextInput
                  testID="interview-answer-input"
                  style={styles.input}
                  value={draft}
                  onChangeText={setDraft}
                  placeholder="Type your answer…"
                  placeholderTextColor={c.mutedForeground}
                  multiline
                />
                <Pressable
                  testID="interview-answer-submit"
                  style={[styles.primaryBtn, !draft.trim() && styles.btnDisabled]}
                  onPress={submitText}
                  disabled={!draft.trim()}
                >
                  <Text style={styles.primaryBtnText}>ANSWER →</Text>
                </Pressable>
              </>
            ) : (
              <View style={{ gap: 10 }}>
                {q.choices?.map((choice) => {
                  const isSelected =
                    (q.pref === 'frequency' &&
                      choice.frequencyDial !== undefined &&
                      choice.frequencyDial === initialFrequencyDial) ||
                    (q.pref === 'replyLength' &&
                      choice.replyLength !== undefined &&
                      choice.replyLength === initialReplyLength);
                  return (
                    <Pressable
                      key={choice.label}
                      testID={`interview-choice-${choice.label.slice(0, 12)}`}
                      style={[styles.choiceBtn, isSelected && styles.choiceBtnSelected]}
                      onPress={() => pickChoice(choice)}
                    >
                      <Text style={[styles.choiceText, isSelected && styles.choiceTextSelected]}>
                        {choice.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            )}

            <Pressable testID="interview-skip" style={styles.ghostBtn} onPress={advance}>
              <Text style={styles.ghostBtnText}>Skip this one</Text>
            </Pressable>
            <Pressable testID="interview-done" style={styles.ghostBtn} onPress={finish}>
              <Text style={styles.ghostBtnText}>I'm done</Text>
            </Pressable>
          </>
        )}

        {phase === 'saving' && (
          <View style={{ marginTop: 80, alignItems: 'center', gap: 14 }}>
            <ActivityIndicator color={c.primary} size="large" />
            <Text style={styles.sub}>{companionName} is committing this to memory…</Text>
          </View>
        )}

        {phase === 'done' && (
          <>
            <Text style={styles.title}>ALL SET</Text>
            <Text style={styles.sub}>
              {companionName} will remember. Everything you shared stays between you two.
            </Text>
            <Pressable testID="interview-finish" style={styles.primaryBtn} onPress={leave}>
              <Text style={styles.primaryBtnText}>LET'S RIDE →</Text>
            </Pressable>
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: c.background },
  scroll: { flex: 1 },
  content: { padding: 20, gap: 16 },
  title: {
    fontFamily: 'Inter_700Bold',
    fontSize: 24,
    color: c.foreground,
    letterSpacing: 3,
  },
  sub: {
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    color: c.mutedForeground,
    lineHeight: 21,
  },
  progress: {
    fontFamily: 'Inter_700Bold',
    fontSize: 10,
    color: c.mutedForeground,
    letterSpacing: 2,
  },
  reassureBox: {
    backgroundColor: c.card,
    borderLeftWidth: 3,
    borderLeftColor: c.primary,
    padding: 16,
    gap: 8,
  },
  reassureLabel: {
    fontFamily: 'Inter_700Bold',
    fontSize: 10,
    color: c.primary,
    letterSpacing: 2,
  },
  reassureText: {
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    color: c.foreground,
    lineHeight: 21,
  },
  bubble: {
    backgroundColor: '#1a0a00',
    borderLeftWidth: 3,
    borderLeftColor: c.primary,
    padding: 16,
  },
  bubbleText: {
    fontFamily: 'Inter_500Medium',
    fontSize: 16,
    color: c.foreground,
    lineHeight: 23,
  },
  note: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    color: c.mutedForeground,
    fontStyle: 'italic',
    lineHeight: 17,
  },
  input: {
    backgroundColor: c.card,
    borderWidth: 1,
    borderColor: c.border,
    color: c.foreground,
    fontFamily: 'Inter_400Regular',
    fontSize: 15,
    padding: 14,
    minHeight: 90,
    textAlignVertical: 'top',
  },
  primaryBtn: {
    backgroundColor: c.primary,
    padding: 16,
    alignItems: 'center',
  },
  primaryBtnText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 15,
    color: '#fff',
    letterSpacing: 2,
  },
  btnDisabled: { opacity: 0.4 },
  choiceBtn: {
    backgroundColor: c.card,
    borderWidth: 1,
    borderColor: c.border,
    padding: 16,
  },
  choiceBtnSelected: {
    backgroundColor: c.primary,
    borderColor: c.primary,
  },
  choiceText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 14,
    color: c.foreground,
  },
  choiceTextSelected: {
    color: '#fff',
  },
  ghostBtn: { padding: 10, alignItems: 'center' },
  ghostBtnText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 13,
    color: c.mutedForeground,
    letterSpacing: 1,
  },
});
