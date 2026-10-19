import { motion } from 'framer-motion';

export function Scene3() {
  return (
    <motion.div
      className="w-full h-full flex flex-col items-center justify-center relative"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 1 }}
    >
      <motion.div 
        className="flex flex-col items-center justify-center z-20"
        animate={{ scale: [1, 1.05] }}
        transition={{ duration: 6, ease: "easeOut" }}
      >
        <motion.div
          className="flex items-center gap-[2vw]"
          initial={{ x: -100, opacity: 0 }}
          animate={{ x: 0, opacity: 1 }}
          transition={{ type: "spring", stiffness: 300, damping: 25, delay: 0.5 }}
        >
          <span className="text-[12vw] leading-none">🤬</span>
          <h1 className="font-display text-[12vw] leading-none text-error tracking-tighter uppercase">
            ROAD RAGE
          </h1>
        </motion.div>
        
        <motion.div
          className="bg-white px-[2vw] py-[1vh] mt-[2vh] overflow-hidden"
          initial={{ scaleX: 0 }}
          animate={{ scaleX: 1 }}
          transition={{ duration: 0.4, ease: "easeOut", delay: 1 }}
          style={{ originX: 0 }}
        >
          <motion.h2 
            className="font-mono font-bold text-[4vw] text-black uppercase tracking-widest leading-none"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, delay: 1.2 }}
          >
            Navigator
          </motion.h2>
        </motion.div>
      </motion.div>
    </motion.div>
  );
}
