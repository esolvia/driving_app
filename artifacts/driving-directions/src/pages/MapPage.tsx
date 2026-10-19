import React, { useState, useEffect, useRef } from 'react';
import { useAppStore } from '@/lib/store';
import { Gate } from '@/components/Gate';
import { ChatPanel } from '@/components/ChatPanel';
import { searchLocation, getRoute, LocationPoint, RouteData, formatDistance, formatDuration } from '@/lib/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { MapPin, Navigation, Crosshair, ArrowLeftRight, Settings, Play, SquareSquare, Target } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Label } from '@/components/ui/label';
import { NavigationEvent, RageLevel, DriveGrudges, escalateRage, getNextIdleDelayMs, getIdleFlavor, buildGrudgeContext, buildArrivalGrudgeSummary, resetDriveForStart, recordMissedTurn, applyDestinationToGrudges } from '@/lib/insults';

// We dynamically import MapContainer and related components to avoid SSR/build issues 
// but in Vite client-side it's fine to do direct imports.
import { MapContainer, TileLayer, Marker, Popup, Polyline, useMap } from 'react-leaflet';
import L from 'leaflet';

const customIcon = new L.DivIcon({
  className: 'custom-marker',
  html: `<div style="background-color: hsl(11 100% 50%); width: 16px; height: 16px; border-radius: 50%; border: 3px solid #000; box-shadow: 0 0 10px rgba(255,69,0,0.8);"></div>`,
  iconSize: [16, 16],
  iconAnchor: [8, 8]
});

const LocationSearch = ({ 
  placeholder, 
  value, 
  onChange, 
  onSelect 
}: { 
  placeholder: string; 
  value: string; 
  onChange: (val: string) => void; 
  onSelect: (loc: LocationPoint) => void 
}) => {
  const [results, setResults] = useState<LocationPoint[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const debounceRef = useRef<any>(null);

  useEffect(() => {
    if (!value) {
      setResults([]);
      return;
    }
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      const res = await searchLocation(value);
      setResults(res);
      setIsOpen(res.length > 0);
    }, 400);
  }, [value]);

  return (
    <div className="relative">
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => { if (results.length > 0) setIsOpen(true) }}
        placeholder={placeholder}
        className="rounded-none border-border bg-input h-12 focus-visible:ring-primary focus-visible:border-primary"
      />
      {isOpen && results.length > 0 && (
        <div className="absolute top-full left-0 right-0 mt-1 bg-card border border-border shadow-[4px_4px_0px_0px_rgba(0,0,0,0.5)] z-50">
          <ScrollArea className="max-h-60">
            {results.map((loc, i) => (
              <div 
                key={i} 
                className="p-3 border-b border-border hover:bg-muted cursor-pointer text-sm"
                onClick={() => {
                  onSelect(loc);
                  setIsOpen(false);
                  onChange(loc.name);
                }}
              >
                {loc.name}
              </div>
            ))}
          </ScrollArea>
        </div>
      )}
    </div>
  );
};

const AutoFitBounds = ({ bounds }: { bounds: L.LatLngBoundsExpression | null }) => {
  const map = useMap();
  useEffect(() => {
    if (bounds) {
      map.fitBounds(bounds, { padding: [50, 50] });
    }
  }, [bounds, map]);
  return null;
};

