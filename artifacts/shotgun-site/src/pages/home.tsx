import { StoreBadge } from "@/components/StoreBadge";
import FeatureShowcase from "@/components/FeatureShowcase";
import { 
  MapPin, MessageCircle, Music, ShieldCheck, Sparkles, Navigation2, Star, 
  Leaf, Heart, Flame, BookOpen, Users,
  Play, Volume2
} from "lucide-react";
import { motion } from "framer-motion";
import { useRef, useState, useEffect } from "react";

// Assets
import appIcon from "@/assets/app-icon.png";
import generatedRoad from "@assets/generated_images/road-backdrop.jpg";

// Characters - Images
import dragonImg from "@/assets/characters/dragon.jpg";
import sunnyLatinoImg from "@/assets/characters/kid_female_latino.jpg";
import maxWhiteImg from "@/assets/characters/bad_kid_male_white.jpg";

import karenFemaleImg from "@/assets/characters/karen_female_white.jpg";
import catLadiesImg from "@/assets/characters/cat_ladies.jpg";
import karenMaleImg from "@/assets/characters/karen_male_white.jpg";
import bestFriendImg from "@/assets/characters/best_friend_female_black.jpg";
import enemyImg from "@/assets/characters/enemy_male_white.jpg";
import coachBlackImg from "@/assets/characters/coach_male_black.jpg";
import comedianLatinoImg from "@/assets/characters/comedian_male_latino.jpg";
import motivatorImg from "@/assets/characters/motivator_female_latino.jpg";
import professorImg from "@/assets/characters/professor_male_white.jpg";
import reverendImg from "@/assets/characters/reverend_male_black.jpg";
import spouseImg from "@/assets/characters/spouse_female_white.jpg";
import tourGuideImg from "@/assets/characters/tour_guide_male_east_asian.jpg";
import zenFemaleImg from "@/assets/characters/zen_female_east_asian.jpg";

// Characters - Audio
import karenFemaleAudio from "@/assets/voices/karen_female.mp3";
import karenMaleAudio from "@/assets/voices/karen_male.mp3";
import bestFriendAudio from "@/assets/voices/best_friend.mp3";
import enemyAudio from "@/assets/voices/enemy_male.mp3";
import coachBlackAudio from "@/assets/voices/coach_male.mp3";
import comedianLatinoAudio from "@/assets/voices/comedian_male.mp3";
import motivatorAudio from "@/assets/voices/motivator_female.mp3";
import professorAudio from "@/assets/voices/professor_male.mp3";
import reverendAudio from "@/assets/voices/reverend_male.mp3";
import spouseAudio from "@/assets/voices/spouse_female.mp3";
import tourGuideAudio from "@/assets/voices/tour_guide_male.mp3";
import zenFemaleAudio from "@/assets/voices/zen_female.mp3";
import kidAudio from "@/assets/voices/kid.mp3";
import maxWhiteAudio from "@/assets/voices/bad_kid_male.mp3";
import dragonAudio from "@/assets/voices/dragon.mp3";

function RoastVideo() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [playing, setPlaying] = useState(false);

  const toggle = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play();
    } else {
      v.pause();
    }
  };

  return (
    <div
      className="relative rounded-3xl overflow-hidden shadow-2xl border border-border cursor-pointer group"
      onClick={toggle}
      role="button"
      aria-label={playing ? "Pause video" : "Play video"}
    >
      <video
        ref={videoRef}
        src={`${import.meta.env.BASE_URL}videos/dave-roast.mp4`}
        className="w-full h-auto block"
        playsInline
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
      />
      {!playing && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/30 group-hover:bg-black/40 transition-colors">
          <div className="w-20 h-20 rounded-full bg-white/90 shadow-xl flex items-center justify-center">
            <Play className="w-9 h-9 text-foreground ml-1" fill="currentColor" />
          </div>
        </div>
      )}
    </div>
  );
}

