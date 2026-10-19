---
name: LiveAvatar LITE integration
description: Server-owned LiveAvatar LITE sessions — audio format, session lifecycle, green screen, and rendering gotchas
---

- Server owns the avatar WS + TTS stream (Expo Go can't do WebRTC); TTS is OpenAI gpt-audio pcm16@24kHz; send `agent.speak_end`; DELETE sessions or credits burn.
- **Avatar video streams over a GREEN SCREEN.** The viewer page chroma-keys it out on a canvas (green-dominant → transparent over black). Public avatar previews look transparent/black, but the live LiveKit stream is green.
- **LiveKit `adaptiveStream: true` pauses video for hidden `<video>` elements.** The viewer samples a `display:none` video into the keyed canvas, so adaptiveStream must stay OFF or the stream never starts (readyState 0, no errors).
- Headless/test Chromium has no H.264 decoder — LiveKit avatar video can't be verified end-to-end in the testing subagent. Verify the keying pipeline with a synthetic canvas.captureStream instead; real browsers/phones decode fine.
- Each catalog avatar has an official animated-webp idle loop (`preview_url`, preview_talk_*.webp) — perfect instant placeholder while the live session connects; crossfade to the keyed canvas on first drawn frame.
- Public avatar catalog: `GET /v1/avatars/public` (X-API-KEY) — `GET /v1/avatars` only lists the account's own (usually empty). "… in Black Suit (Portrait)" characters suit dark UIs.
- Session tokens are persisted to a JSON file so a server restart can sweep/DELETE orphaned remote sessions on startup (they bill until deleted or expired).
- Viewer HTML interpolates query values into an inline script: always escape `<` (JSON.stringify alone doesn't stop `</script>` breakout).
