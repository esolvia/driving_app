import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getMoodAnimationTier,
  MOODS,
  INTENSE_TONES,
  CALM_TONES,
  DEFAULT_TONES,
  type MoodAnimationTier,
} from '../lib/dailyMood.js';

// ---------------------------------------------------------------------------
// Expected tier for every tone that currently exists in MOODS.
// When a new mood is added, a corresponding entry MUST be added here — the
// "total tones covered" assertion below will fail if it is missing.
// ---------------------------------------------------------------------------
const EXPECTED: Record<string, MoodAnimationTier> = {
  // INTENSE
  'manic':          'intense',
  'furious':        'intense',
  'short-fuse':     'intense',
  'spiteful':       'intense',
  'vicious':        'intense',
  'catastrophising':'intense',
  'frantic':        'intense',
  'incoherent':     'intense',
  'unhinged-happy': 'intense',
  'brittle':        'intense',

  // CALM
  'eerie-calm':     'calm',
  'introspective':  'calm',
  'sarcastic':      'calm',
  'exhausted':      'calm',
  'regretful':      'calm',
  'contemptuous':   'calm',

  // DEFAULT (everything else in MOODS)
  'bitter':         'default',
  'miserable':      'default',
  'petty':          'default',
  'smug':           'default',
  'delusional':     'default',
  'seething':       'default',
  'overwhelmed':    'default',
  'competitive':    'default',
  'nostalgic':      'default',
  'existential':    'default',
  'overbearing':    'default',
  'menacing':       'default',
  'paranoid':       'default',
  'zen':            'default',
};

