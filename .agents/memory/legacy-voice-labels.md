---
name: Legacy voice labels retired
description: RageVoice coral/shimmer/sage/alloy are wire-compat only; server uses one fixed default for unauthenticated calls; profile voices always win.
---

The old RageVoice picker labels (coral/shimmer/sage/alloy, formerly shown as insult names in the UI) are retired.

**Rule:** Never surface RageVoice ids or labels in UI. The server ignores the client `voice` label entirely — unauthenticated/pre-profile calls get one fixed default voice; signed-in users always get profile-resolved companion voices. The `voice` field survives only for wire/storage compatibility with old clients.

**Why:** The labels predated companion profiles and misled users into thinking they changed the voice when a profile existed.

**How to apply:** Don't build new features on the RageVoice type or the stored voice setting; character names shown in UI come from the avatar/companion, never from a voice label. Character hints are auth-gated recovery only — unauthenticated requests always get the fixed default; unknown characters resolve to the neutral (buddy) voices, never Karen's.
