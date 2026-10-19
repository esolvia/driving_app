import { motion } from 'framer-motion';

interface PhoneNavUIProps {
  instruction: string;
  distance: string;
  avatarActive?: boolean;
}

export function PhoneNavUI({ instruction, distance, avatarActive = false }: PhoneNavUIProps) {
  return (
    <div className="relative w-[18vw] h-[36vw] bg-black rounded-[2.5vw] border-[0.4vw] border-gray-800 overflow-hidden shadow-2xl flex flex-col">
      {/* Map Background */}
      <div className="absolute inset-0">
        <img 
          src={`${import.meta.env.BASE_URL}images/map-bg.png`} 
          alt="Map" 
          className="w-full h-full object-cover opacity-80"
        />
        {/* Route Line overlay */}
        <svg className="absolute inset-0 w-full h-full" viewBox="0 0 100 200" preserveAspectRatio="none">
          <path d="M 50 200 L 50 120 C 50 100, 30 90, 30 70 L 30 0" fill="none" stroke="var(--color-primary)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="30" cy="30" r="4" fill="white" stroke="var(--color-primary)" strokeWidth="2" />
        </svg>
      </div>

      {/* Top Nav Bar */}
      <div className="relative z-10 bg-bg-dark/90 backdrop-blur-md p-[1vw] rounded-b-[1vw] shadow-lg">
        <div className="flex items-center gap-[0.5vw]">
          <div className="w-[2vw] h-[2vw] bg-primary rounded-full flex items-center justify-center">
            <svg className="w-[1.2vw] h-[1.2vw] text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" d="M10 19l-7-7m0 0l7-7m-7 7h18" />
            </svg>
          </div>
          <div>
            <div className="text-[1.2vw] font-display font-bold leading-none">{distance}</div>
            <div className="text-[0.8vw] font-body text-text-secondary leading-tight">{instruction}</div>
          </div>
        </div>
      </div>

      {/* Avatar Bubble */}
      <motion.div 
        className="absolute bottom-[4vw] right-[1vw] z-20"
        animate={avatarActive ? { scale: [1, 1.1, 1], rotate: [0, 5, -5, 0] } : { scale: 1 }}
        transition={{ duration: 0.5, repeat: avatarActive ? Infinity : 0, repeatType: "reverse" }}
      >
        <div className="w-[5vw] h-[5vw] bg-white rounded-full shadow-glow border-4 border-primary flex items-center justify-center overflow-hidden">
          <img src={`${import.meta.env.BASE_URL}images/kid-avatar.png`} alt="Kid Avatar" className="w-[120%] h-[120%] object-cover object-top" />
        </div>
      </motion.div>

      {/* Bottom Nav Bar */}
      <div className="absolute bottom-0 w-full h-[3vw] bg-bg-dark/95 flex items-center justify-between px-[1.5vw]">
        <div className="text-[0.9vw] font-bold">14 min</div>
        <div className="text-[0.7vw] text-text-muted">4.2 mi</div>
        <div className="text-[0.7vw] text-text-muted">12:45 PM</div>
      </div>
    </div>
  );
}