describe('getMoodAnimationTier', () => {
  it('maps every tone in MOODS to its expected tier', () => {
    for (const mood of MOODS) {
      const expected = EXPECTED[mood.tone];
      assert.ok(
        expected !== undefined,
        `Tone "${mood.tone}" (label: "${mood.label}") is missing from the EXPECTED map in the test — ` +
        `add it with the correct MoodAnimationTier so future reviewers can confirm intent.`,
      );
      assert.equal(
        getMoodAnimationTier(mood.tone),
        expected,
        `Tone "${mood.tone}" returned "${getMoodAnimationTier(mood.tone)}" but expected "${expected}"`,
      );
    }
  });

  it('test EXPECTED map covers exactly as many tones as MOODS contains', () => {
    const moodTones = new Set(MOODS.map((m) => m.tone));
    const coveredTones = Object.keys(EXPECTED);

    const missing = [...moodTones].filter((t) => !EXPECTED[t]);
    const extra   = coveredTones.filter((t) => !moodTones.has(t));

    assert.equal(
      missing.length,
      0,
      `These tones exist in MOODS but are not in the test EXPECTED map: ${missing.join(', ')}`,
    );
    assert.equal(
      extra.length,
      0,
      `These tones are in the test EXPECTED map but not in MOODS (stale?): ${extra.join(', ')}`,
    );
  });

  it('INTENSE_TONES and CALM_TONES are disjoint — no tone can be in both sets', () => {
    const overlap = [...INTENSE_TONES].filter((t) => CALM_TONES.has(t));
    assert.equal(
      overlap.length,
      0,
      `These tones appear in both INTENSE_TONES and CALM_TONES: ${overlap.join(', ')}`,
    );
  });

  it('every tone in INTENSE_TONES appears in MOODS', () => {
    const moodTones = new Set(MOODS.map((m) => m.tone));
    const orphans = [...INTENSE_TONES].filter((t) => !moodTones.has(t));
    assert.equal(
      orphans.length,
      0,
      `These tones are in INTENSE_TONES but have no matching MOODS entry: ${orphans.join(', ')}`,
    );
  });

  it('every tone in CALM_TONES appears in MOODS', () => {
    const moodTones = new Set(MOODS.map((m) => m.tone));
    const orphans = [...CALM_TONES].filter((t) => !moodTones.has(t));
    assert.equal(
      orphans.length,
      0,
      `These tones are in CALM_TONES but have no matching MOODS entry: ${orphans.join(', ')}`,
    );
  });

  it('returns "intense" for all INTENSE_TONES', () => {
    for (const tone of INTENSE_TONES) {
      assert.equal(getMoodAnimationTier(tone), 'intense', `Expected "intense" for tone "${tone}"`);
    }
  });

  it('returns "calm" for all CALM_TONES', () => {
    for (const tone of CALM_TONES) {
      assert.equal(getMoodAnimationTier(tone), 'calm', `Expected "calm" for tone "${tone}"`);
    }
  });

  it('returns "default" for every tone in MOODS not in INTENSE_TONES or CALM_TONES', () => {
    for (const mood of MOODS) {
      if (!INTENSE_TONES.has(mood.tone) && !CALM_TONES.has(mood.tone)) {
        assert.equal(
          getMoodAnimationTier(mood.tone),
          'default',
          `Expected "default" for tone "${mood.tone}" (label: "${mood.label}")`,
        );
      }
    }
  });

  it('every tone in MOODS is explicitly classified in exactly one of INTENSE_TONES, CALM_TONES, or DEFAULT_TONES', () => {
    for (const mood of MOODS) {
      const memberships = [
        INTENSE_TONES.has(mood.tone),
        CALM_TONES.has(mood.tone),
        DEFAULT_TONES.has(mood.tone),
      ].filter(Boolean).length;
      assert.equal(
        memberships,
        1,
        memberships === 0
          ? `Tone "${mood.tone}" (label: "${mood.label}") is not classified — add it to INTENSE_TONES, CALM_TONES, or DEFAULT_TONES in lib/dailyMood.ts. ` +
            `Unclassified tones silently fall back to the 'default' animation.`
          : `Tone "${mood.tone}" (label: "${mood.label}") appears in ${memberships} classification sets — it must be in exactly one.`,
      );
    }
  });

  it('every tone in DEFAULT_TONES appears in MOODS', () => {
    const moodTones = new Set(MOODS.map((m) => m.tone));
    const orphans = [...DEFAULT_TONES].filter((t) => !moodTones.has(t));
    assert.equal(
      orphans.length,
      0,
      `These tones are in DEFAULT_TONES but have no matching MOODS entry (stale?): ${orphans.join(', ')}`,
    );
  });

  it('returns "default" for every tone in DEFAULT_TONES', () => {
    for (const tone of DEFAULT_TONES) {
      assert.equal(getMoodAnimationTier(tone), 'default', `Expected "default" for tone "${tone}"`);
    }
  });

  // -------------------------------------------------------------------------
  // Red-glow guard: the intense tier is what drives the red aura styling
  // (tinted background + red shadow) wherever the mood is rendered.  Calm and
  // default moods must NEVER resolve to 'intense', or peaceful days would
  // accidentally render with the red glow.
  // -------------------------------------------------------------------------
  it('red glow stays off: no calm or default tone ever resolves to "intense"', () => {
    for (const mood of MOODS) {
      if (INTENSE_TONES.has(mood.tone)) continue;
      assert.notEqual(
        getMoodAnimationTier(mood.tone),
        'intense',
        `Calm/default tone "${mood.tone}" (label: "${mood.label}") resolved to "intense" — ` +
        `this would render the red glow on a calm/peaceful mood day.`,
      );
    }
    // Unknown tones must also stay glow-free.
    assert.notEqual(getMoodAnimationTier('some-future-tone'), 'intense');
  });

  it('red glow stays on: every tone that maps to "intense" is a registered INTENSE_TONES entry', () => {
    for (const tone of INTENSE_TONES) {
      assert.equal(getMoodAnimationTier(tone), 'intense', `Expected glow tier for "${tone}"`);
    }
  });

  it('returns "default" for an unknown/unregistered tone', () => {
    assert.equal(getMoodAnimationTier('totally-made-up'), 'default');
    assert.equal(getMoodAnimationTier(''), 'default');
  });
});
