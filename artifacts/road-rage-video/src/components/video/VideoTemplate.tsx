import { useEffect } from 'react';
import { useVideoPlayer } from '@/lib/video';
import { AnimatePresence, motion } from 'framer-motion';

import { Scene0 } from './video_scenes/Scene0';
import { Scene1 } from './video_scenes/Scene1';
import { Scene2 } from './video_scenes/Scene2';
import { Scene3 } from './video_scenes/Scene3';

export const SCENE_DURATIONS: Record<string, number> = {
  scene0: 3000,
  scene1: 5000,
  scene2: 6000,
  scene3: 6000,
};

const SCENE_COMPONENTS: Record<string, React.ComponentType> = {
  scene0: Scene0,
  scene1: Scene1,
  scene2: Scene2,
  scene3: Scene3,
};

export default function VideoTemplate({
  durations = SCENE_DURATIONS,
  loop = true,
  onSceneChange,
}: {
  durations?: Record<string, number>;
  loop?: boolean;
  onSceneChange?: (sceneKey: string) => void;
} = {}) {
  const { currentScene, currentSceneKey } = useVideoPlayer({ durations, loop });

  useEffect(() => {
    onSceneChange?.(currentSceneKey);
  }, [currentSceneKey, onSceneChange]);

  const baseSceneKey = currentSceneKey.replace(/_r[12]$/, '') as keyof typeof SCENE_DURATIONS;
  const sceneIndex = Object.keys(SCENE_DURATIONS).indexOf(baseSceneKey);
  const SceneComponent = SCENE_COMPONENTS[baseSceneKey];

  // Background color per scene
  const bgColors = ['var(--color-bg-dark)', '#3f0000', 'var(--color-bg-dark)', 'var(--color-bg-dark)'];

  // Karen variants per scene index
  const karenVariants = [
    { scale: 15, x: '-20vw', y: '30vh', opacity: 0, filter: 'brightness(0.3) sepia(1) hue-rotate(300deg) saturate(5)' },
    { scale: 1.2, x: 0, y: '5vh', opacity: 1, filter: 'brightness(1) sepia(0) hue-rotate(0deg) saturate(1.2)' },
    { scale: 1.8, x: '-5vw', y: '10vh', opacity: 1, filter: 'brightness(1.1) sepia(0.2) hue-rotate(320deg) saturate(1.5)' },
    { scale: 0.4, x: '35vw', y: '30vh', opacity: 1, filter: 'brightness(0.8) sepia(0) hue-rotate(0deg) saturate(1)' },
  ];

  const safeIndex = Math.min(sceneIndex, karenVariants.length - 1);

  return (
    <motion.div
      className="w-full h-screen overflow-hidden relative flex items-center justify-center"
      animate={{ backgroundColor: bgColors[safeIndex] ?? 'var(--color-bg-dark)' }}
      transition={{ duration: 0.5 }}
    >
      {/* Background Noise Texture */}
      <div
        className="absolute inset-0 pointer-events-none opacity-20"
        style={{
          backgroundImage: `url('data:image/svg+xml,%3Csvg viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg"%3E%3Cfilter id="noiseFilter"%3E%3CfeTurbulence type="fractalNoise" baseFrequency="0.65" numOctaves="3" stitchTiles="stitch"/%3E%3C/filter%3E%3Crect width="100%25" height="100%25" filter="url(%23noiseFilter)"/%3E%3C/svg%3E')`,
        }}
      />

      {/* Red glow for scenes 1 & 2 */}
      <motion.div
        className="absolute inset-0 flex items-center justify-center mix-blend-screen pointer-events-none"
        animate={{
          opacity: (safeIndex === 1 || safeIndex === 2) ? 0.6 : 0,
          scale: safeIndex === 1 ? 1 : 1.2,
        }}
        transition={{ duration: 0.3 }}
      >
        <div className="w-[80vw] h-[80vw] rounded-full bg-error blur-[100px]" />
      </motion.div>

      {/* Persistent Karen wrapper with shake */}
      <motion.div
        className="absolute w-full h-full flex items-center justify-center pointer-events-none z-10"
        animate={
          safeIndex === 1 || safeIndex === 2 || safeIndex === 3
            ? { x: ['0vw', '4vw', '0vw', '-4vw', '0vw'] }
            : { x: '0vw' }
        }
        transition={
          safeIndex === 1 || safeIndex === 2 || safeIndex === 3
            ? { repeat: Infinity, duration: 1.6, ease: 'easeInOut' }
            : { duration: 0.4 }
        }
      >
        <motion.img
          src={`${import.meta.env.BASE_URL}images/karen.png`}
          alt="Karen"
          className="max-w-none w-[60vw] object-contain origin-center"
          initial={false}
          animate={
            sceneIndex === 0
              ? { ...karenVariants[0], opacity: [0, 0, 1, 1] }
              : karenVariants[safeIndex]
          }
          transition={{
            duration: sceneIndex === 0 ? 3 : 0.6,
            ease: sceneIndex === 1 ? [0.17, 0.67, 0.16, 0.99] : 'easeInOut',
            opacity: { times: [0, 0.16, 0.33, 1] },
          }}
        />
      </motion.div>

      {/* Foreground scenes */}
      <div className="relative z-20 w-full h-full">
        <AnimatePresence mode="popLayout">
          {SceneComponent && <SceneComponent key={currentSceneKey} />}
        </AnimatePresence>
      </div>
    </motion.div>
  );
}
