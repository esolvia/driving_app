/**
 * Daily mood engine — deterministic from today's date, same mood all day,
 * different every day.  Guarantees no repeated mood within any 30-day window.
 */

export interface DailyMood {
  /** Short display label shown in the gate UI */
  label: string;
  /** One-word intensity adjective passed to the insult API */
  tone: string;
  /** Emoji shown next to the label */
  emoji: string;
}

/**
 * Exactly 30 moods — one per slot in the rolling cycle.
 * IMPORTANT: this array must stay at exactly 30 entries.  The algorithm
 * uses (dayIndex % 30) as an index, so any 30 consecutive days hit every
 * entry exactly once — no repeats in any 30-day window, guaranteed.
 */
export const MOODS: DailyMood[] = [
  { label: 'Post-Breakup Bitter',         tone: 'bitter',           emoji: '💔' },
  { label: 'Dangerously Caffeinated',     tone: 'manic',            emoji: '☕' },
  { label: 'Passive-Aggressively Polite', tone: 'sarcastic',        emoji: '🙂' },
  { label: 'Furious at Everything',       tone: 'furious',          emoji: '🤬' },
  { label: 'Monday Energy',               tone: 'miserable',        emoji: '😩' },
  { label: 'Suspiciously Cheerful',       tone: 'unhinged-happy',   emoji: '😁' },
  { label: 'Hangry',                      tone: 'short-fuse',       emoji: '😤' },
  { label: 'Disappointed in Humanity',    tone: 'contemptuous',     emoji: '😒' },
  { label: 'Running on Spite',            tone: 'spiteful',         emoji: '😈' },
  { label: 'Aggressively Tired',          tone: 'exhausted',        emoji: '😴' },
  { label: 'Full of Regrets',             tone: 'regretful',        emoji: '🫤' },
  { label: 'Friday Afternoon Manic',      tone: 'frantic',          emoji: '🎉' },
  { label: 'Petty and Proud',             tone: 'petty',            emoji: '💅' },
  { label: 'Just Left Therapy',           tone: 'introspective',    emoji: '🛋️' },
  { label: 'Pre-Coffee Chaos',            tone: 'incoherent',       emoji: '🌀' },
  { label: 'Smug About Everything',       tone: 'smug',             emoji: '😏' },
  { label: 'Catastrophising',             tone: 'catastrophising',  emoji: '🚨' },
  { label: 'Barely Holding It Together',  tone: 'brittle',          emoji: '🧵' },
  { label: 'Out for Blood',               tone: 'vicious',          emoji: '🔪' },
  { label: 'Unsettlingly Calm',           tone: 'eerie-calm',       emoji: '😐' },
  { label: 'Irrationally Optimistic',     tone: 'delusional',       emoji: '🌈' },
  { label: 'Quietly Seething',            tone: 'seething',         emoji: '😑' },
  { label: 'Dramatically Overwhelmed',    tone: 'overwhelmed',      emoji: '😫' },
  { label: 'Unnecessarily Competitive',   tone: 'competitive',      emoji: '🏆' },
  { label: 'Nostalgic and Bitter',        tone: 'nostalgic',        emoji: '📼' },
  { label: 'Existentially Distracted',    tone: 'existential',      emoji: '🌌' },
  { label: 'Aggressively Helpful',        tone: 'overbearing',      emoji: '🫶' },
  { label: 'Low-Key Menacing',            tone: 'menacing',         emoji: '🌚' },
  { label: 'Paranoid but Correct',        tone: 'paranoid',         emoji: '👁️' },
  { label: 'Strangely at Peace',          tone: 'zen',              emoji: '🕊️' },
];

/** Fixed base date — days are counted from here. */
const BASE_MS = new Date('2020-01-01T12:00:00Z').getTime();

/**
 * Animation tier for a mood:
 * - 'intense'  → fast repeating pulse (scale) — high-energy moods
 * - 'calm'     → very slow opacity breathe — low-key moods
 * - 'default'  → gentle slow scale breathe or no animation
 */
export type MoodAnimationTier = 'intense' | 'calm' | 'default';

export const INTENSE_TONES = new Set([
  'manic',
  'furious',
  'short-fuse',
  'spiteful',
  'vicious',
  'catastrophising',
  'frantic',
  'incoherent',
  'unhinged-happy',
  'brittle',
]);

export const CALM_TONES = new Set([
  'eerie-calm',
  'introspective',
  'sarcastic',
  'exhausted',
  'regretful',
  'contemptuous',
]);

/**
 * Tones that are INTENTIONALLY classified as 'default'.
 * Every tone in MOODS must appear in exactly one of INTENSE_TONES,
 * CALM_TONES, or DEFAULT_TONES — enforced by moodAnimationTier.test.ts.
 * Adding a new mood without placing its tone in one of the three sets
 * fails the test, preventing a silent fallback to 'default'.
 */
export const DEFAULT_TONES = new Set([
  'bitter',
  'miserable',
  'petty',
  'smug',
  'delusional',
  'seething',
  'overwhelmed',
  'competitive',
  'nostalgic',
  'existential',
  'overbearing',
  'menacing',
  'paranoid',
  'zen',
]);

/** Returns which animation tier a mood belongs to. */
export function getMoodAnimationTier(tone: string): MoodAnimationTier {
  if (INTENSE_TONES.has(tone)) return 'intense';
  if (CALM_TONES.has(tone)) return 'calm';
  return 'default';
}

/**
 * Returns today's mood — same result for the whole day, changes every day.
 *
 * Algorithm: compute the day's index from a fixed base date, then use
 * (dayIndex % 30) to select from the pool.  Because consecutive integers
 * mod 30 are always distinct, any 30 consecutive days will cycle through
 * every mood exactly once — no repeats guaranteed in any 30-day window.
 */
export function getMoodOfDay(dateStr?: string): DailyMood {
  const today = dateStr ?? new Date().toISOString().slice(0, 10);
  // Use noon UTC to avoid DST / timezone edge cases near midnight.
  const dayIndex = Math.floor((new Date(today + 'T12:00:00Z').getTime() - BASE_MS) / MS_PER_DAY);
  const idx = ((dayIndex % 30) + 30) % 30; // (+30) guards against negative dayIndex
  return MOODS[idx]!;
}

const MS_PER_DAY = 86_400_000;
