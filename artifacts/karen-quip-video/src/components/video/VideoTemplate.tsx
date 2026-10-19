import { useVideoPlayer } from '@/lib/video';
import { motion } from 'framer-motion';
import { useEffect, useRef, useState } from 'react';

export const SCENE_DURATIONS = {
  quip1: 8900,
  quip2: 10400,
  laugh: 9000,
  endcard: 4000,
};

// Subtitles are driven by the audio clock itself (one continuous timeline),
// so lines can never be split or skipped at scene boundaries.
const SUBTITLES: { start: number; end: number; text: string }[] = [
  { start: 0.3, end: 3.5, text: "What the hell, Dave? We talk about this every day!" },
  { start: 3.5, end: 6.5, text: "You go to McDonald's FIVE times a week." },
  { start: 6.5, end: 9.1, text: "You inhale 3,500 calories at a time…" },
  { start: 9.1, end: 13.5, text: "…followed by a chocolate shake straight down your pie hole in ten seconds flat." },
  { start: 13.5, end: 17.0, text: "Take a clue, Dave — you don't have slow metabolism…" },
  { start: 17.0, end: 19.0, text: "You simply have NO control." },
  { start: 19.0, end: 20.6, text: "Keep driving, Dave, you uneducated imbecile." },
  { start: 23.3, end: 24.8, text: "Okay, okay — you're totally right." },
  { start: 24.8, end: 26.5, text: "Take me to a salad bar." },
];

// The clock is derived from the scene timeline (scene start offset + elapsed
// time since the scene mounted), NOT from the audio element — the audio
// element does not play during export, so tying subtitles to it froze them.
function useSubtitles(baseSceneKey: string, currentSceneKey: string) {
  const [text, setText] = useState("");

  useEffect(() => {
    const sceneStart = SCENE_START_SEC[baseSceneKey] ?? 0;
    const mountedAt = performance.now();
    let raf = 0;
    const tickFn = () => {
      const t = sceneStart + (performance.now() - mountedAt) / 1000;
      const cue = SUBTITLES.find((c) => t >= c.start && t < c.end);
      setText(cue ? cue.text : "");
      raf = requestAnimationFrame(tickFn);
    };
    raf = requestAnimationFrame(tickFn);
    return () => cancelAnimationFrame(raf);
  }, [baseSceneKey, currentSceneKey]);

  return text;
}

const SCENE_START_SEC: Record<string, number> = (() => {
  const out: Record<string, number> = {};
  let cumulativeMs = 0;
  for (const [key, ms] of Object.entries(SCENE_DURATIONS)) {
    out[key] = cumulativeMs / 1000;
    cumulativeMs += ms;
  }
  return out;
})();

// Audio plays straight through as ONE continuous track. We only re-seek when
// playback is far off target (user jumped scenes or the video looped) — never
// during normal continuous playback, which would clip words.
const AUDIO_RESYNC_TOLERANCE_SEC = 1.2;

