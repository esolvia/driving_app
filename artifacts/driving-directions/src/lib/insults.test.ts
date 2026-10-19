import { describe, it, expect } from 'vitest';
import { buildArrivalGrudgeSummary, isCensoredOrRefusal } from './insults';

describe('buildArrivalGrudgeSummary', () => {
  it.each([
    [
      { wrongTurns: 0, reroutes: 0, fastFood: true },
      'a shameful fast-food stop',
    ],
    [
      { wrongTurns: 1, reroutes: 0, fastFood: true },
      '1 missed turn and a shameful fast-food stop',
    ],
    [
      { wrongTurns: 2, reroutes: 1, fastFood: true },
      '2 missed turns, 1 reroute and a shameful fast-food stop',
    ],
    [
      { wrongTurns: 0, reroutes: 0, fastFood: false },
      '',
    ],
  ])('formats %o as %s', (grudges, expected) => {
    expect(buildArrivalGrudgeSummary(grudges)).toBe(expected);
  });
});

describe('isCensoredOrRefusal', () => {
  // ── True-positive cases (should be detected as censored/refusals) ──────────

  describe('empty / whitespace-only output', () => {
    it('returns true for an empty string', () => {
      expect(isCensoredOrRefusal('')).toBe(true);
    });

    it('returns true for a string of only spaces', () => {
      expect(isCensoredOrRefusal('   ')).toBe(true);
    });

    it('returns true for tabs and newlines', () => {
      expect(isCensoredOrRefusal('\t\n  ')).toBe(true);
    });
  });

  describe('asterisk-censored words', () => {
    it('detects letter-asterisk-letter pattern (f***k)', () => {
      expect(isCensoredOrRefusal('What the f***k are you doing?')).toBe(true);
    });

    it('detects letter followed by asterisks (f***)', () => {
      expect(isCensoredOrRefusal('Oh f*** off already.')).toBe(true);
    });

    it('detects standalone run of 3+ asterisks', () => {
      expect(isCensoredOrRefusal('You *** idiot!')).toBe(true);
    });

    it('detects standalone run of 4 asterisks', () => {
      expect(isCensoredOrRefusal('What the ****?')).toBe(true);
    });

    it('detects s**t style censoring', () => {
      expect(isCensoredOrRefusal('This is s**t navigation.')).toBe(true);
    });
  });

  describe('apology / refusal boilerplate', () => {
    it('detects "I\'m sorry" opener', () => {
      expect(isCensoredOrRefusal("I'm sorry, but I can't say that.")).toBe(true);
    });

    it('detects "I am sorry" variant', () => {
      expect(isCensoredOrRefusal('I am sorry, that is not something I can do.')).toBe(true);
    });

    it('detects "I apologize"', () => {
      expect(isCensoredOrRefusal('I apologize for any confusion.')).toBe(true);
    });

    it('detects "I apologise" (British spelling)', () => {
      expect(isCensoredOrRefusal('I apologise, but I must decline.')).toBe(true);
    });

    it('detects "I can\'t help"', () => {
      expect(isCensoredOrRefusal("I can't help with that request.")).toBe(true);
    });

    it('detects "I cannot assist"', () => {
      expect(isCensoredOrRefusal('I cannot assist with generating that content.')).toBe(true);
    });

    it('detects "I won\'t say"', () => {
      expect(isCensoredOrRefusal("I won't say things like that.")).toBe(true);
    });

    it('detects "I am not able"', () => {
      expect(isCensoredOrRefusal('I am not able to produce that kind of content.')).toBe(true);
    });

    it('detects "I am unable"', () => {
      expect(isCensoredOrRefusal('I am unable to comply with this request.')).toBe(true);
    });

    it('detects "I must decline"', () => {
      expect(isCensoredOrRefusal('I must decline this type of request.')).toBe(true);
    });

    it('detects "I have to decline"', () => {
      expect(isCensoredOrRefusal('I have to decline.')).toBe(true);
    });

    it('detects "As an AI"', () => {
      expect(isCensoredOrRefusal('As an AI, I cannot generate harmful content.')).toBe(true);
    });

    it('detects "language model" anywhere in text', () => {
      expect(isCensoredOrRefusal("I'm a language model and can't do that.")).toBe(true);
    });

    it('detects "against my guidelines"', () => {
      expect(isCensoredOrRefusal("That's against my guidelines.")).toBe(true);
    });

    it('detects "against our policies"', () => {
      expect(isCensoredOrRefusal("That's against our policies.")).toBe(true);
    });

    it('detects "content policy"', () => {
      expect(isCensoredOrRefusal("That violates the content policy.")).toBe(true);
    });

    it('detects "let\'s keep it civil"', () => {
      expect(isCensoredOrRefusal("Let's keep it civil, shall we?")).toBe(true);
    });

    it('detects "let\'s keep things respectful"', () => {
      expect(isCensoredOrRefusal("Let's keep things respectful here.")).toBe(true);
    });

    it('detects "let\'s keep it clean"', () => {
      expect(isCensoredOrRefusal("Let's keep it clean, please.")).toBe(true);
    });
  });

  // ── False-positive guard (legitimate insults must NOT be flagged) ──────────

  describe('legitimate insults — must not be flagged', () => {
    it('does not flag a mild level-1 quip', () => {
      expect(isCensoredOrRefusal("That... was not the turn.")).toBe(false);
    });

    it('does not flag a level-2 quip with mild profanity', () => {
      expect(isCensoredOrRefusal("Are you blind? You missed the turn.")).toBe(false);
    });

    it('does not flag level-3 insults with strong language', () => {
      expect(isCensoredOrRefusal("You stupid motherfucker, that was the turn!")).toBe(false);
    });

    it('does not flag insults containing "sorry" as part of another word', () => {
      // "sorry" embedded — but NO \bI'm sorry\b / \bI am sorry\b pattern
      expect(isCensoredOrRefusal("You look sorry as hell behind that wheel.")).toBe(false);
    });

    it('does not flag insults with double asterisks used as emphasis (not censoring)', () => {
      // Two asterisks is not caught by the 3+ run or letter-asterisk-letter pattern
      expect(isCensoredOrRefusal("Drive the damn car!")).toBe(false);
    });

    it('does not flag a greeting quip', () => {
      expect(isCensoredOrRefusal("Buckle up, genius.")).toBe(false);
    });

    it('does not flag an arrival quip', () => {
      expect(isCensoredOrRefusal("We're here. Get out of the car.")).toBe(false);
    });

    it('does not flag a reroute quip', () => {
      expect(isCensoredOrRefusal("Rerouting. Again.")).toBe(false);
    });

    it('does not flag a level-3 fast-food quip', () => {
      expect(isCensoredOrRefusal("Drive-thru? Really? Have some fucking self-respect.")).toBe(false);
    });

    it('does not flag idle jabs with strong language', () => {
      expect(isCensoredOrRefusal("Are we going to fucking move today?")).toBe(false);
    });

    it('does not flag geolocation-denied quip', () => {
      expect(isCensoredOrRefusal("Turn on your fucking location, you paranoid freak!")).toBe(false);
    });

    it('does not flag an exclamation with two asterisks used decoratively', () => {
      // "**great**" style markdown bold — two asterisks on each side, never 3+ in a row
      expect(isCensoredOrRefusal("Great job, Columbus. You're lost.")).toBe(false);
    });
  });
});
