import { motion, AnimatePresence } from 'framer-motion';
import { useEffect, useState } from 'react';
import { Captions } from './Captions';

export function Scene2() {
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    const t = setTimeout(() => setPhase(1), 1500);
    return () => clearTimeout(t);
  }, []);

  return (
    <motion.div className="absolute inset-0 w-full h-full pointer-events-none">
      {/* Avatar Popping Out - distinct from phone avatar */}
      <motion.div 
        className="absolute top-[20vh] right-[15vw] z-20 pointer-events-none"
        initial={{ x: '15vw', scale: 0.5, opacity: 0, rotate: 20 }}
        animate={{ x: 0, scale: 1.5, opacity: 1, rotate: -5 }}
        exit={{ scale: 0.8, opacity: 0 }}
        transition={{ duration: 0.8, type: 'spring', bounce: 0.5 }}
      >
        <div className="w-[12vw] h-[12vw] bg-white rounded-full shadow-[0_0_80px_rgba(255,90,0,0.6)] border-[0.6vw] border-primary flex items-center justify-center overflow-hidden">
          <img src={`${import.meta.env.BASE_URL}images/kid-avatar.png`} alt="Kid Avatar" className="w-[120%] h-[120%] object-cover object-top" />
        </div>
      </motion.div>

      {/* Speech Bubble from Avatar */}
      <motion.div
        className="absolute top-[18vh] right-[30vw] z-20 bg-white text-black px-[2vw] py-[1vw] rounded-[2vw] rounded-tr-none shadow-2xl font-bold text-[1.5vw] font-display pointer-events-none"
        initial={{ scale: 0, opacity: 0, originX: 1, originY: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ opacity: 0, scale: 0.8 }}
        transition={{ delay: 1, type: 'spring', bounce: 0.4 }}
      >
        Hey, I'm just reading the map! 🗺️
      </motion.div>

      {/* Captions */}
      <AnimatePresence mode="wait">
        {phase === 0 ? (
          <Captions key="cap1" text="HAHAHA YES!" speaker="kids" />
        ) : (
          <Captions key="cap2" text="ICE CREAM!" speaker="kids" />
        )}
      </AnimatePresence>
    </motion.div>
  );
}