function PlayablePortrait({ 
  id, src, img, name, playingId, onPlay, className = "", ringDelay
}: {
  id: string, src: string, img: string, name: string, playingId: string | null, onPlay: (id: string, src: string) => void, className?: string, ringDelay?: number
}) {
  const isPlaying = playingId === id;
  
  return (
    <button 
      onClick={(e) => { e.preventDefault(); onPlay(id, src); }}
      className={`relative group cursor-pointer flex-shrink-0 overflow-hidden outline-none ${className}`}
      aria-label={`Play ${name}'s voice`}
    >
      <img src={img} alt={name} className={`w-full h-full object-cover transition-transform duration-300 group-hover:scale-105`} />
      {ringDelay !== undefined && !isPlaying && (
        <span
          className="pulse-ring pointer-events-none absolute inset-0 z-10 rounded-full border-2 border-green-400 shadow-[0_0_12px_rgba(74,222,128,0.6)]"
          style={{ animationDelay: `${ringDelay}s` }}
          aria-hidden="true"
        />
      )}
      <div className={`absolute inset-0 flex items-center justify-center transition-opacity duration-300 ${isPlaying ? 'opacity-100 bg-black/50' : 'bg-black/30 opacity-0 group-hover:opacity-100'}`}>
        {isPlaying ? (
          <div className="bg-primary text-primary-foreground p-1.5 md:p-3 rounded-full shadow-lg animate-pulse">
            <Volume2 className="w-4 h-4 md:w-6 md:h-6" />
          </div>
        ) : (
          <div className="bg-white text-foreground p-1.5 md:p-3 rounded-full shadow-lg scale-90 group-hover:scale-100 transition-transform">
            <Play className="w-4 h-4 md:w-6 md:h-6 ml-0.5" />
          </div>
        )}
      </div>
    </button>
  );
}

