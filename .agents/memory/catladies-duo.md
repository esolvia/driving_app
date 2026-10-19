---
name: Cat Ladies identity
description: Durable naming and speech rules for the two-person Cat Ladies companion
---
The Cat Ladies are one companion with two distinct speakers, Jae and Adrienne. Speech and displayed transcripts must preserve speaker attribution, and each speaker must retain a distinct voice. Untagged speech defaults to Jae.

**Why:** Collapsing or swapping speakers breaks the duo identity and makes dialogue attribution unreliable.

**How to apply:** Keep model output speaker-attributed through generation, display, and synthesis. Treat language changes as a known edge case because some locales may only have one suitable native voice.

The companion has the exact fixed display and wake name `Cat Ladies`; generic single-person naming flows must not replace it.

**Why:** Alternate names break the established duo identity and wake-word contract.

**How to apply:** Any flow that suggests, assigns, edits, migrates, or sanitizes companion names must exempt this duo from generic single-person naming.
