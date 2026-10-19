import { motion } from 'framer-motion';

export function Scene6() {
  return (
    <motion.div 
      className="absolute inset-0 w-full h-full bg-bg-dark flex flex-col items-center justify-center z-50 pointer-events-none"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.8 }}
    >
      {/* Dynamic Background */}
      <motion.div 
        className="absolute inset-0 z-0 opacity-30"
        animate={{ 
          backgroundPosition: ['0% 0%', '100% 100%'],
          scale: [1, 1.1] 
        }}
        transition={{ duration: 10, ease: "linear", repeat: Infinity }}
        style={{
          backgroundImage: 'radial-gradient(circle at center, var(--color-primary) 0%, transparent 50%)',
          backgroundSize: '100vw 100vh'
        }}
      />

      <div className="z-10 flex flex-col items-center">
        {/* App Icon */}
        <motion.div 
          className="w-[12vw] h-[12vw] bg-white rounded-[2.5vw] shadow-[0_0_80px_rgba(0,229,255,0.4)] flex items-center justify-center mb-[2vw]"
          initial={{ scale: 0.5, y: 50, opacity: 0, rotate: -10 }}
          animate={{ scale: 1, y: 0, opacity: 1, rotate: 0 }}
          transition={{ duration: 0.8, type: 'spring', bounce: 0.5 }}
        >
          <img src={`${import.meta.env.BASE_URL}images/kid-avatar.png`} alt="Icon" className="w-full h-full object-cover rounded-[2.5vw] border-4 border-white" />
        </motion.div>

        {/* Brand Name */}
        <motion.h1 
          className="text-[6vw] font-display font-black text-white leading-none tracking-tight text-center"
          initial={{ y: 20, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ delay: 0.3, duration: 0.8 }}
        >
          Shotgun<br />
          <span className="text-secondary text-[5vw]">Navigator</span>
        </motion.h1>

        {/* Tagline */}
        <motion.p 
          className="text-[2vw] text-text-secondary font-body mt-[1vw]"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.6, duration: 0.8 }}
        >
          Your fun family co-pilot.
        </motion.p>

        {/* CTA */}
        <motion.div 
          className="mt-[3vw] bg-primary text-white font-bold px-[3vw] py-[1vw] rounded-full text-[1.5vw]"
          initial={{ scale: 0.8, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ delay: 0.9, type: 'spring', bounce: 0.5 }}
        >
          Download Now
        </motion.div>
      </div>
    </motion.div>
  );
}