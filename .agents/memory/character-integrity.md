---
name: Character integrity & cultural voice
description: How non-Karen companion personas avoid collapsing into Karen snark; cultural voice key gotcha
---

- EVENT_PROMPTS in api-server persona.ts are written in Karen's sarcastic voice ("roast", "explode"). Non-Karen characters rely on the CHARACTER INTEGRITY block in buildCompanionSystemPrompt to reinterpret events in-persona. If new event prompts are added, keep them factual or expect the block to translate the tone.
- **Why:** user requirement — each character must be an "actor in role" (zen guide never roasts, motivator hypes); cultural voices must carry genuinely different humor traditions, not accents on the same jokes.
- Gotcha: wizard saves cultural voice `new_york`, but the modifier map key was `new_yorker` → silent generic fallback. Keys in culturalVoiceModifier must match the mobile CulturalVoice union exactly.
- **How to apply:** when adding characters or cultural voices, add matching keys everywhere (WizardContext union, step1/7/8 labels, map intro/emoji, persona base + profanity hints + VALID_CHARACTER_TYPES, elevenlabs CHARACTER_VOICE_MAP, companion.ts CHARACTER_DESC, persona-archetypes tests, CompanionSlider).
