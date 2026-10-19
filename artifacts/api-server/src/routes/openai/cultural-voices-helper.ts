/**
 * Test helper: derives the CulturalVoice list from its single source of
 * truth — the runtime CULTURAL_VOICES const in @workspace/cultural-voices,
 * which the mobile CulturalVoice type union is itself derived from.
 *
 * This replaces the old regex-over-source-text parsing: importing the const
 * directly means a renamed or reformatted voice can't slip past quietly —
 * the import either resolves to the real list or fails loudly.
 *
 * Server-side maps (culturalVoiceModifier in persona.ts, NAMES in
 * companion.ts) are hand-maintained; the voice-sync test uses this helper
 * to fail loudly when the mobile list and server maps diverge.
 */
import { CULTURAL_VOICES } from '@workspace/cultural-voices';

/** The mobile cultural voice keys, straight from the shared runtime const. */
export function loadMobileCulturalVoices(): string[] {
  return [...CULTURAL_VOICES];
}
