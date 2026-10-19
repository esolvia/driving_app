import { motion } from 'framer-motion';

interface CaptionsProps {
  text: string;
  speaker?: 'app' | 'dad' | 'kids';
}

export function Captions({ text, speaker = 'app' }: CaptionsProps) {
  const getSpeakerColor = () => {
    switch (speaker) {
      case 'app': return 'text-primary';
      case 'dad': return 'text-secondary';
      case 'kids': return 'text-accent';
      default: return 'text-white';
    }
  };

  const getSpeakerName = () => {
    switch (speaker) {
      case 'app': return 'NAVIGATOR';
      case 'dad': return 'DAD';
      case 'kids': return 'KIDS';
      default: return '';
    }
  };

  return (
    <motion.div 
      className="absolute bottom-[10vh] left-0 right-0 z-30 flex flex-col items-center justify-center pointer-events-none px-[10vw]"
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -20 }}
      transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
    >
      <div className={`text-[1.5vw] font-bold tracking-widest mb-[1vw] ${getSpeakerColor()}`}>
        {getSpeakerName()}
      </div>
      <div className="text-[3.5vw] font-display font-black leading-tight text-center text-white text-stroke drop-shadow-2xl">
        {text}
      </div>
    </motion.div>
  );
}