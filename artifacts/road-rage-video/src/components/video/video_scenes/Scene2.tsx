import { motion } from 'framer-motion';

export function Scene2() {
  const words = ["I", "AM", "F***ING", "WARNING", "YOU"];

  return (
    <motion.div
      className="w-full h-full flex flex-col items-center justify-center relative z-30"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ scale: 0.8, opacity: 0, y: 100 }}
      transition={{ duration: 0.3 }}
    >
      {/* Intense red flash frames */}
      <motion.div
        className="absolute inset-0 bg-error pointer-events-none mix-blend-overlay"
        animate={{ opacity: [0, 0.8, 0, 0.5, 0, 1, 0] }}
        transition={{ duration: 0.5, delay: 1, repeat: 3, repeatDelay: 1 }}
      />

      <motion.div 
        className="flex flex-col items-center justify-center space-y-[2vh]"
        animate={{ scale: [1, 1.1], z: [0, 50] }}
        transition={{ duration: 6, ease: "linear" }}
      >
        {words.map((word, i) => (
          <motion.h1
            key={i}
            className={`font-display uppercase tracking-tight ${word === 'F***ING' ? 'text-error text-[14vw]' : 'text-white text-[9vw]'} leading-none`}
            initial={{ scale: 2, opacity: 0, rotateX: 90 }}
            animate={{ scale: 1, opacity: 1, rotateX: 0 }}
            transition={{
              type: "spring",
              stiffness: 500,
              damping: 15,
              delay: 0.2 + (i * 0.4)
            }}
            style={word === 'F***ING' ? {
              textShadow: '0 0 40px var(--color-error)'
            } : {}}
          >
            {word}
          </motion.h1>
        ))}
      </motion.div>
    </motion.div>
  );
}