export default function MapPage() {
  const { agreedToTerms, rageLevel, setRageLevel, voice, setVoice } = useAppStore();

  const [startQuery, setStartQuery] = useState('');
  const [endQuery, setEndQuery] = useState('');
  const [startPoint, setStartPoint] = useState<LocationPoint | null>(null);
  const [endPoint, setEndPoint] = useState<LocationPoint | null>(null);
  const [route, setRoute] = useState<RouteData | null>(null);
  const [loadingRoute, setLoadingRoute] = useState(false);
  const [navEvent, setNavEvent] = useState<{ type: NavigationEvent; context: string; levelOverride?: RageLevel }>({ type: 'greeting', context: '' });

  // Simulation
  const [isSimulating, setIsSimulating] = useState(false);
  const [simStepIdx, setSimStepIdx] = useState(0);
  const driveStartRef = useRef<number>(0);

  // Per-drive grudge tally — resets when a new drive starts
  const [driveGrudges, setDriveGrudges] = useState<DriveGrudges>({ wrongTurns: 0, reroutes: 0, fastFood: false });
  const driveGrudgesRef = useRef<DriveGrudges>(driveGrudges);
  useEffect(() => { driveGrudgesRef.current = driveGrudges; }, [driveGrudges]);

  // Damage report shown in chat panel at trip end (null = no active report)
  const [damageReport, setDamageReport] = useState<string | null>(null);

  const handleSwap = () => {
    setStartQuery(endQuery);
    setEndQuery(startQuery);
    const tempPoint = startPoint;
    setStartPoint(endPoint);
    setEndPoint(tempPoint);
  };

  const useCurrentLocation = () => {
    if (!navigator.geolocation) {
      setNavEvent({ type: 'geolocation_denied', context: 'Browser unsupported' });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const point = {
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          name: "Current Location"
        };
        setStartPoint(point);
        setStartQuery("Current Location");
      },
      () => {
        setNavEvent({ type: 'geolocation_denied', context: 'User denied' });
      }
    );
  };

  useEffect(() => {
    if (startPoint && endPoint) {
      calculateRoute(startPoint, endPoint);
    }
  }, [startPoint, endPoint]);

  const calculateRoute = async (s: LocationPoint, e: LocationPoint) => {
    setLoadingRoute(true);
    setRoute(null);
    setIsSimulating(false);
    
    // Record fast-food destination in grudges so future idle jabs can mock it
    const nextGrudges = applyDestinationToGrudges(driveGrudgesRef.current, e.name);
    driveGrudgesRef.current = nextGrudges;
    setDriveGrudges(nextGrudges);
    const isFastFood = nextGrudges.fastFood;

    const r = await getRoute(s, e);
    setLoadingRoute(false);
    
    if (r) {
      setRoute(r);
      const contextStr = `${formatDistance(r.distance)}, ${formatDuration(r.duration)} to ${e.name}`;
      if (isFastFood) {
        setNavEvent({ type: 'destination_fastfood', context: contextStr });
      } else {
        setNavEvent({ type: 'route_found', context: contextStr });
      }
    } else {
      setNavEvent({ type: 'no_route_found', context: `To ${e.name}` });
    }
  };

  const startSimulation = () => {
    if (!route || route.steps.length === 0) return;
    driveStartRef.current = Date.now();
    // Grudges reset with every new drive (counters zeroed, fastFood flag preserved)
    const freshGrudges = resetDriveForStart(driveGrudgesRef.current, setDamageReport);
    setDriveGrudges(freshGrudges);
    driveGrudgesRef.current = freshGrudges;
    setIsSimulating(true);
    setSimStepIdx(0);
  };

  // Spontaneous mid-drive jabs on a randomized timer that gets more frequent
  // (and more furious) the longer the drive runs.
  useEffect(() => {
    if (!isSimulating) return;

    let cancelled = false;
    let timeout: ReturnType<typeof setTimeout>;

    const scheduleNext = () => {
      const elapsed = Date.now() - driveStartRef.current;
      timeout = setTimeout(() => {
        if (cancelled) return;
        const elapsedNow = Date.now() - driveStartRef.current;
        const minutes = Math.max(1, Math.round(elapsedNow / 60_000));
        const grudges = driveGrudgesRef.current;
        const grudgeCtx = buildGrudgeContext(grudges);
        const flavorPrompt = getIdleFlavor(grudges);
        setNavEvent({
          type: 'idle',
          context: `Mid-drive, ${minutes} minute(s) into the trip. ${flavorPrompt}${grudgeCtx ? ` ${grudgeCtx}` : ''} (jab #${Date.now()})`,
          levelOverride: escalateRage(rageLevel, elapsedNow),
        });
        scheduleNext();
      }, getNextIdleDelayMs(elapsed));
    };

    scheduleNext();
    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, [isSimulating, rageLevel]);

  // Simulating drive step by step every few seconds
  useEffect(() => {
    if (!isSimulating || !route) return;
    
    const interval = setInterval(() => {
      setSimStepIdx(prev => {
        const next = prev + 1;
        if (next >= route.steps.length) {
          setIsSimulating(false);
          const grudges = driveGrudgesRef.current;
          const grudgeSummary = buildArrivalGrudgeSummary(grudges);
          const grudgeCtx = buildGrudgeContext(grudges);
          const arrivalContext = grudgeSummary
            ? `Arrived at destination. ${grudgeCtx} Give the driver a grudge-packed farewell recap mentioning ${grudgeSummary}.`
            : 'Arrived at destination';
          setDamageReport(grudgeSummary || null);
          setNavEvent({ type: 'arrival', context: arrivalContext });
          return prev;
        }
        // Emit instruction if there's a significant turn
        const step = route.steps[next];
        if (step.distance > 0 && Math.random() > 0.5) { // Randomly insult during turns
          // Occasional wrong turn simulate
          if (Math.random() > 0.8) {
            // Compute next grudge atomically — every missed turn also triggers a reroute
            const nextGrudges = recordMissedTurn(driveGrudgesRef.current);
            driveGrudgesRef.current = nextGrudges;
            setDriveGrudges(nextGrudges);
            const grudgeCtx = buildGrudgeContext(nextGrudges);
            setNavEvent({ type: 'wrong_turn', context: `Missed turn: ${step.instruction}${grudgeCtx ? ` ${grudgeCtx}` : ''}` });
          } else {
             setNavEvent({ type: 'idle', context: `Upcoming: ${step.instruction}` });
          }
        }
        return next;
      });
    }, 4000); // Next step every 4s for demo purposes

    return () => clearInterval(interval);
  }, [isSimulating, route]);

  if (!agreedToTerms) {
    return <Gate />;
  }

  const currentMarkerPos = isSimulating && route 
    ? route.steps[simStepIdx].location 
    : startPoint ? [startPoint.lat, startPoint.lon] as [number, number] : null;

  return (
    <div className="h-[100dvh] w-full flex flex-col md:flex-row bg-background text-foreground overflow-hidden">
      
      {/* LEFT SIDEBAR - MAP CONTROLS & ROUTE */}
      <div className="w-full md:w-[400px] lg:w-[450px] flex flex-col border-r border-border bg-card shrink-0 h-[50vh] md:h-full z-20 shadow-[8px_0px_0px_0px_rgba(0,0,0,0.5)]">
        
        <div className="p-4 border-b border-border bg-background space-y-4">
          <div className="flex items-center justify-between">
            <h1 className="text-xl font-display font-black uppercase tracking-widest text-primary flex items-center gap-2">
              <Crosshair className="w-5 h-5" /> Shotgun Navigator
            </h1>
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="ghost" size="icon" className="rounded-none hover:bg-muted">
                  <Settings className="w-5 h-5" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-64 rounded-none border-border bg-card p-4 space-y-4">
                <h3 className="font-display font-bold uppercase tracking-widest text-sm text-primary mb-2">Settings</h3>
                <div className="space-y-2">
                  <Label className="text-xs uppercase font-bold text-muted-foreground">Attitude Level</Label>
                  <Select value={rageLevel.toString()} onValueChange={(v) => setRageLevel(parseInt(v) as any)}>
                    <SelectTrigger className="rounded-none border-border">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="rounded-none border-border">
                      <SelectItem value="1">Level 1: Mild</SelectItem>
                      <SelectItem value="2">Level 2: Sassy</SelectItem>
                      <SelectItem value="3">Level 3: Unhinged</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label className="text-xs uppercase font-bold text-muted-foreground">Voice</Label>
                  <Select value={voice} onValueChange={setVoice}>
                    <SelectTrigger className="rounded-none border-border">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="rounded-none border-border">
                      {['alloy', 'ash', 'ballad', 'coral', 'sage', 'verse'].map(v => (
                        <SelectItem key={v} value={v} className="capitalize rounded-none">{v}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </PopoverContent>
            </Popover>
          </div>

          <div className="flex relative">
            <div className="flex flex-col gap-2 flex-1 relative z-10">
              <div className="flex items-center gap-2">
                <Button 
                  variant="outline" 
                  size="icon" 
                  onClick={useCurrentLocation}
                  className="rounded-none shrink-0 border-border hover:bg-primary/20 hover:text-primary hover:border-primary"
                  title="Use Current Location"
                >
                  <Navigation className="w-4 h-4" />
                </Button>
                <div className="flex-1">
                  <LocationSearch 
                    placeholder="Where are you? (Start)" 
                    value={startQuery}
                    onChange={setStartQuery}
                    onSelect={setStartPoint}
                  />
                </div>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-10 flex justify-center text-muted-foreground shrink-0">
                  <Target className="w-4 h-4" />
                </div>
                <div className="flex-1">
                  <LocationSearch 
                    placeholder="Where to? (Destination)" 
                    value={endQuery}
                    onChange={setEndQuery}
                    onSelect={setEndPoint}
                  />
                </div>
              </div>
            </div>
            
            <div className="absolute right-0 top-1/2 -translate-y-1/2 -mr-3 z-20">
              <Button 
                variant="default" 
                size="icon" 
                onClick={handleSwap}
                className="rounded-full w-8 h-8 bg-card border border-border text-foreground hover:bg-muted shadow-[2px_2px_0px_0px_rgba(255,69,0,0.5)]"
              >
                <ArrowLeftRight className="w-4 h-4 rotate-90" />
              </Button>
            </div>
          </div>
        </div>

        <ScrollArea className="flex-1">
          {loadingRoute && (
            <div className="p-8 text-center text-muted-foreground animate-pulse font-display tracking-widest uppercase text-sm">
              Calculating a route for your dumb ass...
            </div>
          )}

          {route && !loadingRoute && (
            <div className="p-4 space-y-6">
              <div className="bg-muted border border-border p-4 flex justify-between items-center">
                <div>
                  <div className="text-2xl font-black font-display text-primary">{formatDuration(route.duration)}</div>
                  <div className="text-sm text-muted-foreground font-bold tracking-widest uppercase">{formatDistance(route.distance)}</div>
                </div>
                <Button 
                  onClick={isSimulating ? () => setIsSimulating(false) : startSimulation}
                  className={`rounded-none font-bold uppercase tracking-widest ${isSimulating ? 'bg-destructive text-destructive-foreground hover:bg-destructive/90' : 'bg-primary text-primary-foreground hover:bg-primary/90'} shadow-[4px_4px_0px_0px_rgba(255,255,255,0.1)]`}
                >
                  {isSimulating ? <SquareSquare className="w-4 h-4 mr-2" /> : <Play className="w-4 h-4 mr-2" />}
                  {isSimulating ? 'Stop Drive' : 'Start Drive'}
                </Button>
              </div>

              <div className="space-y-0 relative before:absolute before:inset-0 before:ml-[1.4rem] before:-translate-x-px md:before:mx-auto md:before:translate-x-0 before:h-full before:w-0.5 before:bg-border">
                {route.steps.map((step, idx) => (
                  <div key={idx} className={`relative flex items-center justify-between md:justify-normal md:odd:flex-row-reverse group is-active py-3 pl-10 md:pl-0 ${idx === simStepIdx && isSimulating ? 'bg-primary/10' : ''}`}>
                    <div className={`flex items-center justify-center w-6 h-6 rounded-full border-2 border-background absolute left-4 md:left-1/2 md:-translate-x-1/2 bg-card group-hover:bg-primary ${idx === simStepIdx && isSimulating ? 'bg-primary border-primary ring-2 ring-primary/50' : 'border-muted-foreground'}`}>
                      <div className="w-1.5 h-1.5 rounded-full bg-muted-foreground group-hover:bg-background" />
                    </div>
                    <div className="w-full md:w-[calc(50%-2rem)] bg-card border border-border p-3 shadow-[2px_2px_0px_0px_rgba(255,255,255,0.05)]">
                      <div className={`text-sm ${idx === simStepIdx && isSimulating ? 'font-bold text-primary' : 'text-foreground'}`}>
                        {step.instruction || 'Continue straight'}
                      </div>
                      <div className="text-xs text-muted-foreground mt-1 font-bold tracking-widest uppercase">
                        {formatDistance(step.distance)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </ScrollArea>
      </div>

      {/* MIDDLE - MAP */}
      <div className="flex-1 relative z-10 h-[50vh] md:h-full bg-background border-b md:border-b-0 border-border">
        <MapContainer 
          center={[39.8283, -98.5795]} 
          zoom={4} 
          style={{ height: '100%', width: '100%' }}
          zoomControl={false}
        >
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a> contributors, &copy; <a href="https://carto.com/attributions">CARTO</a>'
            url="https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png"
          />
          {route && (
            <>
              <Polyline 
                positions={route.geometry.coordinates.map((c: number[]) => [c[1], c[0]] as [number, number])} 
                color="hsl(11 100% 50%)" 
                weight={6}
                opacity={0.8}
              />
              <AutoFitBounds bounds={route.bbox as L.LatLngBoundsExpression} />
            </>
          )}

          {currentMarkerPos && (
            <Marker position={currentMarkerPos} icon={customIcon}>
              <Popup className="font-display uppercase tracking-widest font-bold">You are here</Popup>
            </Marker>
          )}
          
          {endPoint && (
            <Marker position={[endPoint.lat, endPoint.lon]} icon={customIcon}>
              <Popup className="font-display uppercase tracking-widest font-bold">{endPoint.name}</Popup>
            </Marker>
          )}
        </MapContainer>
      </div>

      {/* RIGHT SIDEBAR - CHAT PANEL */}
      <div className="w-full md:w-[350px] lg:w-[400px] h-[50vh] md:h-full z-20">
        <ChatPanel currentEvent={navEvent.type} context={navEvent.context} levelOverride={navEvent.levelOverride} damageReport={damageReport} />
      </div>

    </div>
  );
}
