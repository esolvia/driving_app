/**
 * expandStreetAbbreviations — TTS must say "Drive", not "D-R" (#say-drive).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expandStreetAbbreviations } from '../lib/speechText';

test('expands common street suffixes', () => {
  assert.equal(
    expandStreetAbbreviations('Turn left toward English Oaks Dr'),
    'Turn left toward English Oaks Drive',
  );
  assert.equal(expandStreetAbbreviations('Head southeast on W 33rd St toward 5th Ave'),
    'Head southeast on West 33rd Street toward 5th Avenue');
  assert.equal(expandStreetAbbreviations('Turn right onto Maple Ln.'), 'Turn right onto Maple Lane.');
  assert.equal(expandStreetAbbreviations('Continue on Sunset Blvd, then merge'),
    'Continue on Sunset Boulevard, then merge');
  assert.equal(expandStreetAbbreviations('Take Hwy 153 to Oak Rd'), 'Take Highway 153 to Oak Road');
  assert.equal(expandStreetAbbreviations('onto Peachtree Ct'), 'onto Peachtree Court');
});

test('compass directions expand inside street names — even lowercased callouts', () => {
  // Callouts lowercase instructions before speaking; "w" must still expand.
  assert.equal(
    expandStreetAbbreviations('in 500 feet, turn left onto w main st.'),
    'in 500 feet, turn left onto west main street.',
  );
  assert.equal(expandStreetAbbreviations('Turn right onto N 1st Ave'),
    'Turn right onto North 1st Avenue');
  assert.equal(expandStreetAbbreviations('Merge onto SE Powell Blvd'),
    'Merge onto Southeast Powell Boulevard');
});

test('compass directions do NOT expand in free prose (no street suffix nearby)', () => {
  assert.equal(expandStreetAbbreviations('head w for a bit'), 'head w for a bit');
  assert.equal(expandStreetAbbreviations('that was plan E all along'),
    'that was plan E all along');
  assert.equal(expandStreetAbbreviations('take the I-80 W ramp'),
    'take the I-80 W ramp');
});

test('expands Pl to Place', () => {
  assert.equal(expandStreetAbbreviations('Turn left onto Maple Pl'),
    'Turn left onto Maple Place');
});

test('preserves lowercase register from sim callouts', () => {
  assert.equal(
    expandStreetAbbreviations('in about half a mile, turn left onto english oaks dr.'),
    'in about half a mile, turn left onto english oaks drive.',
  );
  assert.equal(expandStreetAbbreviations('turn right onto main st.'), 'turn right onto main street.');
});

test('does not touch Saint/Doctor prefixes or ordinals', () => {
  assert.equal(expandStreetAbbreviations('Turn onto St Louis Ave'), 'Turn onto St Louis Avenue');
  assert.equal(expandStreetAbbreviations('Visit Dr Smith today'), 'Visit Dr Smith today');
  // Known limitation (accepted): "Dr." before a lowercase word would expand —
  // which is why map.tsx only normalizes nav-priority speech, never AI prose.
  assert.equal(expandStreetAbbreviations('Turn onto 31st Ave'), 'Turn onto 31st Avenue');
  assert.equal(expandStreetAbbreviations('St Patrick would be proud'), 'St Patrick would be proud');
});

test('leaves normal speech untouched', () => {
  const s = 'Ok John, seat belt on. This trip takes about 25 minutes.';
  assert.equal(expandStreetAbbreviations(s), s);
  assert.equal(expandStreetAbbreviations('Dr'), 'Dr'); // no preceding word
});
