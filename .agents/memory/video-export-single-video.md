---
name: Video export single-video rule
description: What the export renderer does to <video> elements and the only safe pattern
---

The video-export renderer breaks on every clever multi-clip pattern tried:
1. Conditionally mounted <video>s → removeChild crash.
2. Multiple stacked <video>s with CSS opacity → wrong video composited.
3. ONE element whose `src` is swapped mid-run → **swap silently ignored**: the exporter snapshots each video's source when recording starts and keeps the first clip for the whole render (preview looks right, export doesn't — cost a wasted user render).

**Rule:** if a video needs multiple live-action clips, pre-bake them into ONE mp4 with ffmpeg (loop/trim/tpad + concat, matching res/fps) and play that single file in a single never-unmounted <video>. Sync scene changes by seeking `currentTime` only when far off target (same tolerance pattern as the audio track).

**How to apply:** karen-quip-video uses `public/videos/combined-drive.mp4` (behind-driver looped 19.3s + dave-laughing + 1.2s clone-pad) built with ffmpeg concat; VideoTemplate.tsx has the seek-sync effect.
