import React, { useState } from 'react';
import { useAppStore } from '@/lib/store';
import { Button } from '@/components/ui/button';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { AlertTriangle, Navigation } from 'lucide-react';

export function Gate() {
  const setAgreedToTerms = useAppStore((state) => state.setAgreedToTerms);
  const rageLevel = useAppStore((state) => state.rageLevel);
  const setRageLevel = useAppStore((state) => state.setRageLevel);
  const voice = useAppStore((state) => state.voice);
  const setVoice = useAppStore((state) => state.setVoice);

  const voices = ['alloy', 'ash', 'ballad', 'coral', 'sage', 'verse'];

  return (
    <div className="min-h-[100dvh] flex flex-col items-center justify-center p-6 bg-background relative overflow-hidden">
      {/* Decorative noise/texture could go here */}
      
      <div className="max-w-md w-full space-y-8 animate-in fade-in slide-in-from-bottom-8 duration-700">
        
        <div className="text-center space-y-4">
          <div className="mx-auto w-16 h-16 bg-primary flex items-center justify-center mb-6 shadow-[8px_8px_0px_0px_rgba(255,69,0,0.3)]">
            <Navigation className="w-8 h-8 text-primary-foreground" />
          </div>
          <h1 className="text-4xl md:text-5xl font-display font-black tracking-tight uppercase text-primary">
            SHOTGUN NAVIGATOR
          </h1>
          <p className="text-muted-foreground text-lg uppercase tracking-widest font-semibold">
            World-class navigation. A co-pilot with personality.
          </p>
        </div>

        <div className="bg-card border-2 border-border p-6 shadow-[8px_8px_0px_0px_rgba(255,255,255,0.05)]">
          <div className="flex items-start gap-4 mb-6">
            <AlertTriangle className="w-6 h-6 text-primary shrink-0 mt-1" />
            <div className="space-y-2">
              <h2 className="text-xl font-bold font-display uppercase tracking-wide">Heads Up: Your Co-Pilot Has Opinions</h2>
              <p className="text-sm text-muted-foreground leading-relaxed">
                You get genuinely accurate turn-by-turn directions — delivered by a co-pilot with real personality. Pick how much attitude you can handle. Higher levels include strong language.
              </p>
            </div>
          </div>

          <div className="space-y-6">
            <div className="space-y-4">
              <Label className="text-xs uppercase tracking-widest text-muted-foreground font-bold">Select Attitude Level</Label>
              <RadioGroup 
                value={rageLevel.toString()} 
                onValueChange={(val) => setRageLevel(parseInt(val) as any)}
                className="grid gap-3"
              >
                <div className="flex items-center space-x-3 border border-border p-3 cursor-pointer hover:bg-muted/50 transition-colors has-[:checked]:border-primary has-[:checked]:bg-primary/10">
                  <RadioGroupItem value="1" id="r1" />
                  <Label htmlFor="r1" className="cursor-pointer flex-1">
                    <div className="font-bold text-base">Level 1: Mild</div>
                    <div className="text-xs text-muted-foreground font-normal">Playful jabs. Disappointed-parent energy.</div>
                  </Label>
                </div>
                <div className="flex items-center space-x-3 border border-border p-3 cursor-pointer hover:bg-muted/50 transition-colors has-[:checked]:border-primary has-[:checked]:bg-primary/10">
                  <RadioGroupItem value="2" id="r2" />
                  <Label htmlFor="r2" className="cursor-pointer flex-1">
                    <div className="font-bold text-base">Level 2: Sassy</div>
                    <div className="text-xs text-muted-foreground font-normal">Sharper roasts. Some real swearing.</div>
                  </Label>
                </div>
                <div className="flex items-center space-x-3 border border-border p-3 cursor-pointer hover:bg-muted/50 transition-colors has-[:checked]:border-primary has-[:checked]:bg-primary/10">
                  <RadioGroupItem value="3" id="r3" />
                  <Label htmlFor="r3" className="cursor-pointer flex-1">
                    <div className="font-bold text-base text-primary">Level 3: Unhinged</div>
                    <div className="text-xs text-muted-foreground font-normal">Maximum attitude. No filter. 18+ language.</div>
                  </Label>
                </div>
              </RadioGroup>
            </div>

            <div className="space-y-3">
              <Label className="text-xs uppercase tracking-widest text-muted-foreground font-bold">Select Voice</Label>
              <Select value={voice} onValueChange={setVoice}>
                <SelectTrigger className="w-full h-12 bg-background border-border rounded-none focus:ring-primary">
                  <SelectValue placeholder="Select a voice" />
                </SelectTrigger>
                <SelectContent className="rounded-none border-border">
                  {voices.map(v => (
                    <SelectItem key={v} value={v} className="capitalize rounded-none focus:bg-primary/20">
                      {v}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>

        <Button 
          onClick={() => setAgreedToTerms(true)}
          className="w-full h-14 text-lg font-bold font-display uppercase tracking-widest rounded-none bg-primary hover:bg-primary/90 text-primary-foreground shadow-[8px_8px_0px_0px_rgba(255,255,255,0.1)] hover:translate-y-[2px] hover:translate-x-[2px] hover:shadow-[6px_6px_0px_0px_rgba(255,255,255,0.1)] transition-all"
        >
          Ride Shotgun — Let's Go
        </Button>
        
      </div>
    </div>
  );
}