export default function VideoTemplate({ 
  durations = SCENE_DURATIONS,
  loop = true,
  muted = false,
  onSceneChange
}: { 
  durations?: Record<string, number>;
  loop?: boolean;
  muted?: boolean;
  onSceneChange?: (sceneKey: string) => void;
} = {}) {
  const { currentScene, currentSceneKey } = useVideoPlayer({
    durations,
    loop,
  });

  useEffect(() => {
    if (onSceneChange && currentSceneKey) {
      onSceneChange(currentSceneKey);
    }
  }, [currentSceneKey, onSceneChange]);

  const baseSceneKey = currentSceneKey.replace(/_r[12]$/, '');
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const bgVideoRef = useRef<HTMLVideoElement | null>(null);

  // ONE background <video> playing ONE pre-baked file for the whole run.
  // The export renderer snapshots each <video>'s source when recording
  // starts, so swapping src mid-run (the previous approach) silently keeps
  // the first clip for the entire video. Instead, both camera angles are
  // baked into public/videos/combined-drive.mp4 (behind-driver looped for
  // the two quip scenes = 19.3s, then dave-laughing for the laugh scene).
  // No src swap, no unmount, no stacked videos — nothing the exporter can
  // ignore. Only re-seek to the scene's timestamp when playback is far off
  // target (preview loop restarts / scene jumps); never during normal
  // continuous playback.
  useEffect(() => {
    const v = bgVideoRef.current;
    if (!v) return;
    const targetTime = SCENE_START_SEC[baseSceneKey] ?? 0;
    if (Math.abs(v.currentTime - targetTime) > AUDIO_RESYNC_TOLERANCE_SEC) {
      v.currentTime = targetTime;
    }
    v.play().catch(() => {});
  }, [baseSceneKey]);
  const subtitleText = useSubtitles(baseSceneKey, currentSceneKey);
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = 1.0;
    const targetTime = SCENE_START_SEC[baseSceneKey] ?? 0;
    if (Math.abs(audio.currentTime - targetTime) > AUDIO_RESYNC_TOLERANCE_SEC) {
      audio.currentTime = targetTime;
    }
    audio.play().catch(() => {});
  }, [currentSceneKey, baseSceneKey, muted]);

  return (
    <div className="w-full h-screen overflow-hidden relative bg-black font-sans">
      {/* Video Background — ONE video element for the whole run. The export
          renderer re-parents <video> nodes to composite frames, so it breaks
          on both conditional mounting (removeChild crash) and multiple
          stacked videos with CSS opacity (wrong video shown). A single,
          never-unmounted element whose src swaps at the laugh scene is the
          only export-safe pattern here. */}
      <div className="absolute inset-0 z-0">
        <video
          ref={bgVideoRef}
          src={`${import.meta.env.BASE_URL}videos/combined-drive.mp4`}
          className="absolute inset-0 w-full h-full object-cover"
          autoPlay
          muted
          playsInline
          preload="auto"
        />
      </div>

      {/* Candid Overlay Elements — always mounted, opacity-driven */}
      <div style={{ opacity: currentScene < 3 ? 1 : 0 }}>
        {/* Subtle Grain overlay for 'found footage' feel */}
        <div
          className="absolute inset-0 opacity-[0.04] pointer-events-none z-10 mix-blend-overlay"
          style={{
            backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='noiseFilter'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.8' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23noiseFilter)'/%3E%3C/svg%3E")`
          }}
        />

        {/* REC Indicator */}
        <div className="absolute top-8 left-8 z-20 flex items-center gap-2 font-mono text-xl text-white/90 drop-shadow-md tracking-wider">
          <div className="w-3 h-3 bg-red-600 rounded-full animate-pulse shadow-[0_0_8px_rgba(220,38,38,0.8)]" />
          REC
        </div>

        {/* Unpolished Subtitles — the <p> stays mounted; only its text changes */}
        <div
          className="absolute bottom-20 left-0 right-0 z-20 px-8 flex justify-center text-center"
          style={{ opacity: subtitleText ? 1 : 0 }}
        >
          <p
            className="text-white text-3xl md:text-4xl font-semibold tracking-wide max-w-4xl leading-tight"
            style={{
              textShadow: '-2px -2px 0 #000, 2px -2px 0 #000, -2px 2px 0 #000, 2px 2px 0 #000, 0 4px 6px rgba(0,0,0,0.8)'
            }}
          >
            {subtitleText || '\u00A0'}
          </p>
        </div>
      </div>

      {/* Final Endcard — always mounted, fades in via opacity */}
      <motion.div
        initial={false}
        animate={{ opacity: currentScene === 3 ? 1 : 0 }}
        style={{ pointerEvents: 'none' }}
        className="absolute inset-0 z-30 bg-zinc-950 flex flex-col items-center justify-center text-white"
      >
            <h1 className="text-5xl md:text-7xl font-black tracking-tighter mb-4">
              SHOTGUN<span className="text-zinc-500 font-bold ml-2 tracking-tight">NAVIGATOR</span>
            </h1>
            <p className="text-xl md:text-2xl text-zinc-400 mb-12 font-medium tracking-wide">
              Download for Free
            </p>

            <div className="flex gap-4">
              {/* Apple Store Badge */}
              <div className="flex items-center gap-3 bg-zinc-900 border border-zinc-800 rounded-2xl px-6 py-3">
                <svg viewBox="0 0 384 512" width="32" height="32" fill="currentColor">
                  <path d="M318.7 268.7c-.2-36.7 16.4-64.4 50-84.8-18.8-26.9-47.2-41.7-84.7-44.6-35.5-2.8-74.3 20.7-88.5 20.7-15 0-49.4-19.7-76.4-19.7C63.3 141.2 4 184.8 4 273.5q0 39.3 14.4 81.2c12.8 36.7 59 126.7 107.2 125.2 25.2-.6 43-17.9 75.8-17.9 31.8 0 48.3 17.9 76.4 17.9 48.6-.7 90.4-82.5 102.6-119.3-65.2-30.7-61.7-90-61.7-91.9zm-56.6-164.2c27.3-32.4 24.8-61.9 24-72.5-24.1 1.4-52 16.4-67.9 34.9-17.5 19.8-27.8 44.3-25.6 71.9 26.1 2 49.9-11.4 69.5-34.3z" />
                </svg>
                <div className="text-left">
                  <div className="text-[11px] uppercase text-zinc-400 leading-none mb-1 font-medium tracking-wider">Download on the</div>
                  <div className="text-xl font-semibold leading-none tracking-tight">App Store</div>
                </div>
              </div>

              {/* Google Play Badge */}
              <div className="flex items-center gap-3 bg-zinc-900 border border-zinc-800 rounded-2xl px-6 py-3">
                <svg viewBox="0 0 512 512" width="32" height="32" fill="currentColor">
                  <path d="M325.3 234.3L104.6 13l280.8 161.2-60.1 60.1zM47 0C34 6.8 25.3 19.2 25.3 35.3v441.3c0 16.1 8.7 28.5 21.7 35.3l256.6-256L47 0zm425.2 225.6l-58.9-34.1-65.7 64.5 65.7 64.5 60.1-34.1c18-14.3 18-46.5-1.2-60.8zM104.6 499l280.8-161.2-60.1-60.1L104.6 499z" />
                </svg>
                <div className="text-left">
                  <div className="text-[11px] uppercase text-zinc-400 leading-none mb-1 font-medium tracking-wider">Get it on</div>
                  <div className="text-xl font-semibold leading-none tracking-tight">Google Play</div>
                </div>
              </div>
            </div>
      </motion.div>

      <audio
        ref={audioRef}
        src={`${import.meta.env.BASE_URL}audio/composite_audio.mp3`}
        preload="auto"
        autoPlay
        muted={muted}
      />
    </div>
  );
}
