---
name: Murf Falcon 2 TTS
description: Single-provider TTS contract after removing ElevenLabs and OpenAI TTS fallback
---

Murf Falcon 2 is the ONLY TTS provider (`tts.ts` provider interface + `voices.ts` casting in the api-server openai routes; secret `MURF_API_KEY`).

**Rules:**
- Audio contract is fixed: raw PCM16 mono 24 kHz. The mobile client wraps it in a WAV header with NO format sniffing — Murf's near-silence PCM onset (0xFF 0xFF) looks like an MP3 sync frame to byte-sniffers, which caused static. Never reintroduce format guessing.
- Murf's stream endpoint labels the response `audio/wav` but sends raw PCM; the provider defensively strips a RIFF header if one ever appears.
- Casting: each character has a voice quartet {whiteMale, whiteFemale, blackMale, blackFemale}; cultural voice `african_american` → Black pair, otherwise white pair; nonbinary → female voice. Personality differentiation lives in prompts, not per-character audio vendors.
- No fallback provider: on Murf failure routes emit `tts_unavailable`; mobile falls back to device TTS (expo-speech).
- Falcon 2 en-US voices are English-only; non-English speak languages log a clear unsupported-language error and synthesize without a locale hint.

**Why:** two providers + format guessing produced static; one provider + one known format is the invariant.

**Accent coverage (verified live vs Falcon 2 streaming, Aug 2026):** en-UK and en-SCOTT voices work; en-AU, en-IN, and Spanish multi-native (multiNativeLocale) are REJECTED by falcon-2 ("Invalid voice_id ... not supported"). British cultural voice → en-UK-theo/en-UK-ruby via ACCENT_VOICE_PAIRS_BY_CULTURE; accented en voices must send their own locale (en-UK), never en-US. Latino/southern/new_york/southern_baptist remain prompt-only accents. Cat Ladies duo voices are an intentional exception — never recast by accent pairs.
