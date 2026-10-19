---
name: Content calibration (profanity/sexual settings must land)
description: Why heavy-profanity/explicit-sex settings produced a clean companion, and the prompt rules that fix it
---

The rule: content-level prompt blocks must be **demanding, not permissive**, and reinforced at the **end** of the system prompt. "Swearing is allowed / on the table" gets ignored — models drift clean. Blocks must say the user opted in, expects it unprompted, and that sanitized output is a failure.

**Why:** user set comedian + heavy profanity + explicit sexual content (verified in prod DB — settings arrived fine) and got a clean companion; the permissive mid-prompt blocks were the whole cause.

**How to apply:**
- `buildCompanionSystemPrompt` appends a CONTENT CALIBRATION — FINAL REMINDER when profanity levelNum ≥ 1.5 (medium falls back to the heavy block, keep medium/heavy prompts identical) or sexual level medium/explicit.
- FAMILY_SAFE_CHARACTER_TYPES = kid-safe + catladies is the clamp set for prompt building — Cat Ladies contractually promises clean output regardless of settings; never let the reminder fire for them.
- Karen bad-day quips bypass the builder entirely and stay clean in bad-day mode — accepted intentional supportive-mode policy.
- Any new content-level knob: write the block as an expectation with "unprompted" language and add it to the final reminder.
