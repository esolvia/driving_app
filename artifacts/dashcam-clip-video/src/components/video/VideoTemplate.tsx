import { useEffect, useRef } from 'react';

import { useVideoPlayer } from '@/lib/video';
import { AnimatePresence, motion } from 'framer-motion';

import { Scene1 } from './video_scenes/Scene1';
import { Scene2 } from './video_scenes/Scene2';
import { Scene3 } from './video_scenes/Scene3';
import { Scene4 } from './video_scenes/Scene4';
import { Scene5 } from './video_scenes/Scene5';
import { Scene6 } from './video_scenes/Scene6';
import { PhoneNavUI } from './video_scenes/PhoneNavUI';
import { VideoBackground } from './video_scenes/VideoBackground';

export const SCENE_DURATIONS = {
  scene1: 5000,
  scene2: 4000,
  scene3: 4500,
  scene4: 4000,
  scene5: 4500,
  scene6: 4000,
};

const SCENE_COMPONENTS: Record<string, React.ComponentType> = {
  scene1: Scene1,
  scene2: Scene2,
  scene3: Scene3,
  scene4: Scene4,
  scene5: Scene5,
  scene6: Scene6,
};

const SCENE_START_SEC: Record<string, number> = (() => {
  const out: Record<string, number> = {};
  let cumulativeMs = 0;
  for (const [key, ms] of Object.entries(SCENE_DURATIONS)) {
    out[key] = cumulativeMs / 1000;
    cumulativeMs += ms;
  }
  return out;
})();

const AUDIO_SEEK_EPSILON_SEC = 0.18;

export default function VideoTemplate({
  durations = SCENE_DURATIONS,
  loop = true,
  muted = false,
  onSceneChange,
}: {
  durations?: Record<string, number>;
  loop?: boolean;
  muted?: boolean;
  onSceneChange?: (sceneKey: string) => void;
} = {}) {
  const { currentSceneKey } = useVideoPlayer({ durations, loop });

  useEffect(() => {
    onSceneChange?.(currentSceneKey);
  }, [currentSceneKey, onSceneChange]);

  const baseSceneKey = currentSceneKey.replace(/_r[12]$/, '') as keyof typeof SCENE_DURATIONS;
  const sceneIndex = Object.keys(SCENE_DURATIONS).indexOf(baseSceneKey);
  const SceneComponent = SCENE_COMPONENTS[baseSceneKey];

  const audioRef = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = 0.45;
    const targetTime = SCENE_START_SEC[baseSceneKey] ?? 0;
    if (Math.abs(audio.currentTime - targetTime) > AUDIO_SEEK_EPSILON_SEC) {
      audio.currentTime = targetTime;
    }
    audio.play().catch(() => {});
  }, [currentSceneKey, baseSceneKey, muted]);

  // Determine which background video to show
  const getBackgroundVideo = () => {
    if (sceneIndex === 0 || sceneIndex === 2 || sceneIndex === 4) return 'driver-dashcam.mp4';
    if (sceneIndex === 1 || sceneIndex === 3) return 'kids-laughing.mp4';
    return null; // Scene 6 has no background video
  };

  const bgVideo = getBackgroundVideo();

  return (
    <div
      className="w-full h-screen overflow-hidden relative bg-bg-dark text-text-primary flex items-center justify-center font-body"
    >
      {/* Persistent Background Video Layer */}
      <AnimatePresence mode="sync">
        {bgVideo && (
          <VideoBackground key={bgVideo} src={`${import.meta.env.BASE_URL}videos/${bgVideo}`} />
        )}
      </AnimatePresence>

      {/* Persistent Phone UI Layer */}
      <motion.div
        className="absolute z-20 origin-center pointer-events-none"
        animate={{
          x: sceneIndex === 0 ? '30vw' : 
             sceneIndex === 1 ? '35vw' : 
             sceneIndex === 2 ? '25vw' : 
             sceneIndex === 3 ? '40vw' : 
             sceneIndex === 4 ? 0 : '100vw',
          y: sceneIndex === 4 ? 0 : '10vh',
          rotateY: sceneIndex === 0 ? -15 : 
                   sceneIndex === 1 ? -25 : 
                   sceneIndex === 2 ? -10 : 
                   sceneIndex === 3 ? -30 : 0,
          rotateZ: sceneIndex === 0 ? -5 : 
                   sceneIndex === 1 ? -8 : 
                   sceneIndex === 2 ? -2 : 
                   sceneIndex === 3 ? -10 : 0,
          scale: sceneIndex === 0 ? 1 : 
                 sceneIndex === 1 ? 0.7 : 
                 sceneIndex === 2 ? 1.2 : 
                 sceneIndex === 3 ? 0.5 : 
                 sceneIndex === 4 ? 1.8 : 0,
          opacity: sceneIndex === 5 ? 0 : 1,
        }}
        transition={{ duration: 1.2, ease: [0.16, 1, 0.3, 1] }}
        style={{ perspective: 1000 }}
      >
        <PhoneNavUI 
          distance={sceneIndex === 4 ? "Rerouting..." : sceneIndex === 2 ? "0 ft" : "500 ft"} 
          instruction={sceneIndex === 4 ? "Ice Cream Shop in 1 mi" : sceneIndex === 2 ? "Missed Turn" : "Turn left on Elm St"} 
          avatarActive={sceneIndex === 1 || sceneIndex === 4} 
        />
      </motion.div>

      {/* Scene-Specific Content Layer */}
      <AnimatePresence mode="popLayout">
        {SceneComponent && <SceneComponent key={currentSceneKey} />}
      </AnimatePresence>

      <audio
        ref={audioRef}
        src={`${import.meta.env.BASE_URL}audio/bg_music.mp3`}
        preload="auto"
        autoPlay
        muted={muted}
      />
    </div>
  );
}
