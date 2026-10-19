import { motion } from 'framer-motion';

export function Scene1() {
  const words = "DO NOT SIGN UP".split(" ");

  return (
    <motion.div
      className="w-full h-full flex flex-col items-center justify-center relative z-30"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ scale: 1.5, opacity: 0, filter: 'blur(20px)' }}
      transition={{ duration: 0.4 }}
    >
      <motion.div 
        className="flex flex-wrap justify-center gap-x-[4vw] gap-y-[2vh] px-[10vw]"
        animate={{ scale: [1, 1.05], y: [0, -20] }}
        transition={{ duration: 5, ease: "linear" }}
      >
        {words.map((word, i) => (
          <motion.h1
            key={i}
            className="font-display text-[12vw] leading-none text-white uppercase tracking-tighter glitch-effect"
            initial={{ scale: 3, opacity: 0, y: 100 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            transition={{
              type: "spring",
              stiffness: 400,
              damping: 20,
              delay: 0.5 + (i * 0.15)
            }}
            style={{
              textShadow: '4px 4px 0px var(--color-error), -4px -4px 0px #00ffff'
            }}
          >
            {word}
          </motion.h1>
        ))}
      </motion.div>
    </motion.div>
  );
}
