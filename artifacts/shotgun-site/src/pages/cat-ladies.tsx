import { useRef, useState } from "react";
import { Play, Pause, Cat, Sparkles, Volume2 } from "lucide-react";
import { motion } from "framer-motion";

/**
 * Hidden preview page for the Two Crazy Cat Ladies pitch.
 * NOT linked from the homepage on purpose — only reachable via the
 * direct /cat-ladies URL. Voices are soundalikes, not clones.
 */
export default function CatLadies() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);

  const toggle = () => {
    let a = audioRef.current;
    if (!a) {
      a = new Audio(`${import.meta.env.BASE_URL}audio/catladies-demo.mp3`);
      a.onended = () => setPlaying(false);
      audioRef.current = a;
    }
    if (playing) {
      a.pause();
      setPlaying(false);
    } else {
      a.play().catch(console.error);
      setPlaying(true);
    }
  };

  return (
    <div className="min-h-screen bg-background text-foreground flex items-center justify-center px-6 py-16">
      <motion.div
        initial={{ opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6 }}
        className="max-w-2xl w-full text-center"
      >
        <div className="flex items-center justify-center gap-2 mb-6 text-primary">
          <Cat className="w-7 h-7" />
          <Sparkles className="w-5 h-5" />
          <Cat className="w-7 h-7 -scale-x-100" />
        </div>

        <p className="uppercase tracking-[0.3em] text-sm text-muted-foreground mb-3">
          A Shotgun Navigator exclusive preview
        </p>
        <h1 className="text-4xl md:text-6xl font-extrabold mb-4 leading-tight">
          The Two Crazy Cat Ladies,
          <br />
          riding shotgun.
        </h1>
        <p className="text-lg text-muted-foreground mb-10 max-w-xl mx-auto">
          Jae &amp; Adrienne as your co-pilots — turn-by-turn directions with
          cat-health wisdom, banter, and the occasional wine joke. Press play,
          ladies. This is what your fans could hear on every drive.
        </p>

        <button
          onClick={toggle}
          className="inline-flex items-center gap-4 rounded-full bg-primary text-primary-foreground px-8 py-5 text-xl font-bold shadow-2xl hover:scale-105 transition-transform"
          aria-label={playing ? "Pause the demo" : "Play the demo"}
        >
          {playing ? (
            <>
              <Volume2 className="w-7 h-7 animate-pulse" />
              Now purring… tap to pause
            </>
          ) : (
            <>
              <Play className="w-7 h-7 ml-1" fill="currentColor" />
              Hear the Cat Ladies drive
            </>
          )}
          {playing && <Pause className="w-0 h-0 hidden" />}
        </button>

        <p className="mt-10 text-sm text-muted-foreground max-w-md mx-auto">
          These are stand-in voices — with your blessing (and about 30 minutes
          at a microphone each), they become <em>your actual voices</em>.
        </p>
      </motion.div>
    </div>
  );
}
