import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Map, Route as RouteIcon, Gauge, Navigation, AlertTriangle, Share2, Star,
  Car, ClipboardList, WifiOff, RotateCcw, Video, TrafficCone, Camera,
  Mic, MapPin, ArrowUpRight, CornerUpLeft, Wand2, ChevronDown, Volume2,
} from "lucide-react";
import mapScreenshot from "@/assets/app-map-screenshot.jpg";
import comedianImg from "@/assets/characters/comedian_male_latino.jpg";
import zenImg from "@/assets/characters/zen_female_east_asian.jpg";
import coachImg from "@/assets/characters/coach_male_black.jpg";
import comedianAudio from "@/assets/voices/comedian_male.mp3";

/* ────────────────────────────────────────────────────────────────────────────
   Interactive feature showcase: click a feature card → the phone mockup
   swaps to a simulated in-app screen for that feature.
   Cards live in ONE scrollable column beside the phone (4 visible at a time).
   "Customize Characters" runs a mini wizard on the phone and the character
   speaks a real out-loud one-liner.
   ──────────────────────────────────────────────────────────────────────── */

type FeatureId =
  | "customize" | "cameras" | "parking" | "wake"
  | "voice" | "routes" | "speed" | "lanes" | "return"
  | "hazards" | "eta" | "saved" | "offline"
  | "report" | "traffic" | "photos" | "arrival";

interface Feature {
  id: FeatureId;
  title: string;
  desc: string;
  icon: React.ReactNode;
  chip: string; // tailwind classes for the icon chip
  unique?: boolean; // true = you won't find this in Google Maps / Waze / Apple Maps
}

/* Order matters: the unique-to-Shotgun features lead, table stakes follow. */
const FEATURES: Feature[] = [
  // ── ONLY IN SHOTGUN ──────────────────────────────────────────────────────
  { id: "customize", title: "Customize Characters", desc: "Pick your co-pilot, tune their attitude — then hear them talk.", icon: <Wand2 className="w-6 h-6" />, chip: "bg-primary/10 text-primary", unique: true },
  { id: "wake", title: "Real Conversations, Hands Free", desc: "Say \u201CHey Buddy\u201D once and just talk — a real back-and-forth that remembers what you said. Say \u201Ctalk to you later\u201D to hang up.", icon: <Mic className="w-6 h-6" />, chip: "bg-fuchsia-500/10 text-fuchsia-600", unique: true },
  { id: "cameras", title: "Detect ALPRs", desc: "See every known license-plate reader on your route. They're watching. Now you're watching back.", icon: <Video className="w-6 h-6" />, chip: "bg-violet-500/10 text-violet-600", unique: true },
  { id: "parking", title: "Parking Memory", desc: "Automatically saves exactly where you parked your car.", icon: <Car className="w-6 h-6" />, chip: "bg-teal-500/10 text-teal-500", unique: true },
  { id: "return", title: "Return to Start", desc: "One tap instantly navigates you back to where you began.", icon: <RotateCcw className="w-6 h-6" />, chip: "bg-orange-500/10 text-orange-500", unique: true },
  { id: "arrival", title: "\u201CIt's On Your Right\u201D", desc: "Arrival callouts tell you exactly which side to look.", icon: <CornerUpLeft className="w-6 h-6" />, chip: "bg-lime-500/10 text-lime-600", unique: true },
  { id: "report", title: "Trip Report Card", desc: "Fun stats summary after every drive.", icon: <ClipboardList className="w-6 h-6" />, chip: "bg-accent/20 text-accent", unique: true },
  // ── EVERYTHING YOUR FAVORITE NAVIGATOR HAS ──────────────────────────────
  { id: "voice", title: "Turn-by-Turn Voice", desc: "Flawless, real-time audio guidance to your destination.", icon: <Map className="w-6 h-6" />, chip: "bg-primary/10 text-primary" },
  { id: "routes", title: "Route Alternatives", desc: "Compare times and traffic to find the optimal path.", icon: <RouteIcon className="w-6 h-6" />, chip: "bg-secondary/10 text-secondary" },
  { id: "traffic", title: "Live Traffic ETAs", desc: "Real Google traffic baked into every arrival time.", icon: <TrafficCone className="w-6 h-6" />, chip: "bg-amber-500/10 text-amber-600" },
  { id: "speed", title: "Live Speed Limits", desc: "Stay safe with real-time speed tracking and alerts.", icon: <Gauge className="w-6 h-6" />, chip: "bg-red-500/10 text-red-500" },
  { id: "lanes", title: "Lane Guidance", desc: "Never miss an exit with precise, complex-junction lane tips.", icon: <Navigation className="w-6 h-6" />, chip: "bg-blue-500/10 text-blue-500" },
  { id: "hazards", title: "Hazard Alerts", desc: "Heads-up warnings for crashes, speed traps, and debris.", icon: <AlertTriangle className="w-6 h-6" />, chip: "bg-rose-500/10 text-rose-500" },
  { id: "eta", title: "Live ETA Sharing", desc: "Send your exact arrival time to friends and family.", icon: <Share2 className="w-6 h-6" />, chip: "bg-green-500/10 text-green-500" },
  { id: "photos", title: "Place & Street View Photos", desc: "See the actual building before you ever pull up.", icon: <Camera className="w-6 h-6" />, chip: "bg-cyan-500/10 text-cyan-600" },
  { id: "saved", title: "Saved Places", desc: "One-tap navigation to home, work, and your favorite spots.", icon: <Star className="w-6 h-6" />, chip: "bg-purple-500/10 text-purple-500" },
  { id: "offline", title: "Offline Route Viewing", desc: "Keep viewing your route even when your signal drops.", icon: <WifiOff className="w-6 h-6" />, chip: "bg-indigo-500/10 text-indigo-500" },
];

