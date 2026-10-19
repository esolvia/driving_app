import { motion, AnimatePresence } from 'framer-motion';
import { useEffect, useState } from 'react';
import { Captions } from './Captions';

export function Scene1() {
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
          <Captions key="cap1" text="In 500 feet, turn left..." speaker="app" />
        ) : (
          <Captions key="cap2" text="...and remind dad about the ice cream." speaker="app" />
        )}
      </AnimatePresence>
    </motion.div>
  );
}