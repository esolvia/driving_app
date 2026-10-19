---
name: Production image has no ffmpeg
description: Deployed api-server cannot spawn ffmpeg; only the dev shell has it
---
The production deployment image does NOT include ffmpeg (dev shell has it via the replit runtime path). Any server code that spawns ffmpeg works in dev and fails in prod with `spawn ffmpeg ENOENT` (this silently broke the wake word for real devices).

**Why:** deployments only bundle declared nix/system deps, not the dev shell's runtime path.

**How to apply:** avoid ffmpeg on request paths — OpenAI transcription accepts wav/mp3/m4a(mp4)/webm/ogg directly, so pass containers through (see `ensureCompatibleFormat` in the openai audio lib). If ffmpeg is ever truly needed in prod, it must be added as an explicit system dependency first.
