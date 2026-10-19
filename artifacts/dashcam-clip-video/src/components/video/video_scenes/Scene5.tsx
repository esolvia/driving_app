import { motion, AnimatePresence } from 'framer-motion';
import { useEffect, useState } from 'react';
import { Captions } from './Captions';

export function Scene5() {
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    const t = setTimeout(() => setPhase(1), 2500);
    return () => clearTimeout(t);
  }, []);

  return (
    <motion.div className="absolute inset-0 w-full h-full pointer-events-none">
      {/* Captions */}
      <AnimatePresence mode="wait">
        {phase === 0 ? (
          <Captions key="cap1" text="Also, you missed your turn." speaker="app" />
        ) : (
          <Captions key="cap2" text="Rerouting... Don't worry, the ice cream shop is on the new route." speaker="app" />
        )}
      </AnimatePresence>

      <motion.div 
        className="absolute inset-0 z-10 bg-black/60 pointer-events-none"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 1.5 }}
      />
    </motion.div>
  );
}