/**
 * interview-review.tsx — Review and edit "get to know you" interview answers.
 *
 * Accessible from companion settings. Shows every interview question with the
 * driver's stored answer (or a "Not answered" prompt), lets them edit or clear
 * individual answers, and displays the two preference sliders (proactive
 * frequency, reply length) with their current values.
 *
 * Edits are propagated to permanent memory as corrections so the companion
 * uses the updated value immediately on the next conversation.
 *
 * Privacy reassurance is shown at the top — same copy as the interview itself.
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
import { Feather } from '@expo/vector-icons';
import colors from '@/constants/colors';
import { KID_SAFE_CHARACTERS, type CharacterType } from '@/contexts/WizardContext';
import {
  getCompanionProfile,
  getInterviewAnswers,
  saveInterviewAnswers,
  type StoredInterviewAnswer,
} from '@/lib/companionApi';
import { emitCompanionFreqChange } from '@/lib/companionFreqSignal';
import {
  buildCorrectionTurns,
  buildInterviewTurns,
  getInterviewQuestions,
  INTERVIEW_REASSURANCE,
  type QuestionId,
  type InterviewTurn,
} from '@/lib/interviewContent';

const c = colors.light;

const FREQUENCY_OPTIONS = [
  { label: 'Often — start conversations freely', dial: 90 },
  { label: 'Sometimes — pipe up when it makes sense', dial: 50 },
  { label: 'Rarely — only important things', dial: 20 },
  { label: 'Never — only speak when spoken to', dial: 0 },
] as const;

const REPLY_LENGTH_OPTIONS = [
  { label: 'Quick one-liners', value: 'short' },
  { label: 'A few sentences', value: 'medium' },
  { label: 'A full paragraph — I like the chatter', value: 'long' },
] as const;

type LoadPhase = 'loading' | 'ready' | 'saving' | 'done' | 'error';

interface EditingState {
  questionId: QuestionId;
  currentDraft: string;
}

export default function InterviewReviewScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const [phase, setPhase] = useState<LoadPhase>('loading');
  const [companionName, setCompanionName] = useState('your companion');
  const [kidSafe, setKidSafe] = useState(false);
  const [characterType, setCharacterType] = useState<string | null>(null);

  // Answers as mutable ref for edits; display state derived from it
  const answersRef = useRef<StoredInterviewAnswer[]>([]);
  const [answers, setAnswers] = useState<StoredInterviewAnswer[]>([]);

  // Preference state
  const [frequencyDial, setFrequencyDial] = useState(100);
  const [replyLength, setReplyLength] = useState<string>('medium');
  const origFreqRef = useRef(100);
  const origReplyRef = useRef<string>('medium');

  // Corrections accumulated from edits/clears — flushed on save
  const correctionsRef = useRef<InterviewTurn[]>([]);

  // Inline editing state — one question open at a time
  const [editing, setEditing] = useState<EditingState | null>(null);

  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([getCompanionProfile(), getInterviewAnswers()])
      .then(([profile, ia]) => {
        if (!alive) return;
        if (profile?.companion_name) setCompanionName(profile.companion_name);
        const ct = (profile?.character_type ?? null) as CharacterType | null;
        setCharacterType(ct);
        setKidSafe(ct != null && KID_SAFE_CHARACTERS.includes(ct));

        const stored = ia?.answers ?? [];
        answersRef.current = stored;
        setAnswers([...stored]);

        const fd = ia?.frequency_dial ?? profile?.frequency_dial ?? 100;
        const rl = ia?.reply_length ?? 'medium';
        setFrequencyDial(fd);
        setReplyLength(rl);
        origFreqRef.current = fd;
        origReplyRef.current = rl;

        setPhase('ready');
      })
      .catch(() => { if (alive) setPhase('error'); });
    return () => { alive = false; };
  }, []);

  const questions = useMemo(
    () => getInterviewQuestions(kidSafe, characterType),
    [kidSafe, characterType],
  );

  // Fact questions only (not preference questions)
  const factQuestions = useMemo(
    () => questions.filter((q) => !q.pref),
    [questions],
  );

  const getAnswer = useCallback(
    (questionId: QuestionId) => answers.find((a) => a.questionId === questionId),
    [answers],
  );

  // Start editing a question
  const startEdit = useCallback((questionId: QuestionId, currentAnswer: string) => {
    setEditing({ questionId, currentDraft: currentAnswer });
  }, []);

  // Commit an edit
  const commitEdit = useCallback(
    (q: ReturnType<typeof getInterviewQuestions>[number]) => {
      if (!editing || editing.questionId !== q.id) return;
      const newText = editing.currentDraft.trim();
      const old = answers.find((a) => a.questionId === q.id);

      if (!newText) {
        // Blank draft == clear
        if (old) {
          const correction = buildCorrectionTurns(old, null);
          if (correction.length) correctionsRef.current.push(...correction);
          const next = answers.filter((a) => a.questionId !== q.id);
          answersRef.current = next;
          setAnswers(next);
        }
        setEditing(null);
        return;
      }

      if (old) {
        if (newText !== old.answer.trim()) {
          const correction = buildCorrectionTurns(old, newText);
          if (correction.length) correctionsRef.current.push(...correction);
        }
        const next = answers.map((a) =>
          a.questionId === q.id ? { ...a, answer: newText } : a,
        );
        answersRef.current = next;
        setAnswers(next);
      } else {
        // Adding a previously skipped answer — seed it into companion memory
        // the same way the original interview does, so the companion learns
        // the new fact immediately on the next conversation.
        const additionTurns = buildInterviewTurns([
          { questionText: q.question(companionName), answer: newText },
        ]);
        if (additionTurns.length) correctionsRef.current.push(...additionTurns);

        const next = [
          ...answers,
          {
            questionId: q.id,
            questionText: q.question(companionName),
            answer: newText,
          },
        ];
        answersRef.current = next;
        setAnswers(next);
      }
      setEditing(null);
    },
    [editing, answers, companionName],
  );

  // Clear (remove) an answer
  const clearAnswer = useCallback(
    (questionId: QuestionId) => {
      const old = answers.find((a) => a.questionId === questionId);
      if (!old) return;
      const correction = buildCorrectionTurns(old, null);
      if (correction.length) correctionsRef.current.push(...correction);
      const next = answers.filter((a) => a.questionId !== questionId);
      answersRef.current = next;
      setAnswers(next);
      if (editing?.questionId === questionId) setEditing(null);
    },
    [answers, editing],
  );

  const handleSave = useCallback(async () => {
    setPhase('saving');
    setSaveError(null);
    try {
      const prefChanges: { frequency_dial?: number; reply_length?: string } = {};
      if (frequencyDial !== origFreqRef.current) prefChanges.frequency_dial = frequencyDial;
      if (replyLength !== origReplyRef.current) prefChanges.reply_length = replyLength;

      const ok = await saveInterviewAnswers(
        answersRef.current,
        correctionsRef.current.length ? correctionsRef.current : undefined,
        Object.keys(prefChanges).length ? prefChanges : undefined,
      );

      if (!ok) {
        setSaveError('Could not save — please try again.');
        setPhase('ready');
        return;
      }

      // Notify the mounted map immediately so a mid-drive freq change takes
      // effect right now — not only on the next app restart.
      if (prefChanges.frequency_dial !== undefined) {
        emitCompanionFreqChange(prefChanges.frequency_dial);
      }

      correctionsRef.current = [];
      origFreqRef.current = frequencyDial;
      origReplyRef.current = replyLength;
      setPhase('done');
    } catch {
      setSaveError('Something went wrong. Your answers were not saved.');
      setPhase('ready');
    }
  }, [frequencyDial, replyLength]);

  if (phase === 'loading') {
    return (
      <View style={[styles.root, styles.center]}>
        <ActivityIndicator color={c.primary} />
      </View>
    );
  }

  if (phase === 'done') {
    return (
      <View style={[styles.root, styles.center, { paddingHorizontal: 32 }]}>
        <Text style={styles.doneEmoji}>✓</Text>
        <Text style={styles.doneTitle}>Saved</Text>
        <Text style={styles.doneSub}>
          Your companion will use the updated answers from your next conversation.
        </Text>
        <Pressable style={styles.primaryBtn} onPress={() => router.replace('/map')}>
          <Text style={styles.primaryBtnText}>BACK TO MAP</Text>
        </Pressable>
      </View>
    );
  }

  if (phase === 'error') {
    return (
      <View style={[styles.root, styles.center, { paddingHorizontal: 32 }]}>
        <Text style={styles.doneTitle}>Couldn't load your answers</Text>
        <Pressable style={styles.primaryBtn} onPress={() => router.replace('/map')}>
          <Text style={styles.primaryBtnText}>BACK TO MAP</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 40 },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        {/* Header */}
        <Pressable
          style={styles.backRow}
          onPress={() => router.replace('/map')}
          testID="review-back-btn"
        >
          <Feather name="arrow-left" size={18} color={c.mutedForeground} />
          <Text style={styles.backLabel}>Back to map</Text>
        </Pressable>

        <Text style={styles.title}>YOUR ANSWERS</Text>
        <Text style={styles.reassurance}>{INTERVIEW_REASSURANCE}</Text>

        <View style={styles.divider} />

        {/* Fact questions */}
        <Text style={styles.sectionHeader}>ABOUT YOU</Text>
        {factQuestions.map((q) => {
          const stored = getAnswer(q.id);
          const isEditing = editing?.questionId === q.id;

          return (
            <View key={q.id} style={styles.questionCard} testID={`review-question-${q.id}`}>
              <Text style={styles.questionText}>{q.question(companionName)}</Text>
              {q.note && <Text style={styles.questionNote}>{q.note}</Text>}

              {isEditing ? (
                <View style={styles.editArea}>
                  <TextInput
                    style={styles.editInput}
                    value={editing.currentDraft}
                    onChangeText={(t) => setEditing((e) => e ? { ...e, currentDraft: t } : e)}
                    multiline
                    autoFocus
                    placeholder="Type your answer…"
                    placeholderTextColor={c.mutedForeground}
                    testID={`review-edit-input-${q.id}`}
                  />
                  <View style={styles.editActions}>
                    <Pressable
                      style={styles.saveEditBtn}
                      onPress={() => commitEdit(q)}
                      testID={`review-save-edit-${q.id}`}
                    >
                      <Text style={styles.saveEditBtnText}>Save</Text>
                    </Pressable>
                    <Pressable
                      style={styles.cancelEditBtn}
                      onPress={() => setEditing(null)}
                      testID={`review-cancel-edit-${q.id}`}
                    >
                      <Text style={styles.cancelEditBtnText}>Cancel</Text>
                    </Pressable>
                  </View>
                </View>
              ) : stored ? (
                <View style={styles.answerRow}>
                  <Text style={styles.answerText} numberOfLines={3}>
                    {stored.answer}
                  </Text>
                  <View style={styles.answerActions}>
                    <Pressable
                      style={styles.editBtn}
                      onPress={() => startEdit(q.id, stored.answer)}
                      testID={`review-edit-btn-${q.id}`}
                    >
                      <Feather name="edit-2" size={14} color={c.primary} />
                      <Text style={styles.editBtnText}>Edit</Text>
                    </Pressable>
                    <Pressable
                      style={styles.clearBtn}
                      onPress={() => clearAnswer(q.id)}
                      testID={`review-clear-btn-${q.id}`}
                    >
                      <Feather name="x" size={14} color={c.mutedForeground} />
                      <Text style={styles.clearBtnText}>Clear</Text>
                    </Pressable>
                  </View>
                </View>
              ) : (
                <Pressable
                  style={styles.notAnsweredRow}
                  onPress={() => startEdit(q.id, '')}
                  testID={`review-add-btn-${q.id}`}
                >
                  <Feather name="plus" size={14} color={c.primary} />
                  <Text style={styles.notAnsweredText}>Add an answer</Text>
                </Pressable>
              )}
            </View>
          );
        })}

        <View style={styles.divider} />

        {/* Preferences */}
        <Text style={styles.sectionHeader}>YOUR PREFERENCES</Text>
        <Text style={styles.prefSubhead}>
          How often should {companionName} start conversations?
        </Text>
        {FREQUENCY_OPTIONS.map((opt) => (
          <Pressable
            key={opt.dial}
            style={[styles.choiceBtn, frequencyDial === opt.dial && styles.choiceBtnSelected]}
            onPress={() => setFrequencyDial(opt.dial)}
            testID={`review-freq-${opt.dial}`}
          >
            <Text
              style={[
                styles.choiceText,
                frequencyDial === opt.dial && styles.choiceTextSelected,
              ]}
            >
              {opt.label}
            </Text>
          </Pressable>
        ))}

        <Text style={[styles.prefSubhead, { marginTop: 20 }]}>
          How long should {companionName}'s replies be?
        </Text>
        {REPLY_LENGTH_OPTIONS.map((opt) => (
          <Pressable
            key={opt.value}
            style={[styles.choiceBtn, replyLength === opt.value && styles.choiceBtnSelected]}
            onPress={() => setReplyLength(opt.value)}
            testID={`review-reply-${opt.value}`}
          >
            <Text
              style={[
                styles.choiceText,
                replyLength === opt.value && styles.choiceTextSelected,
              ]}
            >
              {opt.label}
            </Text>
          </Pressable>
        ))}

        <View style={styles.divider} />

        {/* Privacy note repeated */}
        <Text style={styles.privacyRepeat}>
          🔒 Nothing here is shared with other users or used to train AI models.
          You can erase everything at any time by clearing your companion's memory
          from settings.
        </Text>

        {saveError && (
          <Text style={styles.saveError}>{saveError}</Text>
        )}

        <Pressable
          style={[styles.primaryBtn, phase === 'saving' && styles.btnDisabled]}
          onPress={handleSave}
          disabled={phase === 'saving'}
          testID="review-save-btn"
        >
          {phase === 'saving' ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.primaryBtnText}>SAVE CHANGES</Text>
          )}
        </Pressable>

        <Pressable
          style={styles.ghostBtn}
          onPress={() => router.replace('/map')}
          testID="review-discard-btn"
        >
          <Text style={styles.ghostBtnText}>DISCARD CHANGES</Text>
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: c.background },
  center: { justifyContent: 'center', alignItems: 'center' },
  scroll: { flex: 1 },
  content: { paddingHorizontal: 20, gap: 12 },

  backRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 8,
  },
  backLabel: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    color: c.mutedForeground,
  },

  title: {
    fontFamily: 'Inter_700Bold',
    fontSize: 22,
    color: c.foreground,
    letterSpacing: 4,
  },
  reassurance: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    color: c.mutedForeground,
    lineHeight: 19,
  },

  sectionHeader: {
    fontFamily: 'Inter_700Bold',
    fontSize: 11,
    color: c.mutedForeground,
    letterSpacing: 3,
    marginTop: 4,
    marginBottom: 2,
  },

  divider: {
    height: 1,
    backgroundColor: c.border,
    marginVertical: 8,
  },

  questionCard: {
    backgroundColor: c.card,
    borderWidth: 1,
    borderColor: c.border,
    padding: 14,
    gap: 8,
  },
  questionText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 14,
    color: c.foreground,
    lineHeight: 20,
  },
  questionNote: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    color: c.mutedForeground,
    fontStyle: 'italic',
    lineHeight: 16,
  },

  answerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  answerText: {
    flex: 1,
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    color: c.foreground,
    lineHeight: 20,
  },
  answerActions: {
    flexDirection: 'row',
    gap: 8,
    flexShrink: 0,
  },
  editBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    padding: 4,
  },
  editBtnText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 12,
    color: c.primary,
  },
  clearBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    padding: 4,
  },
  clearBtnText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 12,
    color: c.mutedForeground,
  },

  notAnsweredRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 2,
  },
  notAnsweredText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 13,
    color: c.primary,
  },

  editArea: { gap: 8 },
  editInput: {
    backgroundColor: c.background,
    borderWidth: 1,
    borderColor: c.border,
    color: c.foreground,
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    padding: 10,
    minHeight: 70,
    textAlignVertical: 'top',
  },
  editActions: {
    flexDirection: 'row',
    gap: 8,
  },
  saveEditBtn: {
    backgroundColor: c.primary,
    paddingVertical: 8,
    paddingHorizontal: 16,
  },
  saveEditBtnText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 13,
    color: '#fff',
    letterSpacing: 1,
  },
  cancelEditBtn: {
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  cancelEditBtnText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 13,
    color: c.mutedForeground,
  },

  prefSubhead: {
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    color: c.foreground,
    lineHeight: 20,
    marginBottom: 4,
  },
  choiceBtn: {
    backgroundColor: c.card,
    borderWidth: 1,
    borderColor: c.border,
    padding: 14,
    marginBottom: 6,
  },
  choiceBtnSelected: {
    borderColor: c.primary,
    backgroundColor: c.primary + '12',
  },
  choiceText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 14,
    color: c.foreground,
  },
  choiceTextSelected: {
    color: c.primary,
  },

  privacyRepeat: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    color: c.mutedForeground,
    lineHeight: 18,
    fontStyle: 'italic',
  },

  saveError: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    color: '#dc2626',
    lineHeight: 18,
  },

  primaryBtn: {
    backgroundColor: c.primary,
    padding: 16,
    alignItems: 'center',
    marginTop: 8,
  },
  primaryBtnText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 15,
    color: '#fff',
    letterSpacing: 2,
  },
  btnDisabled: { opacity: 0.5 },

  ghostBtn: { padding: 10, alignItems: 'center' },
  ghostBtnText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 13,
    color: c.mutedForeground,
    letterSpacing: 1,
  },

  doneEmoji: {
    fontSize: 48,
    marginBottom: 16,
    color: c.primary,
  },
  doneTitle: {
    fontFamily: 'Inter_700Bold',
    fontSize: 20,
    color: c.foreground,
    marginBottom: 8,
  },
  doneSub: {
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    color: c.mutedForeground,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 24,
  },
});
