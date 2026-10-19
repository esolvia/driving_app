---
name: Reply-length prompt finalizer
description: How the driver's reply-length preference must be applied to companion system prompts
---
The driver's reply-length preference ('short'/'long'; 'medium'/unset adds nothing so historical prompts stay byte-identical) is applied by `applyReplyLengthPreference` in api-server persona.ts, which strips any existing block and appends it LAST.

**Why:** prompt paths that append their own length wording after the base prompt (bad-day addendum "keep it short", Karen KISS-ASS base that skips the builder, rant's 150–200-word target) silently override the user's preference otherwise — a code review rejected exactly this.

**How to apply:** any new prompt path that appends addenda after `buildCompanionSystemPrompt`, or builds a prompt without it, must re-finalize with `applyReplyLengthPreference` (or `applyReplyLengthToRant` for rant-style long-form paths, where only 'short' compresses). Also: user-facing privacy copy must only make operationally-true claims (storage location, erasability, API-not-trained) — never blanket "not used by the company" claims.
