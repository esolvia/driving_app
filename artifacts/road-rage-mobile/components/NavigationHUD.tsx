/**
 * NavigationHUD — top overlay shown during active navigation.
 *
 * Premium flagship-nav layout (task: 3D nav UI overhaul):
 *  - big rounded turn banner: oversized arrow + distance countdown up top,
 *    street name beneath
 *  - "and then" next-maneuver chip under the banner
 *  - stats strip: current speed, US speed-limit sign badge, live ETA,
 *    voice + share controls
 *  - Rage-O-Meter and lane guidance stay integrated, visually refined
 */
import React, { useEffect, useState } from 'react';
import { LayoutChangeEvent, Pressable, StyleSheet, Text, View } from 'react-native';
import { Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import Animated, { FadeInDown, FadeOutUp } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import colors, { ui } from '@/constants/colors';
import { formatDistance, formatDuration } from '@/lib/nav';
import RageOMeter from '@/components/RageOMeter';
import type { RageEvent } from '@/components/RageOMeter';
import type { LaneInfo, RouteStep } from '@/lib/nav';
import LaneDiagram from '@/components/LaneDiagram';
import { LANE_DIAGRAM_METERS, shouldShowLaneDiagram } from '@/lib/laneGuidance';
import { transitBadgeColors, transitLineTextColor } from '@/lib/transitLineColor';
import { isDepartureStale } from '@/lib/transitSchedule';

const c = colors.light;

/** Returns a lane-guidance hint for complex maneuvers, null for simple ones. */
function laneGuidance(maneuver: string): string | null {
  if (maneuver.includes('left')) return '← STAY LEFT';
  if (maneuver.includes('right')) return 'STAY RIGHT →';
  if (maneuver === 'uturn') return '↩ U-TURN AHEAD';
  if (maneuver === 'merge') return '⟵ MERGE';
  if (maneuver === 'ramp') return '➡ TAKE RAMP';
  if (maneuver === 'roundabout') return '⟳ ROUNDABOUT';
  return null;
}

// ─── turn arrow ──────────────────────────────────────────────────────────────

type ArrowDir =
  | 'left' | 'slight-left' | 'sharp-left'
  | 'right' | 'slight-right' | 'sharp-right'
  | 'straight' | 'uturn' | 'arrive'
  | 'merge' | 'ramp-left' | 'ramp-right'
  | 'fork-left' | 'fork-right' | 'roundabout';

export function arrowDir(maneuver: string): ArrowDir {
  const m = maneuver.toLowerCase();
  // Exact/prefix matches FIRST (#bulletproofing): substring matching turned
  // "ramp-left" into a plain left arrow and "fork-right" into a right turn.
  if (m.startsWith('roundabout') || m.startsWith('rotary')) return 'roundabout';
  if (m === 'merge' || m.startsWith('merge')) return 'merge';
  if (m.startsWith('ramp-left') || m === 'on-ramp-left' || m.startsWith('off-ramp-left')) return 'ramp-left';
  if (m.startsWith('ramp-right') || m === 'on-ramp-right' || m.startsWith('off-ramp-right')) return 'ramp-right';
  if (m.startsWith('fork-left')) return 'fork-left';
  if (m.startsWith('fork-right')) return 'fork-right';
  if (m === 'ramp' || m === 'fork') return 'slight-right'; // sideless ramp/fork: bear-off hint
  if (m.includes('uturn'))        return 'uturn';
  if (m.includes('sharp-left'))   return 'sharp-left';
  if (m.includes('sharp-right'))  return 'sharp-right';
  if (m.includes('slight-left'))  return 'slight-left';
  if (m.includes('slight-right')) return 'slight-right';
  if (m.includes('left'))         return 'left';
  if (m.includes('right'))        return 'right';
  if (m.includes('arrive'))       return 'arrive';
  return 'straight';
}

/** Single-colour SVG turn arrow, 56×56 viewBox */
function TurnArrow({ maneuver, size = 52, color = c.foreground }: { maneuver: string; size?: number; color?: string }) {
  const dir = arrowDir(maneuver);

  // All paths drawn in a 56×56 space, pointing up = straight ahead
  const paths: Record<ArrowDir, string> = {
    straight:      'M28 6 L38 22 H32 V50 H24 V22 H18 Z',
    'slight-left': 'M28 6 L38 22 H32 Q32 34 18 38 L18 44 Q8 36 16 26 Q24 18 28 18 V6 Z',
    'slight-right':'M28 6 L18 22 H24 Q24 34 38 38 L38 44 Q48 36 40 26 Q32 18 28 18 V6 Z',
    left:          'M28 6 L28 20 Q28 28 16 28 H22 L14 38 L6  28 H12 Q12 12 28 12 V6 Z',
    right:         'M28 6 L28 20 Q28 28 40 28 H34 L42 38 L50 28 H44 Q44 12 28 12 V6 Z',
    'sharp-left':  'M28 6 L28 24 H18 L18 14 L6  28 L18 42 V32 H32 V6 Z',
    'sharp-right': 'M28 6 L28 24 H38 L38 14 L50 28 L38 42 V32 H24 V6 Z',
    uturn:         'M28 6 L38 16 L28 26 L28 18 Q20 18 20 28 V50 H14 V28 Q14 12 28 12 V6 Z',
    arrive:        'M28 6 L38 22 H32 V40 H24 V22 H18 Z M20 44 H36 V50 H20 Z',
    // Ramp/fork/merge/roundabout coverage (#bulletproofing)
    merge:         'M18 6 L28 16 L38 6 L38 14 L32 20 Q30 22 30 26 V50 H26 V26 Q26 22 24 20 L18 14 Z',
    'ramp-left':   'M36 50 V30 Q36 22 26 22 H20 L24 30 L10 22 L24 14 L20 22 H26 Q44 22 44 34 V50 Z',
    'ramp-right':  'M20 50 V30 Q20 22 30 22 H36 L32 30 L46 22 L32 14 L36 22 H30 Q12 22 12 34 V50 Z',
    'fork-left':   'M26 50 V32 Q26 26 18 20 L14 26 L12 8 L30 12 L24 16 Q32 24 32 32 V50 Z',
    'fork-right':  'M30 50 V32 Q30 26 38 20 L42 26 L44 8 L26 12 L32 16 Q24 24 24 32 V50 Z',
    roundabout:    'M28 6 L36 14 L28 22 L28 17 Q19 18 19 27 Q19 36 28 36 Q37 36 37 27 H43 Q43 40 28 42 Q13 40 13 27 Q13 13 28 11 Z M26 42 H30 V50 H26 Z',
  };

  return (
    <Svg width={size} height={size} viewBox="0 0 56 56">
      <Path d={paths[dir] ?? paths.straight} fill={color} />
    </Svg>
  );
}

// ─── transit helpers ─────────────────────────────────────────────────────────

/** Icon name for a Google transit vehicle type. */
export function transitIconName(vehicleType: string): 'bus' | 'subway-variant' | 'train' | 'tram' | 'ferry' {
  const t = vehicleType.toUpperCase();
  if (t.includes('BUS')) return 'bus';
  if (t === 'SUBWAY' || t === 'METRO_RAIL') return 'subway-variant';
  if (t === 'TRAM' || t === 'LIGHT_RAIL' || t === 'CABLE_CAR') return 'tram';
  if (t === 'FERRY') return 'ferry';
  return 'train';
}

// SpeedBadge removed with the stats strip (#hud-trim) — speed + ETA now
// live exclusively in the bottom bar.

interface Props {
  nextStep: RouteStep | null;
  /** The maneuver after nextStep — drives the "and then" chip. */
  thenStep?: RouteStep | null;
  distanceToStep: number;   // metres
  remainingSeconds: number; // live ETA countdown
  speedMph: number;
  speedLimit?: number;
  rageScore: number;        // 0–100 trip score
  rageEvents?: RageEvent[]; // last N rage events for the tap-to-expand overlay
  topOffset: number;        // safe-area top + platform offset
  onShare?: () => void;     // share ETA tap handler
  lanes?: LaneInfo[];       // lane data for the upcoming step (when available)
  /** Live traffic delay vs free-flow, seconds — shows "+N min" when ≥3 min (#google-parity). */
  trafficDelaySeconds?: number;
  /** Companion voice on/off — renders an obvious volume button when provided */
  voiceOn?: boolean;
  onToggleVoice?: () => void;
  /** Adaptive hazard-scan radius in metres — shows a discreet "Hazard scan" label when provided. */
  hazardRadiusMeters?: number;
  /** Development capture helper; production navigation keeps its normal entrance animation. */
  disableAnimation?: boolean;
}

function NavigationHUD({
  nextStep,
  distanceToStep,
  remainingSeconds,
  speedMph,
  speedLimit,
  rageScore,
  rageEvents,
  topOffset,
  onShare,
  lanes,
  thenStep,
  voiceOn,
  onToggleVoice,
  trafficDelaySeconds,
  hazardRadiusMeters,
  disableAnimation = false,
}: Props) {
  const distStr    = formatDistance(Math.max(0, distanceToStep));
  const etaStr     = formatDuration(Math.max(0, remainingSeconds));
  // Arrival wall clock (#google-parity): "5:32 PM" beats "23 min" for trust —
  // it's what drivers repeat to whoever's waiting. Derived from the same live
  // remainingSeconds, so the traffic refresh loop keeps it honest.
  const arriveStr = new Date(Date.now() + Math.max(0, remainingSeconds) * 1000)
    .toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const delayMin = Math.round((trafficDelaySeconds ?? 0) / 60);
  const streetName = nextStep?.instruction ?? 'Continue';
  const maneuver   = nextStep?.maneuverType ?? 'straight';
  const transit    = nextStep?.transit ?? null;
  const [now, setNow] = useState(Date.now());
  const departureStale = isDepartureStale(transit?.departureTime, now);

  // GPS updates normally keep the HUD fresh, but a rider may stand still at a
  // stop. Recheck the schedule periodically so the label expires on its own.
  useEffect(() => {
    if (!transit?.departureTime) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [transit?.departureTime]);

  // Measured height of this HUD panel so the rage overlay can be anchored
  // immediately below it — avoiding any overlap with the turn arrow.
  const [hudHeight, setHudHeight] = useState(0);
  const handleLayout = (e: LayoutChangeEvent) => {
    setHudHeight(e.nativeEvent.layout.height);
  };

  // Show the lane diagram only when within 0.3 miles of a step that has lane data
  const showLaneDiagram = shouldShowLaneDiagram(lanes, distanceToStep);

  return (
    <Animated.View
      entering={disableAnimation ? undefined : FadeInDown.springify().damping(18)}
      exiting={disableAnimation ? undefined : FadeOutUp.duration(180)}
      style={[styles.container, { top: topOffset }]}
      onLayout={handleLayout}
    >
    {/* inner clip wrapper — iOS clips shadows on overflow:hidden views, so the
        shadow lives on the outer container and clipping happens here */}
    <View style={styles.clip}>
      {/* turn block — big arrow (or transit vehicle icon), distance, street below */}
      <View style={styles.turnBlock}>
        <View style={styles.arrowBox}>
          {transit ? (
            <View
              testID="transit-vehicle-badge"
              style={[
                styles.transitIconBadge,
                { backgroundColor: transitBadgeColors(transit.color).bg },
              ]}
            >
              <MaterialCommunityIcons
                testID="transit-vehicle-icon"
                name={transitIconName(transit.vehicleType)}
                size={36}
                color={transitBadgeColors(transit.color).fg}
              />
            </View>
          ) : (
            <TurnArrow maneuver={maneuver} size={60} />
          )}
        </View>
        <View style={styles.streetBlock}>
          {transit ? (
            <>
              <Text
                style={[styles.transitLine, { color: transitLineTextColor(transit.color, c.primary) }]}
                numberOfLines={1}
              >
                {transit.lineShortName ?? transit.lineName}
                {transit.headsign ? ` → ${transit.headsign}` : ''}
              </Text>
              {transit.departureStop ? (
                <Text style={styles.streetName} numberOfLines={1}>
                  Board at {transit.departureStop}
                </Text>
              ) : null}
              {transit.departureTimeText ? (
                <Text
                  style={[styles.transitDeparts, departureStale && styles.transitDepartureStale]}
                  numberOfLines={1}
                  testID="transit-departure-time"
                >
                  {departureStale ? 'Scheduled departure passed · check next one' : `Departs ${transit.departureTimeText}`}
                  {!departureStale && transit.headwaySeconds ? ` · every ${Math.round(transit.headwaySeconds / 60)} min` : ''}
                </Text>
              ) : null}
              {transit.arrivalStop ? (
                <Text style={styles.transitExit} numberOfLines={1}>
                  Exit at {transit.arrivalStop}
                  {transit.stopCount ? ` · ${transit.stopCount} stops` : ''}
                </Text>
              ) : null}
            </>
          ) : (
            <>
              <Text style={styles.distToTurn}>{distStr}</Text>
              <Text style={styles.streetName} numberOfLines={2}>{streetName}</Text>
            </>
          )}
        </View>
        {/* Voice toggle lives here — stats strip removed since bottom bar
            already shows ETA, arrival time, and distance (#hud-trim). */}
        {onToggleVoice && (
          <Pressable
            testID="nav-volume-btn"
            onPress={onToggleVoice}
            style={({ pressed }) => [
              styles.voiceBtn,
              !voiceOn && styles.voiceBtnMuted,
              pressed && styles.voiceBtnPressed,
            ]}
            accessibilityLabel={voiceOn ? 'Mute voice' : 'Unmute voice'}
            hitSlop={8}
          >
            <Feather
              name={voiceOn ? 'volume-2' : 'volume-x'}
              size={20}
              color={voiceOn ? c.primary : '#ef4444'}
            />
          </Pressable>
        )}
      </View>

      {/* "and then" chip — next-next maneuver preview */}
      {thenStep && (
        <View style={styles.thenStrip} testID="then-chip">
          <Text style={styles.thenLabel}>then</Text>
          {thenStep.transit ? (
            <>
              <MaterialCommunityIcons
                testID="then-transit-icon"
                name={transitIconName(thenStep.transit.vehicleType)}
                size={18}
                color={c.mutedForeground}
              />
              <Text style={styles.thenText} numberOfLines={1}>
                {thenStep.transit.lineShortName ?? thenStep.transit.lineName}
              </Text>
            </>
          ) : (
            <>
              <TurnArrow maneuver={thenStep.maneuverType ?? 'straight'} size={20} />
              <Text style={styles.thenText} numberOfLines={1}>{thenStep.instruction}</Text>
            </>
          )}
        </View>
      )}

      {/* rage-o-meter — topInset is topOffset + measured HUD height so the
          tap-to-expand panel appears below the HUD, never over the turn arrow */}
      <RageOMeter
        score={rageScore}
        events={rageEvents}
        topInset={hudHeight > 0 ? topOffset + hudHeight : undefined}
      />

      {/* lane diagram — replaces the text hint when real lane data is available */}
      {showLaneDiagram ? (
        <LaneDiagram lanes={lanes!} />
      ) : laneGuidance(maneuver) ? (
        <View style={styles.laneStrip}>
          <TurnArrow maneuver={maneuver} size={20} color="#f59e0b" />
          <Text style={styles.laneText}>{laneGuidance(maneuver)}</Text>
        </View>
      ) : null}

      {/* Stats strip and hazard scan removed — ETA, arrival time, distance,
          and share are already in the bottom bar. Cutting this section
          recovers ~80 px of map visibility (#hud-trim). */}
    </View>
    </Animated.View>
  );
}

// Memoized (#cost-performance): map.tsx re-renders on every GPS tick; the HUD
// only needs to re-render when its own props change. Handler props passed to
// it must stay referentially stable (useCallback in map.tsx).
export default React.memo(NavigationHUD);

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    left: 12,
    right: 12,
    borderRadius: colors.radiusLg,
    ...colors.shadow,
  },
  clip: {
    backgroundColor: c.card,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: colors.radiusLg,
    overflow: 'hidden',
  },
  // turn block
  turnBlock: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#0e0e0e',
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 16,
  },
  arrowBox: {
    width: 68,
    height: 68,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,45,0,0.10)',
    borderWidth: 1,
    borderColor: 'rgba(255,45,0,0.3)',
    borderRadius: colors.radiusMd,
  },
  streetBlock: { flex: 1, gap: 2 },
  streetName: {
    color: c.foreground,
    fontFamily: 'Inter_600SemiBold',
    fontSize: 16,
    lineHeight: 20,
  },
  distToTurn: {
    color: c.primary,
    fontFamily: 'Inter_700Bold',
    fontSize: 28,
    lineHeight: 32,
  },
  transitIconBadge: {
    width: 52,
    height: 52,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  transitLine: {
    color: c.primary,
    fontFamily: 'Inter_700Bold',
    fontSize: 20,
    lineHeight: 24,
  },
  transitDeparts: {
    color: c.primary,
    fontFamily: 'Inter_700Bold',
    fontSize: 13,
    lineHeight: 17,
  },
  transitDepartureStale: {
    color: c.mutedForeground,
    fontFamily: 'Inter_500Medium',
  },
  transitExit: {
    color: c.mutedForeground,
    fontFamily: 'Inter_500Medium',
    fontSize: 13,
    lineHeight: 17,
  },
  // "and then" chip
  thenStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#141414',
    borderTopWidth: 1,
    borderTopColor: c.border,
    paddingHorizontal: 16,
    paddingVertical: 6,
  },
  thenLabel: {
    color: c.mutedForeground,
    fontFamily: 'Inter_600SemiBold',
    fontSize: 11,
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  thenText: {
    flex: 1,
    color: c.mutedForeground,
    fontFamily: 'Inter_500Medium',
    fontSize: 13,
  },
  // Voice toggle — sits at the right edge of the turn block (#hud-trim)
  voiceBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 18,
    marginLeft: 4,
  },
  voiceBtnMuted: {
    backgroundColor: 'rgba(239,68,68,0.1)',
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.4)',
  },
  voiceBtnPressed: { opacity: 0.5 },
  laneStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#1a1200',
    borderTopWidth: 1,
    borderTopColor: '#f59e0b44',
    paddingVertical: 7,
  },
  laneText: {
    color: '#f59e0b',
    fontFamily: 'Inter_700Bold',
    fontSize: 12,
    letterSpacing: 2,
  },
});