/* ── Simulated phone screens ─────────────────────────────────────────────── */

function Sheet({ children }: { children: React.ReactNode }) {
  return (
    <div className="absolute inset-x-0 bottom-0 bg-gray-950/95 text-white rounded-t-2xl p-3 pb-4 space-y-2 shadow-[0_-8px_30px_rgba(0,0,0,0.5)]">
      <div className="w-10 h-1 rounded-full bg-white/25 mx-auto" />
      {children}
    </div>
  );
}

function TopBanner({ children, tone = "dark" }: { children: React.ReactNode; tone?: "dark" | "red" | "green" }) {
  const bg = tone === "red" ? "bg-red-600" : tone === "green" ? "bg-green-600" : "bg-gray-950/95";
  return (
    <div className={`absolute top-8 inset-x-2 ${bg} text-white rounded-xl p-3 shadow-xl`}>{children}</div>
  );
}

const ORANGE = "#ff5100";

/* ── Customize Characters mini-wizard (phone screen) ─────────────────────── */

const WIZARD_ROSTER = [
  { name: "The Comedian", img: comedianImg },
  { name: "Zen Master", img: zenImg },
  { name: "The Coach", img: coachImg },
];

function CustomizeWizardScreen({ audio }: { audio: HTMLAudioElement | null }) {
  // stage 0: choose character → 1: tune personality → 2: character speaks (audio)
  const [stage, setStage] = useState(0);
  const [speaking, setSpeaking] = useState(false);
  const [blocked, setBlocked] = useState(false);

  const play = (a: HTMLAudioElement | null) => {
    if (!a) return;
    a.currentTime = 0;
    a.onplay = () => { setSpeaking(true); setBlocked(false); };
    a.onended = () => setSpeaking(false);
    a.onpause = () => setSpeaking(false);
    a.play().catch(() => { setSpeaking(false); setBlocked(true); });
  };

  useEffect(() => {
    const t1 = setTimeout(() => setStage(1), 1600);
    const t2 = setTimeout(() => setStage(2), 3400);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, []);

  useEffect(() => {
    if (stage !== 2) return;
    play(audio);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage]);

  return (
    <div className="absolute inset-0 bg-gray-950/95 text-white flex flex-col p-3 pt-9">
      <div className="text-[9px] uppercase tracking-widest text-white/50 text-center">
        Buddy Wizard — Step {stage + 1} of 3
      </div>
      <AnimatePresence mode="wait">
        {stage === 0 && (
          <motion.div key="pick" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex-1 flex flex-col justify-center gap-3">
            <div className="text-sm font-bold text-center">Who's riding shotgun?</div>
            <div className="flex justify-center gap-2">
              {WIZARD_ROSTER.map((c, i) => (
                <div key={c.name} className={`w-16 rounded-xl overflow-hidden border-2 ${i === 0 ? "border-[#ff5100] ring-2 ring-[#ff5100]/40" : "border-white/15"}`}>
                  <img src={c.img} alt={c.name} className="w-full h-16 object-cover" />
                  <div className="text-[7px] font-bold text-center py-1 bg-white/10 leading-tight">{c.name}</div>
                </div>
              ))}
            </div>
            <div className="text-[10px] text-white/60 text-center">…and a dozen more to choose from</div>
          </motion.div>
        )}
        {stage === 1 && (
          <motion.div key="tune" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex-1 flex flex-col justify-center gap-3">
            <div className="text-sm font-bold text-center">Make him yours</div>
            {[["Sass level", "80%"], ["Chattiness", "60%"], ["Voice", "Smooth"]].map(([label, val]) => (
              <div key={label} className="bg-white/10 rounded-lg p-2">
                <div className="flex justify-between text-[10px] font-bold"><span>{label}</span><span style={{ color: ORANGE }}>{val}</span></div>
                <div className="h-1.5 bg-white/15 rounded-full mt-1.5">
                  <div className="h-full rounded-full" style={{ width: val.endsWith("%") ? val : "70%", backgroundColor: ORANGE }} />
                </div>
              </div>
            ))}
          </motion.div>
        )}
        {stage === 2 && (
          <motion.button
            key="speak"
            type="button"
            onClick={() => play(audio)}
            aria-label="Replay The Comedian's voice line"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="flex-1 flex flex-col items-center justify-center gap-3 cursor-pointer"
          >
            <div className="relative">
              <img src={comedianImg} alt="The Comedian" className={`w-24 h-24 rounded-full object-cover border-4 ${speaking ? "border-[#ff5100]" : "border-white/20"}`} />
              {speaking && (
                <div className="absolute -bottom-1 -right-1 w-8 h-8 rounded-full flex items-center justify-center animate-pulse" style={{ backgroundColor: ORANGE }}>
                  <Volume2 className="w-4 h-4 text-white" />
                </div>
              )}
            </div>
            <div className="text-sm font-black">The Comedian</div>
            <div className="flex items-end gap-0.5 h-6">
              {[3, 6, 2, 5, 4, 6, 3, 5, 2, 4].map((h, i) => (
                <div
                  key={i}
                  className={`w-1 rounded-full ${speaking ? "bg-[#ff5100] animate-pulse" : "bg-white/25"}`}
                  style={{ height: `${h * 4}px`, animationDelay: `${i * 80}ms` }}
                />
              ))}
            </div>
            <div className="text-[10px] text-white/70 text-center px-4">
              {speaking
                ? "That's his real voice — turn your sound on."
                : blocked
                  ? "Your browser blocked the sound — tap him to hear it."
                  : "Tap him to replay his intro."}
            </div>
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}

function ScreenFor({ id, wizardAudio }: { id: FeatureId; wizardAudio: HTMLAudioElement | null }) {
  switch (id) {
    case "customize":
      return <CustomizeWizardScreen audio={wizardAudio} />;
    case "voice":
      return (
        <TopBanner>
          <div className="flex items-center gap-3">
            <CornerUpLeft className="w-8 h-8" style={{ color: ORANGE }} strokeWidth={3} />
            <div>
              <div className="text-[10px] uppercase tracking-wide text-white/60">In 400 ft</div>
              <div className="font-bold text-sm leading-tight">Turn left on West 36th Street</div>
              <div className="text-[10px] text-white/70 italic mt-0.5">"Left up here, genius. You got this."</div>
            </div>
          </div>
        </TopBanner>
      );
    case "routes":
      return (
        <Sheet>
          <div className="flex gap-1.5 text-[10px] font-bold">
            <div className="flex-1 text-center py-1.5 rounded-md text-white" style={{ backgroundColor: ORANGE }}>FASTEST<div className="font-normal text-[9px]">19 min</div></div>
            <div className="flex-1 text-center py-1.5 rounded-md bg-white/10">NO TOLLS<div className="font-normal text-[9px] text-white/60">+1 min</div></div>
            <div className="flex-1 text-center py-1.5 rounded-md bg-white/10">SHORTEST<div className="font-normal text-[9px] text-white/60">+4 min</div></div>
          </div>
          <div className="text-sm font-bold">Brooklyn Bridge Bicycle Path</div>
          <div className="text-xs"><span className="font-black" style={{ color: ORANGE }}>19 min</span> <span className="text-white/60">· 6.0 mi</span></div>
        </Sheet>
      );
    case "traffic":
      return (
        <Sheet>
          <div className="text-sm font-bold">Brooklyn Bridge Bicycle Path</div>
          <div className="text-xs flex items-center gap-2">
            <span className="font-black" style={{ color: ORANGE }}>25 min</span>
            <span className="bg-red-600 text-white text-[9px] font-bold px-1.5 py-0.5 rounded">+6 MIN TRAFFIC</span>
            <span className="text-white/60">· 6.0 mi</span>
          </div>
          <div className="text-[10px] text-white/70 italic">"Everyone had the same idea as you. Congrats."</div>
        </Sheet>
      );
    case "speed":
      return (
        <>
          <div className="absolute top-10 right-3 bg-white text-gray-900 rounded-xl border-[3px] border-red-600 w-14 h-16 flex flex-col items-center justify-center shadow-xl">
            <div className="text-[8px] font-bold text-gray-500">LIMIT</div>
            <div className="text-xl font-black">30</div>
          </div>
          <TopBanner tone="red">
            <div className="font-bold text-sm">38 MPH in a 30</div>
            <div className="text-[10px] text-white/80 italic">"Slow down. This isn't a getaway."</div>
          </TopBanner>
        </>
      );
    case "lanes":
      return (
        <TopBanner>
          <div className="text-[10px] uppercase tracking-wide text-white/60 mb-1">Exit 24B — keep right</div>
          <div className="flex justify-center gap-2">
            {["opacity-30", "opacity-30", "", ""].map((o, i) => (
              <ArrowUpRight key={i} className={`w-7 h-7 ${o}`} style={o ? {} : { color: ORANGE }} strokeWidth={3} />
            ))}
          </div>
        </TopBanner>
      );
    case "return":
      return (
        <Sheet>
          <div className="text-sm font-bold flex items-center gap-2"><RotateCcw className="w-4 h-4" style={{ color: ORANGE }} /> Return to Start</div>
          <div className="text-[11px] text-white/70">One tap. Right back where you began.</div>
          <div className="text-center py-2 rounded-lg font-black text-white text-xs" style={{ backgroundColor: ORANGE }}>TAKE ME BACK</div>
        </Sheet>
      );
    case "wake":
      return (
        <Sheet>
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-full flex items-center justify-center animate-pulse" style={{ backgroundColor: ORANGE }}><Mic className="w-4 h-4 text-white" /></div>
            <div className="flex items-end gap-0.5 h-6">
              {[3, 5, 2, 6, 4, 5, 2, 4, 6, 3].map((h, i) => (
                <div key={i} className="w-1 rounded-full bg-white/70" style={{ height: `${h * 4}px` }} />
              ))}
            </div>
          </div>
          <div className="text-sm font-bold">"Hey Buddy, find me tacos"</div>
          <div className="text-[10px] text-white/70 italic">"On it. Three taco spots ahead — one's actually good."</div>
        </Sheet>
      );
    case "hazards":
      return (
        <TopBanner tone="red">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-6 h-6 flex-shrink-0" />
            <div>
              <div className="font-bold text-sm">Speed trap ahead — 0.3 mi</div>
              <div className="text-[10px] text-white/80 italic">"Cop on the right. Act natural."</div>
            </div>
          </div>
        </TopBanner>
      );
    case "eta":
      return (
        <Sheet>
          <div className="text-sm font-bold flex items-center gap-2"><Share2 className="w-4 h-4 text-green-400" /> ETA shared with Mom</div>
          <div className="bg-white/10 rounded-lg p-2 text-[11px]">Arriving <b>3:42 PM</b> — live location on 🗺️</div>
          <div className="text-[10px] text-white/60">Updates automatically if traffic changes.</div>
        </Sheet>
      );
    case "photos":
      return (
        <Sheet>
          <div className="text-sm font-bold">Joe's Coffee</div>
          <div className="text-[10px] text-white/60">★ 4.6 · Coffee shop · Open until 8 PM</div>
          <div className="flex gap-1.5">
            <div className="flex-1 h-14 rounded-lg bg-gradient-to-br from-amber-700 to-amber-900 flex items-end p-1">
              <span className="text-[8px] font-bold bg-black/60 px-1 rounded">PHOTO</span>
            </div>
            <div className="flex-1 h-14 rounded-lg bg-gradient-to-br from-sky-700 to-slate-800 flex items-end p-1">
              <span className="text-[8px] font-bold bg-black/60 px-1 rounded">STREET VIEW</span>
            </div>
          </div>
        </Sheet>
      );
    case "saved":
      return (
        <Sheet>
          <div className="text-sm font-bold">Saved Places</div>
          <div className="flex gap-1.5 text-[10px] font-bold">
            <div className="flex-1 bg-white/10 rounded-lg p-2 text-center">🏠<div>Home</div></div>
            <div className="flex-1 bg-white/10 rounded-lg p-2 text-center">💼<div>Work</div></div>
            <div className="flex-1 rounded-lg p-2 text-center text-white" style={{ backgroundColor: ORANGE }}>⭐<div>Taco Spot</div></div>
          </div>
        </Sheet>
      );
    case "parking":
      return (
        <>
          <div className="absolute top-1/3 left-1/2 -translate-x-1/2 flex flex-col items-center">
            <div className="w-9 h-9 rounded-full bg-teal-500 border-2 border-white shadow-xl flex items-center justify-center"><Car className="w-5 h-5 text-white" /></div>
          </div>
          <Sheet>
            <div className="text-sm font-bold flex items-center gap-2"><MapPin className="w-4 h-4 text-teal-400" /> Car parked here</div>
            <div className="text-[11px] text-white/70">Saved automatically 12 min ago · 0.2 mi away</div>
          </Sheet>
        </>
      );
    case "arrival":
      return (
        <TopBanner tone="green">
          <div className="font-bold text-sm">You've arrived — it's on your RIGHT</div>
          <div className="text-[10px] text-white/80 italic">"The one with the awning. You're welcome."</div>
        </TopBanner>
      );
    case "offline":
      return (
        <>
          <TopBanner>
            <div className="flex items-center gap-2 text-[11px]"><WifiOff className="w-4 h-4 text-white/70" /> No signal — route still on screen</div>
          </TopBanner>
          <Sheet>
            <div className="text-sm font-bold">Brooklyn Bridge Bicycle Path</div>
            <div className="text-xs text-white/60">Your route isn't going anywhere.</div>
          </Sheet>
        </>
      );
    case "report":
      return (
        <div className="absolute inset-x-3 top-12 bg-gray-950/95 text-white rounded-2xl p-3 shadow-2xl space-y-2">
          <div className="text-center">
            <div className="text-[10px] uppercase tracking-widest text-white/50">Trip Report Card</div>
            <div className="text-3xl font-black" style={{ color: ORANGE }}>B+</div>
          </div>
          <div className="grid grid-cols-2 gap-1.5 text-[10px]">
            <div className="bg-white/10 rounded-lg p-1.5">Wrong turns<div className="font-black text-sm">2</div></div>
            <div className="bg-white/10 rounded-lg p-1.5">Speeding<div className="font-black text-sm">1</div></div>
            <div className="bg-white/10 rounded-lg p-1.5">Hard brakes<div className="font-black text-sm">0</div></div>
            <div className="bg-white/10 rounded-lg p-1.5">Sass received<div className="font-black text-sm">14</div></div>
          </div>
          <div className="text-[10px] text-white/70 italic text-center">"Honestly? Better than expected."</div>
        </div>
      );
    case "cameras":
      return (
        <>
          {[["18%", "30%"], ["34%", "55%"], ["52%", "38%"], ["64%", "62%"], ["28%", "72%"]].map(([t, l], i) => (
            <div key={i} className="absolute w-6 h-6 rounded-full bg-violet-600 border-2 border-white shadow-lg flex items-center justify-center" style={{ top: t, left: l }}>
              <Video className="w-3 h-3 text-white" />
            </div>
          ))}
          <Sheet>
            <div className="text-sm font-bold flex items-center gap-2"><Video className="w-4 h-4 text-violet-400" /> 5 plate readers on this route</div>
            <div className="text-[11px] text-white/70">Known ALPR cameras + driver-reported sightings, live on your map.</div>
          </Sheet>
        </>
      );
  }
}

/* ── Card ────────────────────────────────────────────────────────────────── */

function FeatureCard({ f, active, onClick }: {
  f: Feature; active: boolean; onClick: () => void;
}) {
  return (
    <motion.button
      initial={{ opacity: 0, x: 30 }}
      whileInView={{ opacity: 1, x: 0 }}
      viewport={{ once: true }}
      onClick={onClick}
      aria-pressed={active}
      className={`flex flex-row items-center text-left p-5 bg-card rounded-3xl border shadow-sm hover:shadow-md transition-all cursor-pointer w-full snap-start scroll-mt-1 ${active ? "border-primary ring-2 ring-primary/30 shadow-md" : "border-border"}`}
    >
      <div className={`${f.chip} p-4 rounded-2xl mr-4 flex-shrink-0`}>{f.icon}</div>
      <div className="flex-1">
        <h3 className="font-bold text-lg mb-1 leading-tight flex items-center gap-2 flex-wrap">
          {f.title}
          {f.unique && (
            <span className="text-[10px] font-black uppercase tracking-wider text-white bg-primary rounded-full px-2 py-0.5">
              Only here
            </span>
          )}
        </h3>
        <p className="text-sm text-muted-foreground leading-snug">{f.desc}</p>
      </div>
    </motion.button>
  );
}

/* ── Showcase ────────────────────────────────────────────────────────────── */

export default function FeatureShowcase() {
  const [active, setActive] = useState<FeatureId | null>(null);
  const phoneRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const wizardAudioRef = useRef<HTMLAudioElement | null>(null);
  const [atListEnd, setAtListEnd] = useState(false);

  // Stop audio if the whole showcase unmounts (route change).
  useEffect(() => () => wizardAudioRef.current?.pause(), []);

  // Clicking the active card toggles it off; on stacked (mobile) layouts,
  // bring the phone back into view so the visitor actually sees the preview.
  const select = (id: FeatureId) => {
    // NOTE: keep side effects OUT of the setState updater — React invokes
    // updaters twice in StrictMode, which would instantly undo the toggle.
    const next = active === id ? null : id;
    // Stop any character audio the moment the selection changes — don't wait
    // for the exit animation/unmount.
    wizardAudioRef.current?.pause();
    if (next === "customize") {
      // Create + unlock the audio element inside this click's user activation
      // so the wizard's delayed play() isn't rejected by autoplay policy.
      const a = wizardAudioRef.current ?? new Audio(comedianAudio);
      wizardAudioRef.current = a;
      a.muted = true;
      a.play().then(() => { a.pause(); a.currentTime = 0; a.muted = false; }).catch(() => { a.muted = false; });
    }
    setActive(next);
    if (next !== null && typeof window !== "undefined" && window.innerWidth < 1024) {
      requestAnimationFrame(() => phoneRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }));
    }
  };

  const onListScroll = () => {
    const el = listRef.current;
    if (!el) return;
    setAtListEnd(el.scrollTop + el.clientHeight >= el.scrollHeight - 12);
  };

  return (
    <section className="py-24 bg-background border-t border-border">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <div className="text-center mb-10">
          <h2 className="text-4xl md:text-5xl font-black mb-4">
            Every feature your favorite navigator has.{" "}
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-primary to-secondary">Plus the stuff they'd never dare.</span>
          </h2>
          <p className="text-xl text-muted-foreground max-w-3xl mx-auto">
            Turn-by-turn voice, live traffic, lane guidance, hazard alerts — all the table stakes, nailed. Then the good part: everything marked <span className="font-black text-primary">ONLY HERE</span> is stuff the big navigation apps simply don't do.
          </p>
          <p className="mt-4 inline-block text-sm font-bold text-primary bg-primary/10 rounded-full px-4 py-1.5">
            👉 Tap any feature to see it on the phone
          </p>
        </div>

        <div className="flex flex-col lg:flex-row gap-8 lg:gap-14 items-center lg:items-start justify-center">
          {/* PHONE */}
          <div className="flex-shrink-0 flex flex-col gap-4 items-center order-first w-full lg:w-[340px]">
            <div className="lg:sticky lg:top-24 w-full">
              <motion.div
                ref={phoneRef}
                initial={{ y: 30, opacity: 0 }}
                whileInView={{ y: 0, opacity: 1 }}
                viewport={{ once: true }}
                className="relative border-[8px] border-gray-900 rounded-[2.5rem] md:rounded-[3rem] shadow-2xl overflow-hidden bg-gray-900 w-full max-w-[280px] md:max-w-[320px] mx-auto"
              >
                {/* Notch/Island simulation */}
                <div className="absolute top-0 inset-x-0 h-6 flex justify-center z-20">
                  <div className="w-1/3 h-full bg-gray-900 rounded-b-xl"></div>
                </div>
                <img src={mapScreenshot} alt="Shotgun Navigator App Map Interface" className="w-full h-auto rounded-[2rem] object-cover" />
                {/* Dim base screenshot's own sheet when simulating a feature */}
                <AnimatePresence mode="wait">
                  {active && (
                    <motion.div
                      key={active}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.2 }}
                      className="absolute inset-0 rounded-[2rem] overflow-hidden"
                    >
                      <div className="absolute inset-0 bg-black/20" />
                      <ScreenFor id={active} wizardAudio={wizardAudioRef.current} />
                    </motion.div>
                  )}
                </AnimatePresence>
              </motion.div>
              <div aria-live="polite" className="text-center mt-3 text-xs text-muted-foreground min-h-4">
                {active ? FEATURES.find((f) => f.id === active)?.title : "This is the real app. Go ahead, tap something."}
              </div>
            </div>
          </div>

          {/* SCROLLABLE FEATURE LIST — shows ~4 cards at a time */}
          <div className="relative w-full max-w-md lg:max-w-lg">
            <div
              ref={listRef}
              onScroll={onListScroll}
              className="flex flex-col gap-4 overflow-y-auto snap-y snap-mandatory pr-2 max-h-[32rem] lg:max-h-[34rem] scroll-smooth [scrollbar-width:thin]"
              aria-label="Feature list — scroll for more"
            >
              <div className="text-xs font-black uppercase tracking-widest text-primary snap-start">
                Only in Shotgun
              </div>
              {FEATURES.filter((f) => f.unique).map((f) => (
                <FeatureCard key={f.id} f={f} active={active === f.id} onClick={() => select(f.id)} />
              ))}
              <div className="text-xs font-black uppercase tracking-widest text-muted-foreground pt-2 snap-start">
                Everything your favorite navigator has
              </div>
              {FEATURES.filter((f) => !f.unique).map((f) => (
                <FeatureCard key={f.id} f={f} active={active === f.id} onClick={() => select(f.id)} />
              ))}
            </div>
            {/* bottom fade + scroll hint */}
            {!atListEnd && (
              <>
                <div className="pointer-events-none absolute bottom-0 inset-x-0 h-16 bg-gradient-to-t from-background to-transparent" />
                <div className="pointer-events-none absolute -bottom-7 inset-x-0 flex justify-center">
                  <span className="flex items-center gap-1 text-xs font-bold text-muted-foreground">
                    <ChevronDown className="w-4 h-4 animate-bounce" /> Scroll for more features
                  </span>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
