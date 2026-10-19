import React, { useState, useEffect, useRef } from 'react';
import { useAppStore } from '@/lib/store';
import { useVoiceRecorder, useAudioPlayback } from '@workspace/integrations-openai-ai-react';
import { useGenerateRageQuip } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Mic, MicOff, Send, Volume2, VolumeX, MessageSquare } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { NavigationEvent, RageLevel, getFallbackQuip, isCensoredOrRefusal } from '@/lib/insults';
import { createSpeechQueue, SPEECH_TTL_BY_RAGE_LEVEL, type SpeechQueueHandle } from '@/lib/speechQueue';

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

const blobToBase64 = (blob: Blob): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result.split(',')[1]);
      } else {
        reject(new Error("Failed to read audio"));
      }
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
};

export function ChatPanel({ currentEvent, context, levelOverride, damageReport }: { currentEvent: NavigationEvent, context: string, levelOverride?: RageLevel, damageReport?: string | null }) {
  const { rageLevel, voice, voiceEnabled, setVoiceEnabled } = useAppStore();
  const effectiveLevel = levelOverride ?? rageLevel;
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  const recorder = useVoiceRecorder();
  const playback = useAudioPlayback(`${import.meta.env.BASE_URL}audio-playback-worklet.js`);
  
  const generateQuip = useGenerateRageQuip();

  // Speech queue — lines are spoken in order; a new line never cuts off the current one.
  // speakLineNowRef always points at the latest speakLineNow so the queue closure
  // never captures a stale version of playback/voice.
  const speakLineNowRef = useRef<(text: string, fallbackText?: string) => Promise<boolean>>(null!);
  // effectiveLevelRef mirrors effectiveLevel so the queue's TTL getter reads
  // the live rage level at dequeue time (calm → 30s, normal → 15s, rage → 8s).
  const effectiveLevelRef = useRef<RageLevel>(effectiveLevel);
  effectiveLevelRef.current = effectiveLevel;
  // The active TTS stream must be cancelled alongside its audio playback.
  // Keeping this in a ref lets the queue's long-lived clear callback always
  // target the request that is currently in flight.
  const activeSpeechAbortRef = useRef<AbortController | null>(null);
  // Voice replies keep reading their response after this render's event handler
  // has started. Read mute state through a ref so later chunks cannot use the
  // stale value captured when recording stopped.
  const voiceEnabledRef = useRef(voiceEnabled);
  voiceEnabledRef.current = voiceEnabled;
  const queueRef = useRef<SpeechQueueHandle>(
    createSpeechQueue(
      (text, fallbackText) => speakLineNowRef.current(text, fallbackText),
      () => SPEECH_TTL_BY_RAGE_LEVEL[effectiveLevelRef.current],
      () => activeSpeechAbortRef.current?.abort(),
    )
  );
  
  useEffect(() => {
    let mounted = true;
    const fetchQuip = async () => {
      const fallback = getFallbackQuip(currentEvent, effectiveLevel);
      setMessages(prev => [...prev, { role: 'assistant', content: fallback }]);
      
      try {
        const res = await generateQuip.mutateAsync({
          data: {
            event: currentEvent,
            rageLevel: effectiveLevel,
            context
          }
        });
        if (mounted && res?.text && !isCensoredOrRefusal(res.text)) {
          setMessages(prev => {
            const newM = [...prev];
            newM[newM.length - 1] = { role: 'assistant', content: res.text };
            return newM;
          });
          
          if (voiceEnabled) {
            speakLine(res.text, fallback);
          }
        } else if (mounted) {
          // AI sanitized or refused the line — keep (and speak) the canned one.
          if (voiceEnabled) {
            speakLine(fallback);
          }
        }
      } catch (err) {
        console.error("Failed to fetch quip, keeping fallback", err);
        if (mounted && voiceEnabled) {
          speakLine(fallback);
        }
      }
    };
    fetchQuip();
    return () => { mounted = false; };
  }, [currentEvent, context, effectiveLevel]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  // Cut off in-flight audio immediately when the driver mutes mid-sentence.
  // voiceEnabled is also checked before speakLine is called, but without this
  // the audio worklet keeps streaming until the current chunk finishes.
  useEffect(() => {
    if (!voiceEnabled) {
      queueRef.current.clearSpeech();
      playback.clear();
    }
  }, [voiceEnabled]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Internal: stream one line to the audio worklet and await completion.
   * Never clears existing playback — the queue ensures only one line plays at a time.
   */
  const speakLineNow = async (text: string, fallbackText?: string): Promise<boolean> => {
    let gotAudio = false;
    const abortController = new AbortController();
    activeSpeechAbortRef.current = abortController;
    try {
      await playback.init();

      const res = await fetch(`${import.meta.env.BASE_URL}api/openai/rage/speak`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, voice }),
        signal: abortController.signal,
      });

      if (res.ok && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();

        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            playback.signalComplete();
            break;
          }

          const chunk = decoder.decode(value, { stream: true });
          const lines = chunk.split('\n');
          for (const line of lines) {
            if (line.startsWith('data: ')) {
              const dataStr = line.slice(6).trim();
              if (dataStr === '[DONE]') continue;
              try {
                const data = JSON.parse(dataStr);
                if (data.done) {
                  playback.signalComplete();
                  break;
                }
                if (data.type === 'audio' && data.data) {
                  gotAudio = true;
                  playback.pushAudio(data.data);
                }
              } catch(e) {}
            }
          }
        }
      }
    } catch (e) {
      // clearSpeech intentionally aborts the stream when muted or interrupted.
      // Do not retry with fallback text after that explicit cancellation.
      if (!abortController.signal.aborted) {
        console.error(e);
      }
    } finally {
      if (activeSpeechAbortRef.current === abortController) {
        activeSpeechAbortRef.current = null;
      }
    }

    if (!abortController.signal.aborted && !gotAudio && fallbackText && fallbackText !== text) {
      return speakLineNow(fallbackText);
    }
    return gotAudio;
  };

  // Keep the ref pointing at the latest closure so the queue always sees
  // the current playback/voice values even after re-renders.
  speakLineNowRef.current = speakLineNow;

  /**
   * Enqueue a line for TTS. Lines play in arrival order; a new navigator
   * jab never cuts off the current one.  The queue is capped at MAX_QUEUED
   * pending items so stale insults don't pile up during a rapid burst.
   */
  const speakLine = (text: string, fallbackText?: string) => {
    queueRef.current.speakLine(text, fallbackText);
  };

  /**
   * Clear the speech queue and stop current playback immediately.
   * Used when the user actively sends a message so their reply takes priority.
   */
  const clearSpeech = () => {
    queueRef.current.clearSpeech();
    playback.clear();
  };

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputText.trim()) return;
    
    const userMsg = inputText;
    setInputText('');
    setMessages(prev => [...prev, { role: 'user', content: userMsg }]);
    setIsTyping(true);

    // User is replying — clear any queued navigator jabs so their response plays next.
    clearSpeech();

    try {
      const res = await fetch(`${import.meta.env.BASE_URL}api/openai/rage/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: userMsg,
          rageLevel,
          context,
          history: messages.slice(-5)
        })
      });
      
      if (!res.ok || !res.body) throw new Error("API error");
      
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let assistantMsg = "";
      
      setMessages(prev => [...prev, { role: 'assistant', content: '' }]);
      
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value, { stream: true });
        const lines = chunk.split('\n').filter(l => l.trim().startsWith('data: '));
        for (const line of lines) {
          const dataStr = line.slice(6).trim();
          if (dataStr === '[DONE]') continue;
          try {
            const data = JSON.parse(dataStr);
            if (data.done) break;
            if (data.content) {
              assistantMsg += data.content;
              setMessages(prev => {
                const newM = [...prev];
                newM[newM.length - 1].content = assistantMsg;
                return newM;
              });
            }
          } catch(e) {}
        }
      }
      
      if (isCensoredOrRefusal(assistantMsg)) {
        // AI sanitized or refused — swap in a canned line so it's seamless.
        assistantMsg = getFallbackQuip(currentEvent, rageLevel);
        setMessages(prev => {
          const newM = [...prev];
          newM[newM.length - 1].content = assistantMsg;
          return newM;
        });
      }

      if (voiceEnabled && assistantMsg) {
        speakLine(assistantMsg, getFallbackQuip(currentEvent, rageLevel));
      }
      
    } catch (err) {
      console.error(err);
      setMessages(prev => [...prev, { role: 'assistant', content: getFallbackQuip('idle', rageLevel) }]);
    } finally {
      setIsTyping(false);
    }
  };

  const handleVoiceToggle = async () => {
    if (recorder.state === "recording") {
      const blob = await recorder.stopRecording();
      setMessages(prev => [...prev, { role: 'user', content: '🎤 (Voice message)' }]);
      setIsTyping(true);

      // User is replying via voice — clear any queued navigator jabs immediately.
      clearSpeech();

      try {
        await playback.init();
        
        const b64 = await blobToBase64(blob);
        
        const res = await fetch(`${import.meta.env.BASE_URL}api/openai/rage/voice-messages`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            audio: b64,
            rageLevel,
            voice,
            context,
            history: messages.slice(-5)
          })
        });
        
        if (!res.ok || !res.body) throw new Error("Failed to process voice");
        
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let assistantMsg = "";
        
        setMessages(prev => [...prev, { role: 'assistant', content: '' }]);
        
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            playback.signalComplete();
            break;
          }
          
          const chunk = decoder.decode(value, { stream: true });
          const lines = chunk.split('\n');
          for (const line of lines) {
            if (line.trim().startsWith('data: ')) {
              const dataStr = line.slice(6).trim();
              if (dataStr === '[DONE]') continue;
              try {
                const data = JSON.parse(dataStr);
                if (data.done) {
                  playback.signalComplete();
                  break;
                }
                if (data.type === 'transcript') {
                  assistantMsg += data.data;
                  setMessages(prev => {
                    const newM = [...prev];
                    newM[newM.length - 1].content = assistantMsg;
                    return newM;
                  });
                } else if (data.type === 'audio' && data.data && voiceEnabledRef.current) {
                  playback.pushAudio(data.data);
                } else if (data.type === 'user_transcript') {
                  // Replace the "🎤 (Voice message)" with actual transcript
                  setMessages(prev => {
                    const newM = [...prev];
                    const userMsgIdx = newM.findLastIndex(m => m.role === 'user');
                    if (userMsgIdx >= 0) {
                      newM[userMsgIdx].content = data.data;
                    }
                    return newM;
                  });
                }
              } catch(e) {}
            }
          }
        }

        if (isCensoredOrRefusal(assistantMsg)) {
          // Model sanitized/refused the spoken reply — swap in a canned line
          // and voice it through the verbatim TTS route instead.
          const fallback = getFallbackQuip(currentEvent, effectiveLevel);
          setMessages(prev => {
            const newM = [...prev];
            newM[newM.length - 1].content = fallback;
            return newM;
          });
          if (voiceEnabledRef.current) {
            speakLine(fallback);
          }
        }
      } catch (e) {
        console.error(e);
        const fallback = getFallbackQuip('idle', rageLevel);
        setMessages(prev => [...prev, { role: 'assistant', content: fallback }]);
        if (voiceEnabledRef.current) {
          speakLine(fallback);
        }
      } finally {
        setIsTyping(false);
      }
    } else {
      await recorder.startRecording();
    }
  };

  return (
    <div className="flex flex-col h-full bg-card border-l border-border shadow-[-8px_0px_0px_0px_rgba(0,0,0,0.5)]">
      <div className="p-4 border-b border-border flex justify-between items-center bg-background shrink-0">
        <div className="flex items-center gap-2 text-primary">
          <MessageSquare className="w-5 h-5" />
          <h2 className="font-display font-bold uppercase tracking-widest text-sm">Navigator</h2>
        </div>
        <Button 
          variant="ghost" 
          size="icon" 
          onClick={() => {
            const nextVoiceEnabled = !voiceEnabledRef.current;
            voiceEnabledRef.current = nextVoiceEnabled;
            setVoiceEnabled(nextVoiceEnabled);
          }}
          className={`rounded-none hover:bg-muted ${voiceEnabled ? 'text-primary' : 'text-muted-foreground'}`}
          title={voiceEnabled ? "Mute navigator" : "Unmute navigator"}
        >
          {voiceEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
        </Button>
      </div>

      <div className="flex-1 overflow-hidden relative">
        <div className="absolute inset-0 overflow-y-auto p-4 space-y-4" ref={scrollRef}>
          {messages.map((m, i) => (
            <div key={i} className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
              <div className="text-[10px] text-muted-foreground font-bold uppercase tracking-wider mb-1 px-1">
                {m.role === 'user' ? 'You' : 'Navigator'}
              </div>
              <div className={`px-4 py-3 max-w-[85%] text-sm ${
                m.role === 'user' 
                  ? 'bg-secondary text-secondary-foreground' 
                  : 'bg-primary text-primary-foreground font-medium shadow-[4px_4px_0px_0px_rgba(255,255,255,0.1)]'
              }`}>
                {m.content}
              </div>
            </div>
          ))}
          {isTyping && (
            <div className="flex flex-col items-start animate-pulse">
              <div className="text-[10px] text-muted-foreground font-bold uppercase tracking-wider mb-1 px-1">Navigator</div>
              <div className="px-4 py-3 bg-muted text-muted-foreground text-sm italic">
                Thinking of insults...
              </div>
            </div>
          )}
          {damageReport && currentEvent === 'arrival' && (
            <div className="mt-2 border border-destructive bg-destructive/10 p-3 shadow-[4px_4px_0px_0px_rgba(255,69,0,0.4)]">
              <div className="text-[10px] font-black uppercase tracking-widest text-destructive mb-1">💥 Damage Report</div>
              <div className="text-sm font-bold text-foreground">{damageReport}</div>
            </div>
          )}
        </div>
      </div>

      <div className="p-4 border-t border-border bg-background shrink-0">
        <form onSubmit={handleSendText} className="flex gap-2">
          <Input 
            value={inputText}
            onChange={e => setInputText(e.target.value)}
            placeholder="Argue back..."
            className="flex-1 rounded-none border-border focus-visible:ring-primary focus-visible:border-primary bg-input"
            disabled={recorder.state === 'recording' || playback.state === 'playing'}
          />
          <Button 
            type="submit" 
            size="icon" 
            variant="default"
            className="rounded-none bg-primary text-primary-foreground hover:bg-primary/90 shrink-0"
            disabled={!inputText.trim() || recorder.state === 'recording'}
          >
            <Send className="w-4 h-4" />
          </Button>
          <Button 
            type="button" 
            size="icon" 
            onClick={handleVoiceToggle}
            className={`rounded-none shrink-0 border-2 transition-all ${
              recorder.state === 'recording' 
                ? 'bg-destructive border-destructive text-destructive-foreground animate-pulse' 
                : playback.state === 'playing'
                  ? 'bg-primary border-primary text-primary-foreground'
                  : 'bg-card border-border text-foreground hover:bg-muted'
            }`}
          >
            {recorder.state === 'recording' ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </Button>
        </form>
      </div>
    </div>
  );
}
