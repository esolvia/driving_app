import { motion } from 'framer-motion';

export function Scene0() {
  return (
    <motion.div
      className="w-full h-full flex items-center justify-center relative"
      initial={{ opacity: 1 }}
      exit={{ opacity: 0 }}
    >
      {/* Heavy vignette to make it feel like a peephole/eye */}
      <motion.div 
        className="absolute inset-0 pointer-events-none"
        style={{
          background: 'radial-gradient(circle, transparent 20%, var(--color-bg-dark) 80%)'
        }}
        initial={{ opacity: 0 }}
        animate={{ opacity: [0, 1, 0.8] }}
        transition={{ duration: 2, times: [0, 0.5, 1] }}
      />
    </motion.div>
  );
}
