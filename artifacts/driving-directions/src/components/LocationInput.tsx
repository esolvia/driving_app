import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useGeocoding, GeocodeResult } from '../hooks/useGeocoding';
import { Search, MapPin, Loader2, Navigation, Navigation2 } from 'lucide-react';
import { cn } from '../lib/utils';

interface LocationInputProps {
  placeholder: string;
  value: GeocodeResult | null;
  onChange: (loc: GeocodeResult | null) => void;
  onUseCurrentLocation?: () => void;
  className?: string;
  icon?: React.ReactNode;
}

export function LocationInput({ 
  placeholder, 
  value, 
  onChange, 
  onUseCurrentLocation,
  className,
  icon = <MapPin size={18} />
}: LocationInputProps) {
  const [inputValue, setInputValue] = useState(value?.display_name || '');
  const [debouncedInput, setDebouncedInput] = useState('');
  const [isFocused, setIsFocused] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  
  // Sync prop value to input value when selected from outside
  useEffect(() => {
    if (value) {
      setInputValue(value.name || value.display_name.split(',')[0]);
    } else {
      setInputValue('');
    }
  }, [value]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedInput(inputValue);
    }, 400);
    return () => clearTimeout(timer);
  }, [inputValue]);

  const { data: suggestions, isLoading } = useGeocoding(debouncedInput);

  // Close dropdown when clicking outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsFocused(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSelect = useCallback((item: GeocodeResult) => {
    setInputValue(item.name || item.display_name.split(',')[0]);
    onChange(item);
    setIsFocused(false);
  }, [onChange]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setInputValue(e.target.value);
    if (value) {
      onChange(null); // Clear selected value when typing
    }
  };

  const showDropdown = isFocused && ((suggestions && suggestions.length > 0) || onUseCurrentLocation || isLoading);

  return (
    <div className={cn("relative w-full", className)} ref={containerRef}>
      <div className={cn(
        "flex items-center w-full px-4 h-12 bg-white dark:bg-card border rounded-xl transition-all duration-200 overflow-hidden",
        isFocused ? "border-primary ring-2 ring-primary/20" : "border-border hover:border-primary/50"
      )}>
        <div className="text-muted-foreground mr-3 shrink-0 flex items-center justify-center">
          {icon}
        </div>
        <input
          type="text"
          className="flex-1 h-full bg-transparent outline-none text-foreground font-medium text-[15px] placeholder:text-muted-foreground/70 placeholder:font-normal"
          placeholder={placeholder}
          value={inputValue}
          onChange={handleChange}
          onFocus={() => setIsFocused(true)}
        />
        {inputValue && (
          <button 
            className="text-muted-foreground hover:text-foreground ml-2 p-1 rounded-full hover:bg-muted transition-colors"
            onClick={() => {
              setInputValue('');
              onChange(null);
              setDebouncedInput('');
            }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
          </button>
        )}
      </div>

      {showDropdown && (
        <div className="absolute top-full left-0 right-0 mt-2 bg-card border border-border rounded-xl shadow-xl z-50 overflow-hidden max-h-[300px] overflow-y-auto animate-in fade-in slide-in-from-top-2">
          {onUseCurrentLocation && !inputValue && (
            <button 
              className="w-full flex items-center px-4 py-3 hover:bg-muted text-left border-b border-border/50 transition-colors group"
              onClick={() => {
                onUseCurrentLocation();
                setIsFocused(false);
              }}
            >
              <div className="bg-primary/10 text-primary p-2 rounded-full mr-3 group-hover:bg-primary group-hover:text-primary-foreground transition-colors">
                <Navigation2 size={16} className="fill-current" />
              </div>
              <span className="font-semibold text-primary">Use my current location</span>
            </button>
          )}

          {isLoading && inputValue.length >= 3 && (
            <div className="flex items-center justify-center py-6 text-muted-foreground">
              <Loader2 className="animate-spin mr-2" size={18} />
              <span>Searching...</span>
            </div>
          )}

          {suggestions?.map((item) => (
            <button
              key={item.place_id}
              className="w-full flex items-start px-4 py-3 hover:bg-muted text-left transition-colors border-b border-border/30 last:border-0"
              onClick={() => handleSelect(item)}
            >
              <div className="text-muted-foreground mt-0.5 mr-3 shrink-0">
                <MapPin size={16} />
              </div>
              <div className="flex flex-col flex-1 overflow-hidden">
                <span className="font-medium text-foreground truncate">{item.name || item.display_name.split(',')[0]}</span>
                <span className="text-xs text-muted-foreground truncate">{item.display_name}</span>
              </div>
            </button>
          ))}
          
          {!isLoading && inputValue.length >= 3 && suggestions?.length === 0 && (
            <div className="px-4 py-6 text-center text-muted-foreground text-sm">
              No results found for "{inputValue}"
            </div>
          )}
        </div>
      )}
    </div>
  );
}
