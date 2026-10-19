import { motion, AnimatePresence } from 'framer-motion';
import { useEffect, useState } from 'react';
import { Captions } from './Captions';

export function Scene3() {
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    const t = setTimeout(() => setPhase(1), 2000);
    return () => clearTimeout(t);
  }, []);

  return (
    <motion.div className="absolute inset-0 w-full h-full pointer-events-none">
      {/* Captions */}
      <AnimatePresence mode="wait">
        {phase === 0 ? (
          <Captions key="cap1" text="Hey! Whose side are you on?!" speaker="dad" />
        ) : (
          <Captions key="cap2" text="I'm on the side of justice, Gary." speaker="app" />
        )}
      </AnimatePresence>
    </motion.div>
  );
}