export default function Home() {
  const containerRef = useRef<HTMLDivElement>(null);
  
  const [playingId, setPlayingId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const playAudio = (id: string, src: string) => {
    if (playingId === id) {
      audioRef.current?.pause();
      setPlayingId(null);
      return;
    }
    
    if (audioRef.current) {
      audioRef.current.pause();
    }
    
    const audio = new Audio(src);
    audio.onended = () => setPlayingId(null);
    audio.play().catch(console.error);
    
    audioRef.current = audio;
    setPlayingId(id);
  };

  useEffect(() => {
    return () => {
      if (audioRef.current) audioRef.current.pause();
    };
  }, []);
  
  const adultRoster = [
    { id: "catladies", name: "Two Crazy Cat Ladies", desc: "Cat Wisdom & Banter", img: catLadiesImg, audio: `${import.meta.env.BASE_URL}audio/catladies-demo.mp3`, featured: true },
    { id: "rev", name: "The Reverend", desc: "Faith & Grace", img: reverendImg, audio: reverendAudio },
    { id: "zen", name: "Zen Master", desc: "Calm & Centered", img: zenFemaleImg, audio: zenFemaleAudio },
    { id: "bf", name: "Best Friend", desc: "Gossip & Fun", img: bestFriendImg, audio: bestFriendAudio },
    { id: "prof", name: "The Professor", desc: "Facts & History", img: professorImg, audio: professorAudio },
    { id: "tour", name: "Tour Guide", desc: "Local Secrets", img: tourGuideImg, audio: tourGuideAudio },
    { id: "mot", name: "The Motivator", desc: "Daily Pep Talks", img: motivatorImg, audio: motivatorAudio },
    { id: "spouse", name: "The Spouse", desc: "Loving Reminders", img: spouseImg, audio: spouseAudio },
    { id: "com", name: "The Comedian", desc: "Stand-up Laughs", img: comedianLatinoImg, audio: comedianLatinoAudio },
    { id: "coach", name: "The Coach", desc: "Tough Love", img: coachBlackImg, audio: coachBlackAudio },
    { id: "enemy", name: "The Enemy", desc: "Pure Rivalry", img: enemyImg, audio: enemyAudio },
    { id: "karen", name: "Karen", desc: "Manager-Seeking", img: karenFemaleImg, audio: karenFemaleAudio },
  ];
  
  return (
    <div className="w-full bg-background overflow-hidden selection:bg-primary selection:text-white" ref={containerRef}>
      
      {/* 1. HERO SECTION */}
      <section className="relative min-h-[100dvh] flex flex-col items-center justify-center pt-20 pb-32 px-4 sm:px-6 overflow-hidden">
        {/* Background Blobs */}
        <div className="absolute top-0 -left-4 w-72 h-72 bg-primary rounded-full mix-blend-multiply filter blur-3xl opacity-30 animate-blob"></div>
        <div className="absolute top-0 -right-4 w-72 h-72 bg-secondary rounded-full mix-blend-multiply filter blur-3xl opacity-30 animate-blob animation-delay-2000"></div>
        <div className="absolute -bottom-8 left-20 w-72 h-72 bg-accent rounded-full mix-blend-multiply filter blur-3xl opacity-30 animate-blob animation-delay-4000"></div>
        
        <div className="relative z-10 w-full max-w-5xl mx-auto flex flex-col items-center text-center">
          <motion.div 
            initial={{ scale: 0, rotate: -10 }}
            animate={{ scale: 1, rotate: 0 }}
            transition={{ type: "spring", stiffness: 200, damping: 20, duration: 0.8 }}
            className="w-32 h-32 md:w-40 md:h-40 rounded-3xl shadow-2xl overflow-hidden border-4 border-white mb-8"
          >
            <img src={appIcon} alt="Shotgun Navigator Icon" className="w-full h-full object-cover" />
          </motion.div>
          
          <motion.h1 
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.2, duration: 0.6 }}
            className="text-5xl md:text-7xl lg:text-8xl font-black text-foreground mb-6 leading-[1.1]"
          >
            World-class navigation. <br />
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-primary to-secondary">Plus a real friend.</span>
          </motion.h1>
          
          <motion.p 
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.4, duration: 0.6 }}
            className="text-xl md:text-2xl text-muted-foreground max-w-2xl mb-12 font-medium"
          >
            A powerhouse GPS with lane guidance, hazard alerts, and route planning—plus a friend riding shotgun who actually knows you and remembers your stories.
          </motion.p>
          
          <motion.div 
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.6, duration: 0.6 }}
            className="flex flex-col sm:flex-row items-center gap-4"
          >
            <StoreBadge platform="ios" />
            <StoreBadge platform="android" />
          </motion.div>
        </div>
      </section>

      {/* 2. NAVIGATION FEATURES (INTERACTIVE) */}
      <FeatureShowcase />

      {/* 3. THE HOOK (BROAD APPEAL) */}
      <section className="py-24 bg-foreground text-background relative">
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="text-center mb-16">
            <h2 className="text-4xl md:text-5xl font-black mb-4">Find Your Friend.</h2>
            <p className="text-xl text-gray-400 max-w-3xl mx-auto text-balance mb-8">
              Pick the personality that clicks with yours, and watch the relationship grow. Whether you want a peaceful guide, an upbeat confidant, a ruthless roastmaster, or pure magic to entertain the backseat—find the friend you'll ride with every day.
            </p>
            <div className="inline-flex items-center gap-2 bg-primary/20 text-primary px-4 py-2 rounded-full font-bold text-sm animate-pulse shadow-lg shadow-primary/10">
              <Volume2 className="w-4 h-4" /> Tap any buddy below to hear their voice
            </div>
          </div>
          
          <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-6">
            <motion.div 
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              className="bg-gray-900 rounded-[2rem] p-8 border border-gray-800 flex flex-col items-center text-center"
            >
              <div className="bg-blue-500/20 text-blue-400 p-4 rounded-full mb-6">
                <Leaf className="w-8 h-8" />
              </div>
              <h3 className="text-xl font-black mb-2">Calm & Centered</h3>
              <p className="text-gray-400 text-sm mb-6">
                Start your day with grace. Ride with the Reverend for faith-focused guidance, or the Zen Master for a mindful commute.
              </p>
              <div className="mt-auto flex -space-x-3">
                <PlayablePortrait id="rev-sm" ringDelay={0} src={reverendAudio} img={reverendImg} name="Reverend" playingId={playingId} onPlay={playAudio} className="w-12 h-12 rounded-full border-2 border-gray-900 hover:z-20" />
                <PlayablePortrait id="zen-sm" ringDelay={2} src={zenFemaleAudio} img={zenFemaleImg} name="Zen Master" playingId={playingId} onPlay={playAudio} className="w-12 h-12 rounded-full border-2 border-gray-900 hover:z-20" />
              </div>
            </motion.div>

            <motion.div 
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: 0.1 }}
              className="bg-gray-900 rounded-[2rem] p-8 border border-gray-800 flex flex-col items-center text-center"
            >
              <div className="bg-green-500/20 text-green-400 p-4 rounded-full mb-6">
                <Users className="w-8 h-8" />
              </div>
              <h3 className="text-xl font-black mb-2">Fun & Friendly</h3>
              <p className="text-gray-400 text-sm mb-6">
                Keep things lighthearted. The Best Friend, The Spouse, and The Tour Guide make the miles fly by with warm conversation.
              </p>
              <div className="mt-auto flex -space-x-3">
                <PlayablePortrait id="bf-sm" ringDelay={0} src={bestFriendAudio} img={bestFriendImg} name="Best Friend" playingId={playingId} onPlay={playAudio} className="w-12 h-12 rounded-full border-2 border-gray-900 hover:z-20" />
                <PlayablePortrait id="tour-sm" ringDelay={2} src={tourGuideAudio} img={tourGuideImg} name="Tour Guide" playingId={playingId} onPlay={playAudio} className="w-12 h-12 rounded-full border-2 border-gray-900 hover:z-20" />
                <PlayablePortrait id="spouse-sm" ringDelay={4} src={spouseAudio} img={spouseImg} name="Spouse" playingId={playingId} onPlay={playAudio} className="w-12 h-12 rounded-full border-2 border-gray-900 hover:z-20" />
              </div>
            </motion.div>

            <motion.div 
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: 0.2 }}
              className="bg-gray-900 rounded-[2rem] p-8 border border-gray-800 flex flex-col items-center text-center"
            >
              <div className="bg-primary/20 text-primary p-4 rounded-full mb-6">
                <Flame className="w-8 h-8" />
              </div>
              <h3 className="text-xl font-black mb-2">Tough Love</h3>
              <p className="text-gray-400 text-sm mb-6">
                Need a push? The Motivator will hype you up, the Coach will make you sweat, and the Enemy will mercilessly judge your parallel parking.
              </p>
              <div className="mt-auto flex -space-x-3">
                <PlayablePortrait id="mot-sm" ringDelay={0} src={motivatorAudio} img={motivatorImg} name="Motivator" playingId={playingId} onPlay={playAudio} className="w-12 h-12 rounded-full border-2 border-gray-900 hover:z-20" />
                <PlayablePortrait id="coach-sm" ringDelay={2} src={coachBlackAudio} img={coachBlackImg} name="Coach" playingId={playingId} onPlay={playAudio} className="w-12 h-12 rounded-full border-2 border-gray-900 hover:z-20" />
                <PlayablePortrait id="enemy-sm" ringDelay={4} src={enemyAudio} img={enemyImg} name="Enemy" playingId={playingId} onPlay={playAudio} className="w-12 h-12 rounded-full border-2 border-gray-900 hover:z-20" />
              </div>
            </motion.div>

            <motion.div 
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: 0.3 }}
              className="bg-gray-900 rounded-[2rem] p-8 border border-gray-800 flex flex-col items-center text-center"
            >
              <div className="bg-secondary/20 text-secondary p-4 rounded-full mb-6">
                <Sparkles className="w-8 h-8" />
              </div>
              <h3 className="text-xl font-black mb-2">Kid's Magic</h3>
              <p className="text-gray-400 text-sm mb-6">
                Interactive stories and original songs to entertain the little ones. 100 percent clean, completely family-friendly magic.
              </p>
              <div className="mt-auto flex -space-x-3">
                <PlayablePortrait id="dragon-sm" ringDelay={0} src={dragonAudio} img={dragonImg} name="Blaze" playingId={playingId} onPlay={playAudio} className="w-12 h-12 rounded-full border-2 border-gray-900 hover:z-20" />
                <PlayablePortrait id="sunny-sm" ringDelay={2} src={kidAudio} img={sunnyLatinoImg} name="Sunny" playingId={playingId} onPlay={playAudio} className="w-12 h-12 rounded-full border-2 border-gray-900 hover:z-20" />
                <PlayablePortrait id="max-sm" ringDelay={4} src={maxWhiteAudio} img={maxWhiteImg} name="Max" playingId={playingId} onPlay={playAudio} className="w-12 h-12 rounded-full border-2 border-gray-900 hover:z-20" />
              </div>
            </motion.div>
          </div>
        </div>
      </section>

      {/* 4. ADULT ROSTER GRID */}
      <section className="py-32 px-4 sm:px-6 relative bg-background border-t border-border">
        <div className="max-w-7xl mx-auto">
          <div className="text-center mb-16">
            <h2 className="text-4xl md:text-5xl font-black mb-6 leading-tight">Choose Your Ride-or-Die.</h2>
            <p className="text-xl text-muted-foreground max-w-2xl mx-auto mb-6">
              Commit to a companion who learns who you are. They remember every trip, every story, and every joke. (But yes, you can switch if you really want to.)
            </p>
            <div className="inline-flex items-center gap-2 bg-primary/10 text-primary px-4 py-2 rounded-full font-bold text-sm animate-pulse">
              <Volume2 className="w-4 h-4" /> Tap to play voice preview
            </div>
          </div>
          
          <div className="flex flex-wrap justify-center gap-4 md:gap-6">
            {adultRoster.map((character, index) => (
              <motion.div 
                key={character.name}
                initial={{ opacity: 0, scale: 0.9 }}
                whileInView={{ opacity: 1, scale: 1 }}
                viewport={{ once: true }}
                transition={{ delay: index * 0.05 }}
                className="flex flex-col items-center group w-[140px] md:w-[160px]"
              >
                <div className="relative w-24 h-24 md:w-32 md:h-32 mb-4">
                  <div className="absolute inset-0 bg-primary/20 rounded-full scale-0 group-hover:scale-110 transition-transform duration-300"></div>
                  {"featured" in character && character.featured && (
                    <div className="absolute -inset-1 rounded-full bg-gradient-to-tr from-primary via-orange-400 to-primary animate-pulse" />
                  )}
                  <PlayablePortrait 
                    id={character.id} src={character.audio} img={character.img} name={character.name} 
                    playingId={playingId} onPlay={playAudio} ringDelay={index * 0.5}
                    className="relative z-10 w-full h-full rounded-full border-4 border-background shadow-lg transition-colors duration-300 group-hover:border-primary"
                  />
                  {"featured" in character && character.featured && (
                    <div className="absolute -top-2 left-1/2 -translate-x-1/2 z-20 bg-primary text-primary-foreground text-[10px] md:text-xs font-black uppercase tracking-wider px-3 py-1 rounded-full shadow-lg pointer-events-none">
                      Featured
                    </div>
                  )}
                </div>
                <h4 className="font-black text-foreground text-center leading-tight">{character.name}</h4>
                <span className="text-xs font-medium text-muted-foreground text-center mt-1">{character.desc}</span>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* NEW SECTION: THEY REMEMBER */}
      <section className="py-32 px-4 sm:px-6 bg-card border-t border-border overflow-hidden">
        <div className="max-w-7xl mx-auto">
          <div className="text-center mb-16">
            <h2 className="text-4xl md:text-5xl font-black mb-4">They Remember.</h2>
            <p className="text-xl text-muted-foreground max-w-3xl mx-auto">
              These aren't just voices you talk at. Like any good friend, they remember your life because they care. They'll follow up, check in, and bring things up naturally.
            </p>
          </div>
          
          <div className="grid md:grid-cols-3 gap-6">
            <motion.div initial={{ opacity: 0, y: 20 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} className="bg-background rounded-[2rem] p-8 border border-border shadow-md relative">
              <div className="absolute top-0 right-8 -translate-y-1/2 bg-blue-100 text-blue-700 px-4 py-1 rounded-full text-xs font-bold shadow-sm">2 days later</div>
              <div className="flex items-center gap-4 mb-4">
                <img src={bestFriendImg} className="w-12 h-12 rounded-full object-cover border-2 border-background shadow-sm" alt="Best Friend" />
                <div><h4 className="font-bold leading-tight">Best Friend</h4><p className="text-xs text-muted-foreground">Thursday Morning</p></div>
              </div>
              <p className="italic text-foreground font-medium">"Hey, wasn't that big promotion decision supposed to happen this week? Did your boss say anything yesterday?"</p>
            </motion.div>
            
            <motion.div initial={{ opacity: 0, y: 20 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ delay: 0.1 }} className="bg-background rounded-[2rem] p-8 border border-border shadow-md relative">
              <div className="absolute top-0 right-8 -translate-y-1/2 bg-green-100 text-green-700 px-4 py-1 rounded-full text-xs font-bold shadow-sm">Next morning</div>
              <div className="flex items-center gap-4 mb-4">
                <img src={spouseImg} className="w-12 h-12 rounded-full object-cover border-2 border-background shadow-sm" alt="Spouse" />
                <div><h4 className="font-bold leading-tight">The Spouse</h4><p className="text-xs text-muted-foreground">Friday Commute</p></div>
              </div>
              <p className="italic text-foreground font-medium">"I know you were really stressed about your mom's surgery last night. Has the doctor called with an update yet?"</p>
            </motion.div>
            
            <motion.div initial={{ opacity: 0, y: 20 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ delay: 0.2 }} className="bg-background rounded-[2rem] p-8 border border-border shadow-md relative">
              <div className="absolute top-0 right-8 -translate-y-1/2 bg-purple-100 text-purple-700 px-4 py-1 rounded-full text-xs font-bold shadow-sm">1 month later</div>
              <div className="flex items-center gap-4 mb-4">
                <img src={motivatorImg} className="w-12 h-12 rounded-full object-cover border-2 border-background shadow-sm" alt="Motivator" />
                <div><h4 className="font-bold leading-tight">The Motivator</h4><p className="text-xs text-muted-foreground">Gym Trip</p></div>
              </div>
              <p className="italic text-foreground font-medium">"Look at you! A month ago you told me you were struggling to get to the gym twice a week, and here we are on day four."</p>
            </motion.div>
          </div>
        </div>
      </section>

      {/* 5. ROSTER - KIDS */}
      <section className="py-32 px-4 sm:px-6 relative overflow-hidden bg-gradient-to-b from-blue-50 to-background border-t border-border">
        <div className="max-w-7xl mx-auto">
          <div className="flex flex-col md:flex-row items-center gap-12 md:gap-20">
            <div className="w-full md:w-1/2">
              <motion.div 
                initial={{ opacity: 0, scale: 0.8 }}
                whileInView={{ opacity: 1, scale: 1 }}
                viewport={{ once: true }}
                className="relative"
              >
                <div className="absolute inset-0 bg-secondary blur-3xl opacity-20 rounded-full"></div>
                <PlayablePortrait 
                  id="dragon-large" src={dragonAudio} img={dragonImg} name="Blaze the Dragon" 
                  playingId={playingId} onPlay={playAudio} 
                  className="relative z-10 w-full max-w-md mx-auto rounded-[3rem] shadow-2xl rotate-3 hover:rotate-0 transition-transform duration-500"
                />
                
                {/* Floating tags */}
                <div className="absolute -left-6 top-1/4 glass-card px-4 py-2 rounded-xl text-sm font-bold text-foreground animate-float flex items-center gap-2 pointer-events-none">
                  <BookOpen className="w-4 h-4 text-secondary" /> "Once upon a time..."
                </div>
                <div className="absolute -right-6 bottom-1/4 glass-card px-4 py-2 rounded-xl text-sm font-bold text-foreground animate-float animation-delay-2000 flex items-center gap-2 pointer-events-none">
                  <Music className="w-4 h-4 text-primary" /> Sings driving songs
                </div>
              </motion.div>
            </div>
            
            <div className="w-full md:w-1/2">
              <div className="inline-flex items-center gap-2 bg-secondary/10 text-secondary px-4 py-2 rounded-full font-bold text-sm mb-6">
                <ShieldCheck className="w-4 h-4" /> 100% Clean Mode
              </div>
              <h2 className="text-4xl md:text-6xl font-black mb-6 leading-tight">A Babysitter Riding Shotgun.</h2>
              <p className="text-xl text-muted-foreground mb-8">
                Meet Blaze, Sunny, and Max. They aren't just reading maps—they're putting on a show. They weave the things passing by your window into epic fairy tales and sing silly songs to keep the peace.
              </p>
              
              <ul className="space-y-4">
                <li className="flex items-center gap-4 text-lg font-medium">
                  <div className="bg-green-100 text-green-600 p-2 rounded-full"><Heart className="w-5 h-5" /></div>
                  They remember your kid's favorite dinosaur
                </li>
                <li className="flex items-center gap-4 text-lg font-medium">
                  <div className="bg-purple-100 text-purple-600 p-2 rounded-full"><MessageCircle className="w-5 h-5" /></div>
                  They ask about Mrs. Davis at school
                </li>
                <li className="flex items-center gap-4 text-lg font-medium">
                  <div className="bg-blue-100 text-blue-600 p-2 rounded-full"><Sparkles className="w-5 h-5" /></div>
                  They bring up that soccer game from last Saturday
                </li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* 6. KAREN SPOTLIGHT */}
      <section className="py-32 px-4 sm:px-6 relative overflow-hidden bg-background border-t border-border">
        <div className="max-w-7xl mx-auto">
          <div className="flex flex-col md:flex-row-reverse items-center gap-12 md:gap-20">
            <div className="w-full md:w-1/2">
              <motion.div 
                initial={{ opacity: 0, scale: 0.8 }}
                whileInView={{ opacity: 1, scale: 1 }}
                viewport={{ once: true }}
                className="relative"
              >
                <div className="absolute inset-0 bg-primary blur-3xl opacity-20 rounded-full"></div>
                <PlayablePortrait 
                  id="karen-large" src={karenFemaleAudio} img={karenFemaleImg} name="Karen" 
                  playingId={playingId} onPlay={playAudio} 
                  className="relative z-10 w-full max-w-md mx-auto rounded-[3rem] shadow-2xl -rotate-3 hover:rotate-0 transition-transform duration-500"
                />
                
                {/* Floating tags */}
                <div className="absolute -left-6 top-1/4 glass-card px-4 py-2 rounded-xl text-sm font-bold text-foreground animate-float flex items-center gap-2 pointer-events-none">
                  <MessageCircle className="w-4 h-4 text-primary" /> "Ugh, you missed it again."
                </div>
                <div className="absolute -right-6 bottom-1/4 glass-card px-4 py-2 rounded-xl text-sm font-bold text-foreground animate-float animation-delay-2000 flex items-center gap-2 pointer-events-none">
                  <MapPin className="w-4 h-4 text-destructive" /> "I'm rating this route 1 star."
                </div>

                <div className="absolute -bottom-10 -left-4 md:-left-12 z-20 animate-float">
                  <div className="bg-card p-3 rounded-2xl shadow-xl border border-border flex items-center gap-3">
                    <PlayablePortrait 
                      id="ken-small" src={karenMaleAudio} img={karenMaleImg} name="Ken" 
                      playingId={playingId} onPlay={playAudio} 
                      className="w-16 h-16 rounded-xl"
                    />
                    <div className="pr-4">
                      <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">Also featuring</p>
                      <p className="font-black leading-none text-lg">Ken</p>
                    </div>
                  </div>
                </div>
              </motion.div>
            </div>
            
            <div className="w-full md:w-1/2 mt-12 md:mt-0">
              <div className="inline-flex items-center gap-2 bg-primary/10 text-primary px-4 py-2 rounded-full font-bold text-sm mb-6">
                <Flame className="w-4 h-4" /> The Fan Favorite
              </div>
              <h2 className="text-4xl md:text-6xl font-black mb-6 leading-tight">Unhinged Navigation.</h2>
              <p className="text-xl text-muted-foreground mb-8">
                While we have passengers for every mood, sometimes you just want to be roasted. Meet Karen (and Ken). They want to speak to the manager of this traffic jam, and they are absolutely judging your parallel parking.
              </p>
              
              <ul className="space-y-4">
                <li className="flex items-center gap-4 text-lg font-medium">
                  <div className="bg-red-100 text-red-600 p-2 rounded-full"><MessageCircle className="w-5 h-5" /></div>
                  Sighs loudly when you take a wrong turn
                </li>
                <li className="flex items-center gap-4 text-lg font-medium">
                  <div className="bg-orange-100 text-orange-600 p-2 rounded-full"><Flame className="w-5 h-5" /></div>
                  She remembers the U-turn from last March and she WILL bring it up
                </li>
                <li className="flex items-center gap-4 text-lg font-medium">
                  <div className="bg-yellow-100 text-yellow-600 p-2 rounded-full"><MapPin className="w-5 h-5" /></div>
                  Questions your life choices at red lights
                </li>
              </ul>
            </div>
          </div>

          {/* Caught on camera: Karen roasting Dave */}
          <motion.div
            initial={{ opacity: 0, y: 40 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="mt-20 max-w-4xl mx-auto"
          >
            <p className="text-center text-sm font-bold uppercase tracking-widest text-muted-foreground mb-4">
              Caught on camera — Karen vs. Dave
            </p>
            <RoastVideo />
          </motion.div>
        </div>
      </section>

      {/* 7. MARQUEE BANNER */}
      <section className="py-8 bg-accent overflow-hidden flex whitespace-nowrap border-y-4 border-foreground">
        <div className="animate-marquee flex gap-12 items-center">
          {[...Array(10)].map((_, i) => (
            <div key={i} className="flex items-center gap-12 text-3xl font-black uppercase tracking-widest text-foreground">
              <span>Your New Best Friend</span>
              <Navigation2 className="w-8 h-8" />
              <span>They Remember Everything</span>
              <Heart className="w-8 h-8" />
            </div>
          ))}
        </div>
      </section>

      {/* 8. TESTIMONIALS */}
      <section className="py-32 px-4 sm:px-6 bg-background">
        <div className="max-w-7xl mx-auto">
          <div className="text-center mb-16">
            <h2 className="text-4xl md:text-5xl font-black mb-4">Loved by Every Kind of Driver</h2>
          </div>
          
          <div className="grid md:grid-cols-3 gap-8">
            <motion.div 
              initial={{ opacity: 0, y: 30 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              className="bg-card p-8 rounded-3xl shadow-lg border border-border"
            >
              <div className="flex gap-1 text-accent mb-4">
                {[...Array(5)].map((_, i) => <Star key={i} className="w-5 h-5 fill-current" />)}
              </div>
              <p className="text-lg font-medium mb-6">"My kids literally beg to get in the car now just to hear Blaze the Dragon tell stories. It's actual magic. I don't know how it works and I don't care. It saved my sanity."</p>
              <div className="font-bold">— Sarah, Mom of 3</div>
            </motion.div>

            <motion.div 
              initial={{ opacity: 0, y: 30 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: 0.1 }}
              className="bg-card p-8 rounded-3xl shadow-lg border border-border"
            >
              <div className="flex gap-1 text-accent mb-4">
                {[...Array(5)].map((_, i) => <Star key={i} className="w-5 h-5 fill-current" />)}
              </div>
              <p className="text-lg font-medium mb-6">"I start my mornings with the Reverend. The calm guidance is nice, but it's the fact that he remembered my anniversary and reminded me to pick up flowers that absolutely blew my mind."</p>
              <div className="font-bold">— Marcus, Early Commuter</div>
            </motion.div>

            <motion.div 
              initial={{ opacity: 0, y: 30 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: 0.2 }}
              className="bg-card p-8 rounded-3xl shadow-lg border border-border"
            >
              <div className="flex gap-1 text-accent mb-4">
                {[...Array(5)].map((_, i) => <Star key={i} className="w-5 h-5 fill-current" />)}
              </div>
              <p className="text-lg font-medium mb-6">"I've been riding with the Best Friend for a month. Last week, she suddenly asked how my mom's surgery went. I literally almost cried in traffic. It's so much more than a GPS."</p>
              <div className="font-bold">— Elena, Daily Commuter</div>
            </motion.div>
          </div>
        </div>
      </section>

      {/* 9. CTA / FOOTER */}
      <section className="relative py-32 px-4 sm:px-6 overflow-hidden">
        <div className="absolute inset-0 z-0">
          <img src={generatedRoad} alt="Road Background" className="w-full h-full object-cover opacity-20" />
          <div className="absolute inset-0 bg-gradient-to-b from-background via-background/80 to-foreground"></div>
        </div>
        
        <div className="relative z-10 max-w-4xl mx-auto text-center text-white">
          <h2 className="text-5xl md:text-7xl font-black mb-6">Meet Your New Friend.</h2>
          <p className="text-xl md:text-2xl text-gray-300 mb-12 max-w-2xl mx-auto">
            Stop driving alone. Download Shotgun Navigator today and start building a real relationship on the road.
          </p>
          
          <div className="flex flex-col sm:flex-row items-center justify-center gap-4 mb-24">
            <StoreBadge platform="ios" className="scale-110 hover:scale-115" />
            <StoreBadge platform="android" className="scale-110 hover:scale-115" />
          </div>
          
          <div className="border-t border-white/10 pt-8 flex flex-col md:flex-row items-center justify-between gap-4 text-sm text-gray-400">
            <div className="flex items-center gap-2">
              <img src={appIcon} alt="Icon" className="w-8 h-8 rounded-lg" />
              <span className="font-bold text-white tracking-widest uppercase">Shotgun Navigator</span>
            </div>
            <div className="flex gap-6">
              <a href={`${import.meta.env.BASE_URL}cat-ladies`} className="hover:text-white transition-colors">🐱 Cat Ladies Preview</a>
              <a href="mailto:support@shotgunnavigator.com" className="hover:text-white transition-colors">support@shotgunnavigator.com</a>
              <a href="#" className="hover:text-white transition-colors">Privacy Policy</a>
              <a href="#" className="hover:text-white transition-colors">Terms of Service</a>
            </div>
          </div>
        </div>
      </section>

    </div>
  );
}
