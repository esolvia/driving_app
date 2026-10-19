/**
 * KarenLogo — Karen's mean face drawn as an SVG, replacing the red-skull-on-black logo.
 * Usable at any size; defaults to 72px.
 */
import React from 'react';
import Svg, {
  Circle,
  Ellipse,
  Path,
  Rect,
  G,
  Defs,
  ClipPath,
} from 'react-native-svg';

interface KarenLogoProps {
  size?: number;
}

export default function KarenLogo({ size = 72 }: KarenLogoProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100">
      {/* ── Background circle ── */}
      <Circle cx="50" cy="50" r="50" fill="#0a0a0a" />
      <Circle cx="50" cy="50" r="47" fill="none" stroke="#ef4444" strokeWidth="2.5" />

      {/* ── Hair (dark blonde, big & swept) ── */}
      <Path
        d="M16,52 Q12,16 50,8 Q88,16 84,52 Q76,34 50,30 Q24,34 16,52Z"
        fill="#c4902a"
      />
      <Path
        d="M20,50 Q18,22 50,12 Q82,22 80,50 Q72,36 50,33 Q28,36 20,50Z"
        fill="#dba63a"
      />
      {/* Highlight streak */}
      <Path
        d="M40,14 Q50,11 57,13 Q54,20 50,22 Q46,20 40,14Z"
        fill="#f0c85a"
        opacity="0.6"
      />

      {/* ── Clip hair above face ── */}
      {/* Face oval */}
      <Ellipse cx="50" cy="60" rx="25" ry="29" fill="#edcfa0" />

      {/* ── Neck ── */}
      <Rect x="43" y="86" width="14" height="8" rx="3" fill="#edcfa0" />

      {/* ── Angry eyebrows — angled hard toward nose centre ── */}
      <Path
        d="M24,44 L40,50"
        stroke="#3b1f0e"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <Path
        d="M60,50 L76,44"
        stroke="#3b1f0e"
        strokeWidth="4"
        strokeLinecap="round"
      />

      {/* ── Eyes ── */}
      {/* Left */}
      <Ellipse cx="36" cy="57" rx="7" ry="5.5" fill="#fff" />
      <Ellipse cx="36" cy="57" rx="4.5" ry="4.5" fill="#3d2510" />
      <Ellipse cx="36" cy="57" rx="2.5" ry="2.5" fill="#0a0a0a" />
      <Ellipse cx="37.5" cy="55.5" rx="1.1" ry="1.1" fill="#fff" />
      {/* Squint lid — covers top portion */}
      <Path d="M29,54 Q36,51 43,54" fill="#edcfa0" />
      {/* Right */}
      <Ellipse cx="64" cy="57" rx="7" ry="5.5" fill="#fff" />
      <Ellipse cx="64" cy="57" rx="4.5" ry="4.5" fill="#3d2510" />
      <Ellipse cx="64" cy="57" rx="2.5" ry="2.5" fill="#0a0a0a" />
      <Ellipse cx="65.5" cy="55.5" rx="1.1" ry="1.1" fill="#fff" />
      <Path d="M57,54 Q64,51 71,54" fill="#edcfa0" />

      {/* ── Nose ── */}
      <Path
        d="M50,63 Q47,70 44,71 Q50,73 56,71 Q53,70 50,63Z"
        fill="#d4a87a"
      />

      {/* ── Mouth — pursed angry line + slight show of teeth ── */}
      <Path
        d="M38,79 Q50,74 62,79 Q50,82 38,79Z"
        fill="#a03030"
      />
      <Path
        d="M38,79 Q50,74 62,79"
        stroke="#6b1a1a"
        strokeWidth="1.5"
        fill="none"
      />
      {/* Teeth glint */}
      <Path
        d="M43,78 L57,78"
        stroke="#fff"
        strokeWidth="2"
        strokeLinecap="round"
        opacity="0.7"
      />

      {/* ── Cheek blush (subtle) ── */}
      <Ellipse cx="28" cy="67" rx="5" ry="3" fill="#d4706a" opacity="0.25" />
      <Ellipse cx="72" cy="67" rx="5" ry="3" fill="#d4706a" opacity="0.25" />
    </Svg>
  );
}
