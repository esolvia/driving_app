import { motion, AnimatePresence } from 'framer-motion';
import { useEffect, useState } from 'react';
import { Captions } from './Captions';

export function Scene4() {
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    const t = setTimeout(() => setPhase(1), 1500);
    return () => clearTimeout(t);
  }, []);

  return (
    <motion.div className="absolute inset-0 w-full h-full pointer-events-none">
      {/* Dynamic Graphic Elements */}
      <motion.div 
        className="absolute inset-0 flex items-center justify-center z-20 pointer-events-none"
        initial={{ scale: 0.8, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ delay: 0.5, duration: 0.8, ease: "easeOut" }}
      >
        <div className="text-[12vw] font-display font-black text-transparent bg-clip-text bg-gradient-to-br from-accent to-primary opacity-20 transform -rotate-12">
          JUSTICE
        </div>
      </motion.div>

      {/* Captions */}
      <AnimatePresence mode="wait">
        {phase === 0 ? (
          <Captions key="cap1" text="DAD YOU MISSED IT! 😂" speaker="kids" />
        ) : (
          <Captions key="cap2" text="WE'RE GETTING ICE CREAM!" speaker="kids" />
        )}
      </AnimatePresence>
    </motion.div>
  );
}