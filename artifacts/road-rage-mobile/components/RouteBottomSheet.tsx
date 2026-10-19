/**
 * RouteBottomSheet — unified bottom panel for search, route info, and driving HUD.
 *
 * Modes (derived from props):
 *  - search  : No route set. Shows search bar + saved-places chips. Always visible.
 *  - route   : Route found, not driving. Expanded card with tabs, stats, steps, action buttons.
 *  - driving : Active navigation. Compact strip with ETA + controls.
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withSequence,
  withTiming,
  withRepeat,
  cancelAnimation,
} from 'react-native-reanimated';
import { Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import colors, { ui } from '@/constants/colors';
import { formatDistance, formatDuration } from '@/lib/nav';
import type { RageRoute, GeoPlace, RouteStep, TransitInfo } from '@/lib/nav';
import { transitIconName } from '@/components/NavigationHUD';
import { transitBadgeColors, transitLineTextColor } from '@/lib/transitLineColor';
import { isDepartureStale } from '@/lib/transitSchedule';
import type { SavedPlaces } from '@/lib/savedPlaces';
import type { CompanionPortraitSource } from '@/lib/companionPortraitDisplay';
import {
  computeNextPeekIdx,
  isPeekPanelVisible,
  computeCommitResult,
  computePeekDelta,
} from '@/lib/routePeekLogic';
import {
  computeMinRouteDuration,
  showRouteBadge,
  routeBadgeText,
  routeBadgeColor,
} from '@/lib/routeBadge';
const c = colors.light;
const SPRING = { damping: 24, stiffness: 280, mass: 0.85 } as const;


/** Sheet heights for each mode */
const SEARCH_H = 136;
const ROUTE_H  = 390;
const DRIVE_H  = 108;

/** Route-type filter tabs (driving: toll/highway avoidance is meaningful) */
const ROUTE_TABS: { id: string; label: string; iconName: string }[] = [
  { id: 'fastest',  label: 'FASTEST',  iconName: 'zap'         },
  { id: 'no-tolls', label: 'NO TOLLS', iconName: 'dollar-sign' },
  { id: 'hwy-free', label: 'HWY FREE', iconName: 'map'         },
];

/** Non-driving tabs — tolls/highways mean nothing on foot, bike, or transit */
const ALT_ROUTE_TABS: { id: string; label: string; iconName: string }[] = [
  { id: 'fastest', label: 'FASTEST', iconName: 'zap' },
  { id: 'alt-2',   label: 'ROUTE 2', iconName: 'map' },
  { id: 'alt-3',   label: 'ROUTE 3', iconName: 'map' },
];

/** Pick the tab set for the current travel mode. */
function routeTabsForMode(mode: string) {
  return mode === 'driving' ? ROUTE_TABS : ALT_ROUTE_TABS;
}

// ─── step row ─────────────────────────────────────────────────────────────────

/**
 * One row in the step list. Transit steps swap the number badge for a
 * bus/train icon and show line name + boarding/exit stops; everything else
 * keeps the numbered driving-style rendering.
 */
function TransitStepRow({ transit: t, index }: { transit: TransitInfo; index: number }) {
  const badge = transitBadgeColors(t.color);
  const [now, setNow] = useState(Date.now());
  const departureStale = isDepartureStale(t.departureTime, now);

  // Keep a visible route sheet accurate even while the rider is standing
  // still and no GPS-driven render occurs.
  useEffect(() => {
    if (!t.departureTime) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [t.departureTime]);

  return (
    <View style={styles.stepRow} testID={`transit-step-${index}`}>
      <View style={[styles.stepNumBox, { backgroundColor: badge.bg }]}>
        <MaterialCommunityIcons
          name={transitIconName(t.vehicleType)}
          size={14}
          color={badge.fg}
        />
      </View>
      <View style={{ flex: 1 }}>
        <Text
          style={[styles.stepText, { color: transitLineTextColor(t.color, c.foreground, c.card) }]}
          numberOfLines={1}
        >
          {t.lineShortName ?? t.lineName}
          {t.headsign ? ` → ${t.headsign}` : ''}
        </Text>
        <Text style={styles.stepJab} numberOfLines={1}>
          {t.departureTimeText ? (
            <Text
              style={departureStale && styles.transitDepartureStale}
              testID={`transit-route-departure-${index}`}
            >
              {departureStale ? 'Scheduled departure passed · check next one' : `Departs ${t.departureTimeText}`}
              {' · '}
            </Text>
          ) : null}
          {t.departureStop ? `Board ${t.departureStop}` : ''}
          {t.departureStop && t.arrivalStop ? ' · ' : ''}
          {t.arrivalStop ? `Exit ${t.arrivalStop}` : ''}
          {t.stopCount ? ` · ${t.stopCount} stops` : ''}
        </Text>
      </View>
    </View>
  );
}

function StepRow({ step, index }: { step: RouteStep; index: number }) {
  if (step.transit) {
    return <TransitStepRow transit={step.transit} index={index} />;
  }
  return (
    <View style={styles.stepRow}>
      <View style={styles.stepNumBox}>
        <Text style={styles.stepNum}>{index + 1}</Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.stepText} numberOfLines={1}>
          {step.instruction}
        </Text>
        <Text style={styles.stepJab}>
          {formatDistance(step.distanceMeters)}
        </Text>
      </View>
    </View>
  );
}

// ─── Karen TALK button ────────────────────────────────────────────────────────

/** Colors for each voice state ring */
const VOICE_RING_COLORS = {
  listening: c.primary,       // red — actively recording
  thinking:  '#f59e0b',       // amber — waiting for AI
  speaking:  '#22c55e',       // green — Karen is talking
  idle:      'transparent',
} as const;

/**
 * Animated circular Karen face that replaces the generic mic icon on TALK buttons.
 * variant="wide"  → small face (24 px) beside "TALK" label (pre-navigation row)
 * variant="icon"  → full 44 px face filling the icon button (during navigation)
 *
 * When voiceTurn !== 'idle' a pulsing colored ring wraps the face, and
 * 'thinking' also applies a dim overlay so the face reads as "processing".
 */
function KarenTalkBtn({
  onPress,
  variant,
  voiceTurn = 'idle',
  testID,
  portrait,
  onPortraitError,
}: {
  onPress: () => void;
  variant: 'wide' | 'icon';
  voiceTurn?: 'idle' | 'listening' | 'thinking' | 'speaking';
  testID?: string;
  /** Permanent remote portrait or bundled fallback for the active companion. */
  portrait?: CompanionPortraitSource | null;
  onPortraitError?: () => void;
}) {
  const faceSource = portrait;
  const scale    = useSharedValue(1);
  const rot      = useSharedValue(0);
  const ringOpacity = useSharedValue(0);

  // Drive ring pulse whenever voice is active
  useEffect(() => {
    if (voiceTurn !== 'idle') {
      ringOpacity.value = withRepeat(
        withSequence(
          withTiming(1,   { duration: 450 }),
          withTiming(0.3, { duration: 450 }),
        ),
        -1,   // loop forever
        true, // reverse
      );
    } else {
      cancelAnimation(ringOpacity);
      ringOpacity.value = withTiming(0, { duration: 200 });
    }
  }, [voiceTurn, ringOpacity]);

  const faceAnim = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }, { rotate: `${rot.value}deg` }],
    opacity: voiceTurn === 'thinking' ? 0.55 : 1,
  }));

  const ringColor = VOICE_RING_COLORS[voiceTurn];
  const ringAnimStyle = useAnimatedStyle(() => ({
    opacity: ringOpacity.value,
    borderColor: ringColor,
  }));

  const handlePressIn = () => {
    scale.value = withSpring(1.22, { damping: 8, stiffness: 420 });
    rot.value   = withSequence(
      withTiming(-9,  { duration: 55 }),
      withTiming(9,   { duration: 55 }),
      withTiming(-5,  { duration: 45 }),
      withTiming(0,   { duration: 35 }),
    );
  };
  const handlePressOut = () => {
    scale.value = withSpring(1, { damping: 14, stiffness: 300 });
  };

  if (variant === 'wide') {
    return (
      <Pressable
        testID={testID}
        onPress={onPress}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        style={[styles.talkBtnWide, voiceTurn !== 'idle' && { borderColor: ringColor }]}
      >
        {/* pulsing ring overlay */}
        <Animated.View style={[styles.talkBtnWideRing, ringAnimStyle]} />
        <View style={{ position: 'relative' }}>
          <Animated.View style={[faceAnim, styles.karenFaceSmall]}>
            {faceSource != null ? (
              <Image source={faceSource} onError={onPortraitError} style={styles.karenFaceSmall} />
            ) : (
              <View style={[styles.karenFaceSmall, { alignItems: 'center', justifyContent: 'center', backgroundColor: '#1f2937' }]}>
                <Feather name="user" size={16} color="#9ca3af" />
              </View>
            )}
          </Animated.View>
          {voiceTurn === 'thinking' && (
            <ActivityIndicator
              size="small"
              color="#f59e0b"
              style={styles.thinkingSpinner}
            />
          )}
        </View>
        <Text style={[styles.talkBtnText, voiceTurn !== 'idle' && { color: ringColor }]}>
          {voiceTurn === 'listening' ? 'LISTENING…' : voiceTurn === 'thinking' ? 'THINKING…' : voiceTurn === 'speaking' ? 'SPEAKING…' : 'TALK'}
        </Text>
      </Pressable>
    );
  }

  // icon variant — fills the 44×44 icon slot with a circular Karen face
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      style={[styles.karenIconBtn, voiceTurn !== 'idle' && { borderColor: ringColor, borderWidth: 2 }]}
    >
      {/* pulsing ring overlay */}
      <Animated.View style={[styles.karenIconRing, ringAnimStyle]} />
      <Animated.View style={[faceAnim, styles.karenFaceIcon]}>
        {faceSource != null ? (
          <Image source={faceSource} onError={onPortraitError} style={styles.karenFaceIcon} />
        ) : (
          <View style={[styles.karenFaceIcon, { alignItems: 'center', justifyContent: 'center', backgroundColor: '#1f2937' }]}>
            <Feather name="user" size={20} color="#9ca3af" />
          </View>
        )}
      </Animated.View>
      {voiceTurn === 'thinking' && (
        <ActivityIndicator
          size="small"
          color="#f59e0b"
          style={StyleSheet.absoluteFillObject}
        />
      )}
    </Pressable>
  );
}

// ─── sub-types ────────────────────────────────────────────────────────────────

export interface SearchProps {
  query: string;
  onQueryChange: (text: string) => void;
  results: GeoPlace[];
  searching: boolean;
  saved: SavedPlaces;
  pendingSaveSlot: 'home' | 'work' | null;
  onPickResult: (place: GeoPlace) => void;
  onSetHome: () => void;
  onSetWork: () => void;
  onCancelSlot: () => void;
  /** Long-press a recent chip to promote it to a favorite with a custom name. */
  onLongPressRecent?: (place: GeoPlace) => void;
  /** Long-press the Home chip to change or clear it. */
  onLongPressHome?: () => void;
  /** Long-press the Work chip to change or clear it. */
  onLongPressWork?: () => void;
  /** Long-press a favorite chip to remove it. */
  onLongPressFavorite?: (place: GeoPlace) => void;
  /** Long-press a Places-to-Remember chip to remove it. */
  onLongPressRemembered?: (place: GeoPlace) => void;
  /** Live traffic ETA text for a saved place ("22 min"), null = unknown.
   *  Fed by one computeRouteMatrix call upstream (#power-features). */
  etaFor?: (place: GeoPlace) => string | null;
}

interface Props {
  route: RageRoute | null;
  destination: string;
  driving: boolean;
  remainingSeconds: number;
  remainingMeters: number;
  onStart: () => void;
  /** When true the START NAVIGATION button is visually disabled — set during
   *  the GPS-fetch window so rapid re-taps cannot slip through. */
  startLoading?: boolean;
  onSimulate: () => void;
  onStop?: () => void;
  onTalk: () => void;
  /** Permanent remote portrait or bundled fallback shown on TALK buttons. */
  talkPortrait?: CompanionPortraitSource | null;
  onTalkPortraitError?: () => void;
  /** Current voice-turn state — drives the animated ring on TALK buttons */
  voiceTurn?: 'idle' | 'listening' | 'thinking' | 'speaking';
  bottomOffset: number;
  /** When true the sheet animates to zero height — the new Google-Maps-style
   *  tab bar takes over the bottom in idle mode. */
  idleMode?: boolean;
  /** Travel mode toggle — drive/walk/bike/transit (#136) */
  travelMode?: 'driving' | 'walking' | 'bicycling' | 'transit';
  onTravelModeChange?: (mode: 'driving' | 'walking' | 'bicycling' | 'transit') => void;
  /** ETA share — ISO arrival string (optional) */
  arrivalTime?: string;
  /** Alternative routes; tab i selects routeAlternatives[i] */
  routeAlternatives?: RageRoute[];
  /** True while fetchRouteAlternatives is still in-flight */
  loadingAlternatives?: boolean;
  selectedRouteIdx?: number;
  onSelectRoute?: (idx: number) => void;
  /** Optional per-route ALPR camera counts (aligned with routeAlternatives) */
  cameraCounts?: number[];
  /** When provided (with camera counts), shows an on-demand "camera-free
   *  route" suggestion button near the route tabs. Never auto-suggests. */
  onSuggestCameraFreeRoute?: () => void;
  /** Per-mode ETAs (seconds) shown on the travel-mode toggle, Google-style */
  modeEtas?: { driving?: number; walking?: number; bicycling?: number; transit?: number };
  /** Intermediate stops on the current trip (Google-style "Add stops") */
  stops?: GeoPlace[];
  onAddStop?: () => void;
  onRemoveStop?: (idx: number) => void;
  /** Destination weather (#power-features) — decorative badge; null = hidden */
  weather?: { tempF: number | null; condition: string | null; isRaining: boolean; isSnowing: boolean } | null;
  /** Search panel props — always provided so the sheet can show the search bar */
  search: SearchProps;
}

// ─── component ────────────────────────────────────────────────────────────────

export default function RouteBottomSheet({
  route,
  destination,
  driving,
  remainingSeconds,
  remainingMeters,
  onStart,
  startLoading = false,
  onSimulate,
  onStop,
  onTalk,
  talkPortrait,
  onTalkPortraitError,
  voiceTurn = 'idle',
  bottomOffset,
  arrivalTime,
  routeAlternatives = [],
  loadingAlternatives = false,
  selectedRouteIdx = 0,
  onSelectRoute,
  cameraCounts,
  weather,
  onSuggestCameraFreeRoute,
  search,
  travelMode = 'driving',
  onTravelModeChange,
  idleMode = false,
  modeEtas,
  stops = [],
  onAddStop,
  onRemoveStop,
}: Props) {
  // ── mode derivation ──────────────────────────────────────────────────────
  const mode: 'search' | 'route' | 'driving' = driving
    ? 'driving'
    : route
    ? 'route'
    : 'search';

  // ── route peek — which non-active tab is being previewed ─────────────────
  const [peekIdx, setPeekIdx] = useState<number | null>(null);

  // Collapse peek whenever the active route changes
  useEffect(() => { setPeekIdx(null); }, [selectedRouteIdx]);

  // idleMode = no route, not driving → sheet slides to 0 (tab bar takes over)
  // Route mode grows slightly when a stops chip row is shown
  const routeH = ROUTE_H + (stops.length > 0 ? 36 : 0);
  const targetH = idleMode
    ? 0
    : mode === 'driving' ? DRIVE_H : mode === 'route' ? routeH : SEARCH_H;

  const height = useSharedValue(SEARCH_H);

  useEffect(() => {
    height.value = withSpring(targetH, SPRING);
  }, [mode, targetH, height, idleMode]);

  const animStyle = useAnimatedStyle(() => ({ height: height.value }));

  // ── ETA share ────────────────────────────────────────────────────────────
  const shareEta = async () => {
    const arrival = arrivalTime
      ? new Date(arrivalTime).toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
        })
      : formatDuration(remainingSeconds);
    try {
      await Share.share({
        message: `ETA to ${destination}: ${arrival} (~${formatDistance(remainingMeters)} left)\n\nShared from Shotgun Navigator 🤬`,
      });
    } catch {
      /* user cancelled */
    }
  };

  // ── traffic colour ───────────────────────────────────────────────────────
  const trafficColor = (() => {
    if (!route || routeAlternatives.length < 2) return '#f59e0b';
    const min = Math.min(...routeAlternatives.map((r) => r.durationSeconds));
    const ratio = route.durationSeconds / (min || 1);
    if (ratio < 1.15) return '#22c55e';
    if (ratio < 1.4)  return '#f59e0b';
    return '#ef4444';
  })();

  return (
    <Animated.View
      style={[
        styles.sheet,
        { paddingBottom: bottomOffset + 12 },
        animStyle,
      ]}
    >
      {/* ── drag handle ── */}
      <View style={styles.handle} />

      {/* ══════ SEARCH MODE ══════ */}
      {mode === 'search' && (
        <>
          {search.pendingSaveSlot ? (
            <View style={styles.slotBanner}>
              <Text style={styles.slotBannerText}>
                Search for your{' '}
                {search.pendingSaveSlot === 'home' ? '🏠 Home' : '💼 Work'} address
              </Text>
              <Pressable onPress={search.onCancelSlot} hitSlop={8}>
                <Text style={styles.slotBannerCancel}>Cancel</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.searchRow}>
              <Feather name="search" size={16} color={c.mutedForeground} />
              <TextInput
                testID="destination-input"
                style={styles.searchInput}
                placeholder="Where to, genius?"
                placeholderTextColor={c.mutedForeground}
                value={search.query}
                onChangeText={search.onQueryChange}
                returnKeyType="search"
              />
              {search.searching && (
                <ActivityIndicator size="small" color={c.primary} />
              )}
            </View>
          )}

          {!search.pendingSaveSlot && !search.query && (
            <SavedChips
              saved={search.saved}
              onPick={search.onPickResult}
              onSetHome={search.onSetHome}
              onSetWork={search.onSetWork}
              onLongPressRecent={search.onLongPressRecent}
              onLongPressHome={search.onLongPressHome}
              onLongPressWork={search.onLongPressWork}
              onLongPressFavorite={search.onLongPressFavorite}
              onLongPressRemembered={search.onLongPressRemembered}
              etaFor={search.etaFor}
            />
          )}
        </>
      )}

      {/* ══════ ROUTE MODE ══════ */}
      {mode === 'route' && route && (
        <>
          {/* route-type tabs */}
          <View style={styles.tabRow}>
            {routeTabsForMode(travelMode).map((tab, i) => {
              const active = i === selectedRouteIdx;
              const peeking = i === peekIdx;
              const available = i < routeAlternatives.length;
              // During a traffic refresh, replace every tab icon so no old
              // duration-delta badge colour is visible before new ETAs land.
              const showSpinner = loadingAlternatives;

              // ALPR camera-count badge — only when counts are provided/loaded
              const hasCameraCounts =
                travelMode === 'driving' && !!cameraCounts && cameraCounts.length > 0;
              const camCount = hasCameraCounts ? cameraCounts![i] : undefined;
              const minCameraCount = hasCameraCounts ? Math.min(...cameraCounts!) : null;
              const isMinCameras =
                minCameraCount !== null && camCount !== undefined && camCount === minCameraCount;

              // Duration delta badge — only when 2+ alternatives loaded
              const showBadge = showRouteBadge(i, routeAlternatives, loadingAlternatives);
              const badgeText  = routeBadgeText(i, routeAlternatives);
              const badgeColor = routeBadgeColor(i, routeAlternatives);

              return (
                <Pressable
                  key={tab.id}
                  testID={`route-tab-${tab.id}`}
                  onPress={() => {
                    setPeekIdx(
                      computeNextPeekIdx(i, routeAlternatives.length, peekIdx, selectedRouteIdx),
                    );
                  }}
                  style={[
                    styles.tab,
                    active && styles.tabActive,
                    peeking && styles.tabPeeking,
                    !available && styles.tabDisabled,
                  ]}
                >
                  <View style={styles.tabInner}>
                    {showSpinner ? (
                      <ActivityIndicator size="small" color={c.border} style={styles.tabSpinner} />
                    ) : (
                      <Feather
                        name={tab.iconName as any}
                        size={12}
                        color={active ? c.primary : peeking ? c.primary : available ? c.mutedForeground : c.border}
                      />
                    )}
                    <Text
                      style={[
                        styles.tabLabel,
                        active && styles.tabLabelActive,
                        peeking && styles.tabLabelPeeking,
                        !available && styles.tabLabelDisabled,
                      ]}
                    >
                      {tab.label}
                    </Text>
                  </View>
                  {showBadge && (
                    <Text
                      testID={`route-tab-badge-${tab.id}`}
                      style={[styles.tabBadge, { color: badgeColor }]}
                    >
                      {badgeText}
                    </Text>
                  )}
                  {camCount !== undefined && (
                    <Text
                      testID={`route-tab-cameras-${tab.id}`}
                      style={[styles.tabCameras, isMinCameras && styles.tabCamerasMin]}
                      numberOfLines={1}
                    >
                      {isMinCameras && camCount === 0 ? '📷 0 · no cameras' : `📷 ${camCount}`}
                    </Text>
                  )}
                </Pressable>
              );
            })}
          </View>

          {/* ── on-demand "camera-free route" suggestion (never automatic) ── */}
          {travelMode === 'driving' && onSuggestCameraFreeRoute && cameraCounts && cameraCounts.length >= 2 && (
            <Pressable
              testID="camera-alt-route-btn"
              onPress={onSuggestCameraFreeRoute}
              style={({ pressed }) => [styles.cameraAltBtn, pressed && styles.cameraAltBtnPressed]}
              hitSlop={6}
            >
              <Feather name="video-off" size={12} color="#a78bfa" />
              <Text style={styles.cameraAltBtnText}>Show me an alternate route</Text>
            </Pressable>
          )}

          {/* ── peek panel: non-active route preview ── */}
          {isPeekPanelVisible(peekIdx, routeAlternatives.length) ? (
            <>
              <View style={styles.peekBanner}>
                <Feather name="eye" size={12} color={c.primary} />
                <Text style={styles.peekBannerText}>
                  Previewing {routeTabsForMode(travelMode)[peekIdx!].label}
                </Text>
                <Pressable
                  testID="peek-dismiss"
                  onPress={() => setPeekIdx(null)}
                  hitSlop={8}
                >
                  <Feather name="x" size={14} color={c.mutedForeground} />
                </Pressable>
              </View>

              {/* peek route stats */}
              <View style={styles.routeHeader}>
                <View style={styles.routeHeaderLeft}>
                  <View style={styles.routeStats}>
                    <Text style={styles.routeStatBig}>
                      {formatDuration(routeAlternatives[peekIdx!].durationSeconds)}
                    </Text>
                    <Text style={styles.routeStatDot}>·</Text>
                    <Text style={styles.routeStatSmall}>
                      {formatDistance(routeAlternatives[peekIdx!].distanceMeters)}
                    </Text>
                    {travelMode === 'driving' &&
                    routeAlternatives[peekIdx!].staticDurationSeconds != null &&
                    routeAlternatives[peekIdx!].durationSeconds -
                      routeAlternatives[peekIdx!].staticDurationSeconds! >= 120 ? (
                      <Text style={styles.trafficDelay} testID="peek-traffic-delay">
                        +{Math.round(
                          (routeAlternatives[peekIdx!].durationSeconds -
                            routeAlternatives[peekIdx!].staticDurationSeconds!) / 60,
                        )} min traffic
                      </Text>
                    ) : null}
                    {routeAlternatives[peekIdx!].summary ? (
                      <>
                        <Text style={styles.routeStatDot}>via</Text>
                        <Text style={styles.routeSummary} numberOfLines={1}>
                          {routeAlternatives[peekIdx!].summary}
                        </Text>
                      </>
                    ) : null}
                  </View>

                  {/* delta vs selected route */}
                  {(() => {
                    const activeRoute = routeAlternatives[selectedRouteIdx];
                    const peekRoute  = routeAlternatives[peekIdx!];
                    if (!activeRoute || !peekRoute) return null;

                    const delta = computePeekDelta(peekRoute, activeRoute);

                    return (
                      <Text
                        testID="peek-delta"
                        style={[styles.peekDelta, { color: delta.color }]}
                      >
                        {delta.text}
                      </Text>
                    );
                  })()}
                </View>
              </View>

              {/* peek steps: first 3 */}
              <FlatList
                data={routeAlternatives[peekIdx!].steps.slice(0, 3)}
                keyExtractor={(_, i) => String(i)}
                style={styles.stepsList}
                scrollEnabled={false}
                renderItem={({ item, index }) => <StepRow step={item} index={index} />}
              />

              {/* commit / dismiss */}
              <View style={styles.actionRow}>
                <Pressable
                  testID="use-this-route"
                  onPress={() => {
                    const { newPeekIdx, committedIdx } = computeCommitResult(peekIdx!);
                    setPeekIdx(newPeekIdx);
                    onSelectRoute?.(committedIdx);
                  }}
                  style={styles.startBtn}
                >
                  <Feather name="check" size={17} color={c.primaryForeground} />
                  <Text style={styles.startBtnText}>USE THIS ROUTE</Text>
                </Pressable>
                <Pressable
                  testID="peek-cancel"
                  onPress={() => setPeekIdx(null)}
                  style={styles.ghostBtn}
                >
                  <Text style={styles.ghostBtnText}>CANCEL</Text>
                </Pressable>
              </View>
            </>
          ) : (
            <>
              {/* route header */}
              <View style={styles.routeHeader}>
                <View style={styles.routeHeaderLeft}>
                  <Text style={styles.destinationLabel} numberOfLines={1}>
                    {destination}
                  </Text>
                  <View style={styles.routeStats}>
                    <Text style={styles.routeStatBig}>
                      {formatDuration(route.durationSeconds)}
                    </Text>
                    <Text style={styles.routeStatDot}>·</Text>
                    <Text style={styles.routeStatSmall}>
                      {formatDistance(route.distanceMeters)}
                    </Text>
                    {travelMode === 'driving' &&
                    route.staticDurationSeconds != null &&
                    route.durationSeconds - route.staticDurationSeconds >= 120 ? (
                      <Text style={styles.trafficDelay}>
                        +{Math.round((route.durationSeconds - route.staticDurationSeconds) / 60)} min traffic
                      </Text>
                    ) : null}
                    {route.summary ? (
                      <>
                        <Text style={styles.routeStatDot}>via</Text>
                        <Text style={styles.routeSummary} numberOfLines={1}>
                          {route.summary}
                        </Text>
                      </>
                    ) : null}
                    {route.ecoFriendly ? (
                      <Text style={styles.ecoBadge} testID="route-eco-badge">ECO</Text>
                    ) : null}
                    {weather && (weather.tempF !== null || weather.condition) ? (
                      <Text style={styles.weatherBadge} numberOfLines={1} testID="route-weather-badge">
                        {weather.isSnowing ? '❄️' : weather.isRaining ? '🌧' : '☀️'}
                        {weather.tempF !== null ? ` ${weather.tempF}°` : ''}
                        {weather.condition ? ` ${weather.condition}` : ''}
                      </Text>
                    ) : null}
                  </View>
                </View>
                {travelMode === 'driving' ? (
                  <View style={[styles.trafficDot, { backgroundColor: trafficColor }]} />
                ) : null}
              </View>

              {/* steps */}
              <FlatList
                data={route.steps.slice(0, 5)}
                keyExtractor={(_, i) => String(i)}
                style={styles.stepsList}
                scrollEnabled={false}
                renderItem={({ item, index }) => <StepRow step={item} index={index} />}
              />

              {/* stops chips — intermediate stops on a multi-stop trip */}
              {stops.length > 0 && (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={styles.stopsRow}
                  contentContainerStyle={styles.stopsRowContent}
                >
                  {stops.map((s, i) => (
                    <View key={`${s.lat},${s.lon},${i}`} style={styles.stopChip}>
                      <Text style={styles.stopChipText} numberOfLines={1}>
                        via {s.shortName}
                      </Text>
                      {onRemoveStop && (
                        <Pressable
                          testID={`remove-stop-${i}`}
                          onPress={() => onRemoveStop(i)}
                          hitSlop={8}
                        >
                          <Feather name="x" size={12} color={c.mutedForeground} />
                        </Pressable>
                      )}
                    </View>
                  ))}
                </ScrollView>
              )}

              {/* travel mode toggle — driving vs walking (#136), with per-mode
                  ETAs and a Google-style "add stop" button */}
              <View style={styles.travelToggleRow}>
                {(
                  [
                    { key: 'driving', label: 'DRIVE', icon: <Feather name="navigation" size={13} color={travelMode === 'driving' ? c.primary : c.mutedForeground} /> },
                    { key: 'walking', label: 'WALK', icon: <Feather name="user" size={13} color={travelMode === 'walking' ? c.primary : c.mutedForeground} /> },
                    { key: 'bicycling', label: 'BIKE', icon: <MaterialCommunityIcons name="bike" size={13} color={travelMode === 'bicycling' ? c.primary : c.mutedForeground} /> },
                    { key: 'transit', label: 'TRANSIT', icon: <MaterialCommunityIcons name="bus" size={13} color={travelMode === 'transit' ? c.primary : c.mutedForeground} /> },
                  ] as const
                ).map((m) => (
                  <Pressable
                    key={m.key}
                    testID={`travel-mode-${m.key}`}
                    onPress={() => onTravelModeChange?.(m.key)}
                    style={[styles.travelToggleBtn, travelMode === m.key && styles.travelToggleActive]}
                  >
                    {m.icon}
                    <Text style={[styles.travelToggleText, travelMode === m.key && styles.travelToggleTextActive]}>{m.label}</Text>
                    {modeEtas?.[m.key] != null && (
                      <Text style={[styles.travelToggleEta, travelMode === m.key && styles.travelToggleTextActive]}>
                        {formatDuration(modeEtas[m.key]!)}
                      </Text>
                    )}
                  </Pressable>
                ))}
                {onAddStop && stops.length < 5 && (
                  <Pressable
                    testID="add-stop-btn"
                    onPress={onAddStop}
                    style={styles.addStopBtn}
                  >
                    <Feather name="plus" size={13} color={c.mutedForeground} />
                    <Text style={styles.travelToggleText}>STOP</Text>
                  </Pressable>
                )}
              </View>

              {/* action buttons */}
              <View style={styles.actionRow}>
                <Pressable
                  testID="start-drive"
                  onPress={startLoading ? undefined : onStart}
                  disabled={startLoading}
                  style={[styles.startBtn, startLoading && styles.startBtnLoading]}
                >
                  <Feather name="navigation" size={15} color="#fff" />
                  <Text style={styles.startBtnText}>
                    {startLoading ? 'LOCATING…' : 'START NAVIGATION'}
                  </Text>
                </Pressable>
                <Pressable
                  testID="simulate-drive"
                  onPress={startLoading ? undefined : onSimulate}
                  disabled={startLoading}
                  style={styles.ghostBtn}
                >
                  <Feather name="play" size={15} color={c.mutedForeground} />
                  <Text style={styles.ghostBtnText}>SIMULATE</Text>
                </Pressable>
                <KarenTalkBtn testID="open-chat" onPress={onTalk} variant="wide" voiceTurn={voiceTurn} portrait={talkPortrait} onPortraitError={onTalkPortraitError} />
              </View>
            </>
          )}
        </>
      )}

      {/* ══════ DRIVING MODE ══════ */}
      {mode === 'driving' && (
        <View style={styles.driveStrip}>
          <View style={styles.driveEta}>
            <Text style={styles.driveEtaTime} numberOfLines={1}>
              {formatDuration(remainingSeconds)}
            </Text>
            <Text style={styles.driveEtaDist} numberOfLines={1}>
              {formatDistance(remainingMeters)}
              {'  ·  '}
              {new Date(Date.now() + Math.max(0, remainingSeconds) * 1000).toLocaleTimeString([], {
                hour: 'numeric',
                minute: '2-digit',
              })}{' '}
              arrival
            </Text>
          </View>
          <View style={styles.driveActions}>
            <Pressable testID="share-eta" onPress={shareEta} style={styles.iconBtn}>
              <Feather name="share-2" size={16} color={c.mutedForeground} />
            </Pressable>
            <KarenTalkBtn testID="open-chat" onPress={onTalk} variant="icon" voiceTurn={voiceTurn} portrait={talkPortrait} onPortraitError={onTalkPortraitError} />
            <Pressable testID="stop-drive" onPress={onStop} style={styles.stopBtn}>
              <Feather name="x" size={16} color={c.primaryForeground} />
              <Text style={styles.stopBtnText}>END</Text>
            </Pressable>
          </View>
        </View>
      )}
    </Animated.View>
  );
}

// ─── inline saved-places chips ────────────────────────────────────────────────

function SavedChips({
  saved,
  onPick,
  onSetHome,
  onSetWork,
  onLongPressRecent,
  onLongPressHome,
  onLongPressWork,
  onLongPressFavorite,
  onLongPressRemembered,
  etaFor,
}: {
  saved: SavedPlaces;
  onPick: (p: GeoPlace) => void;
  onSetHome: () => void;
  onSetWork: () => void;
  onLongPressRecent?: (p: GeoPlace) => void;
  onLongPressHome?: () => void;
  onLongPressWork?: () => void;
  onLongPressFavorite?: (p: GeoPlace) => void;
  onLongPressRemembered?: (p: GeoPlace) => void;
  etaFor?: (p: GeoPlace) => string | null;
}) {
  // Guard: React Native fires onPress after onLongPress on gesture end.
  // We track whether a long-press just occurred and swallow the trailing press.
  const didLongPressRef = useRef(false);

  const guardedPress = (action: () => void) => () => {
    if (didLongPressRef.current) { didLongPressRef.current = false; return; }
    action();
  };

  const guardedLongPress = (action: () => void) => () => {
    didLongPressRef.current = true;
    action();
  };

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={chipStyles.row}
      style={chipStyles.scroll}
    >
      <Pressable
        testID="saved-home"
        style={chipStyles.chip}
        onPress={guardedPress(() => saved.home ? onPick(saved.home) : onSetHome())}
        onLongPress={guardedLongPress(() => saved.home ? onLongPressHome?.() : onSetHome())}
        delayLongPress={500}
      >
        <Feather name="home" size={13} color={saved.home ? c.primary : c.mutedForeground} />
        <Text style={[chipStyles.chipText, saved.home && chipStyles.chipTextActive]} numberOfLines={1}>
          {saved.home ? saved.home.shortName : 'Set Home'}
          {saved.home && etaFor?.(saved.home) ? ` · ${etaFor(saved.home)}` : ''}
        </Text>
      </Pressable>

      <Pressable
        testID="saved-work"
        style={chipStyles.chip}
        onPress={guardedPress(() => saved.work ? onPick(saved.work) : onSetWork())}
        onLongPress={guardedLongPress(() => saved.work ? onLongPressWork?.() : onSetWork())}
        delayLongPress={500}
      >
        <Feather name="briefcase" size={13} color={saved.work ? c.primary : c.mutedForeground} />
        <Text style={[chipStyles.chipText, saved.work && chipStyles.chipTextActive]} numberOfLines={1}>
          {saved.work ? saved.work.shortName : 'Set Work'}
          {saved.work && etaFor?.(saved.work) ? ` · ${etaFor(saved.work)}` : ''}
        </Text>
      </Pressable>

      {saved.favorites.map((fav) => (
        <Pressable
          key={fav.shortName}
          testID={`saved-fav-${fav.savedName}`}
          style={chipStyles.chip}
          onPress={guardedPress(() => onPick(fav))}
          onLongPress={guardedLongPress(() => onLongPressFavorite?.(fav))}
          delayLongPress={500}
        >
          <Feather name="star" size={13} color={c.primary} />
          <Text style={[chipStyles.chipText, chipStyles.chipTextActive]} numberOfLines={1}>
            {fav.savedName}
            {etaFor?.(fav) ? ` · ${etaFor(fav)}` : ''}
          </Text>
        </Pressable>
      ))}

      {/* Places to Remember — saved by voice ("memorize this place") */}
      {(saved.remembered ?? []).map((r) => (
        <Pressable
          key={`rem-${r.savedAt}`}
          testID={`saved-remembered-${r.shortName}`}
          style={chipStyles.chip}
          onPress={guardedPress(() => onPick(r))}
          onLongPress={guardedLongPress(() => onLongPressRemembered?.(r))}
          delayLongPress={500}
        >
          <Feather name="map-pin" size={13} color={c.primary} />
          <Text style={[chipStyles.chipText, chipStyles.chipTextActive]} numberOfLines={1}>{r.shortName}</Text>
        </Pressable>
      ))}

      {saved.recents.map((r) => (
        <Pressable
          key={r.shortName}
          testID={`saved-recent-${r.shortName}`}
          style={chipStyles.chip}
          onPress={guardedPress(() => onPick(r))}
          onLongPress={guardedLongPress(() => onLongPressRecent?.(r))}
          delayLongPress={500}
        >
          <Feather name="clock" size={12} color={c.mutedForeground} />
          <Text style={chipStyles.chipText} numberOfLines={1}>{r.shortName}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

// ─── styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  stopsRow: {
    flexGrow: 0,
    marginBottom: 6,
  },
  stopsRowContent: {
    gap: 6,
    paddingHorizontal: 2,
  },
  stopChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#1e1e1e',
    borderWidth: 1,
    borderColor: '#333',
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 5,
    maxWidth: 190,
  },
  stopChipText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 11,
    color: '#ddd',
  },
  addStopBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  travelToggleEta: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 10,
    color: c.mutedForeground,
    marginLeft: 2,
  },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: c.card,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.10)',
    borderTopLeftRadius: ui.radiusCard,
    borderTopRightRadius: ui.radiusCard,
    paddingHorizontal: 16,
    paddingTop: 8,
    overflow: 'hidden',
    ...ui.shadowStrong,
  },
  handle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    backgroundColor: 'rgba(255,255,255,0.18)',
    borderRadius: 2,
    marginBottom: 10,
  },

  // ── search ──
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: c.background,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.10)',
    borderRadius: ui.radiusCtl,
    paddingHorizontal: 14,
    height: 48,
  },
  searchInput: {
    flex: 1,
    color: c.foreground,
    fontFamily: 'Inter_500Medium',
    fontSize: 15,
  },
  slotBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: c.primary,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
    height: 48,
  },
  slotBannerText: {
    flex: 1,
    color: c.primaryForeground,
    fontFamily: 'Inter_600SemiBold',
    fontSize: 13,
  },
  slotBannerCancel: {
    color: 'rgba(255,255,255,0.75)',
    fontFamily: 'Inter_500Medium',
    fontSize: 13,
  },

  // ── tabs ──
  tabRow: {
    flexDirection: 'row',
    marginBottom: 10,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: ui.radiusChip,
    overflow: 'hidden',
  },
  tab: {
    flex: 1,
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 7,
    backgroundColor: c.background,
    borderRightWidth: 1,
    borderRightColor: c.border,
  },
  tabInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  tabBadge: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 9,
    letterSpacing: 0.3,
  },
  tabCameras: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 9,
    letterSpacing: 0.3,
    color: c.mutedForeground,
    marginTop: 1,
  },
  tabCamerasMin: { color: '#22c55e' },
  cameraAltBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginHorizontal: 12,
    marginTop: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#7c3aed',
    backgroundColor: 'rgba(124,58,237,0.08)',
  },
  cameraAltBtnPressed: { backgroundColor: 'rgba(124,58,237,0.18)' },
  cameraAltBtnText: {
    color: '#a78bfa',
    fontFamily: 'Inter_600SemiBold',
    fontSize: 12,
    letterSpacing: 0.3,
  },
  tabActive: {
    backgroundColor: 'rgba(255,45,0,0.08)',
    borderBottomWidth: 2,
    borderBottomColor: c.primary,
  },
  tabDisabled: { opacity: 0.35 },
  tabSpinner: { width: 12, height: 12 },
  tabPeeking: {
    backgroundColor: 'rgba(255,45,0,0.05)',
    borderBottomWidth: 2,
    borderBottomColor: 'rgba(255,45,0,0.45)',
  },
  tabLabel: {
    color: c.mutedForeground,
    fontFamily: 'Inter_700Bold',
    fontSize: 9,
    letterSpacing: 1.2,
  },
  tabLabelActive: { color: c.primary },
  tabLabelPeeking: { color: c.primary },
  tabLabelDisabled: { color: c.border },

  // ── peek banner ──
  peekBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,45,0,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,45,0,0.18)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginBottom: 6,
  },
  peekBannerText: {
    flex: 1,
    color: c.primary,
    fontFamily: 'Inter_600SemiBold',
    fontSize: 11,
    letterSpacing: 0.8,
    textTransform: 'uppercase',
  },
  peekDelta: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 11,
    letterSpacing: 0.3,
    marginTop: 2,
  },

  // ── route header ──
  routeHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 6,
    gap: 12,
  },
  routeHeaderLeft: { flex: 1, gap: 3 },
  destinationLabel: { color: c.foreground, fontFamily: 'Inter_700Bold', fontSize: 16 },
  routeStats: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', gap: 6 },
  routeStatBig: { color: c.primary, fontFamily: 'Inter_700Bold', fontSize: 20 },
  routeStatDot: { color: c.mutedForeground, fontFamily: 'Inter_400Regular', fontSize: 13 },
  routeStatSmall: { color: c.mutedForeground, fontFamily: 'Inter_500Medium', fontSize: 14 },
  trafficDelay: { color: '#ef4444', fontFamily: 'Inter_600SemiBold', fontSize: 12 },
  routeSummary: { color: c.mutedForeground, fontFamily: 'Inter_400Regular', fontSize: 12 },
  ecoBadge: {
    color: '#22c55e',
    fontFamily: 'Inter_700Bold',
    fontSize: 10,
    borderWidth: 1,
    borderColor: '#22c55e',
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
    overflow: 'hidden',
  },
  weatherBadge: { color: c.mutedForeground, fontFamily: 'Inter_600SemiBold', fontSize: 12 },
  trafficDot: { width: 12, height: 12, borderRadius: 6, marginTop: 6 },

  // ── steps ──
  stepsList: { maxHeight: 148, marginBottom: 2 },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 5,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  stepNumBox: {
    width: 22,
    height: 22,
    backgroundColor: 'rgba(255,45,0,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepNum: { color: c.primary, fontFamily: 'Inter_700Bold', fontSize: 11 },
  stepText: { color: c.foreground, fontFamily: 'Inter_500Medium', fontSize: 13 },
  stepJab: { color: c.mutedForeground, fontFamily: 'Inter_400Regular', fontSize: 11, marginTop: 1 },
  transitDepartureStale: { color: c.mutedForeground, fontFamily: 'Inter_500Medium' },

  // ── travel mode toggle ──
  travelToggleRow: {
    flexDirection: 'row',
    gap: 0,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: ui.radiusChip,
    overflow: 'hidden',
    marginBottom: 8,
  },
  travelToggleBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 12,
    backgroundColor: c.background,
  },
  travelToggleActive: {
    backgroundColor: 'rgba(255,45,0,0.08)',
    borderBottomWidth: 2,
    borderBottomColor: c.primary,
  },
  travelToggleText: {
    color: c.mutedForeground,
    fontFamily: 'Inter_700Bold',
    fontSize: 12,
    letterSpacing: 1.2,
  },
  travelToggleTextActive: { color: c.primary },

  // ── action row ──
  actionRow: { flexDirection: 'row', gap: 8, paddingVertical: 10 },
  startBtn: {
    flex: 2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    // Professional nav blue — the brand orange read as loud/unprofessional
    // here, and the pill was oversized (user request).
    backgroundColor: '#1a73e8',
    paddingVertical: 10,
    borderRadius: ui.radiusCtl,
    ...ui.shadowSoft,
  },
  startBtnText: { color: '#fff', fontFamily: 'Inter_700Bold', fontSize: 13, letterSpacing: 0.8 },
  startBtnLoading: { opacity: 0.55 },
  ghostBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: c.background,
    borderWidth: 1,
    borderColor: c.border,
    paddingVertical: 14,
    borderRadius: ui.radiusCtl,
  },
  ghostBtnText: { color: c.mutedForeground, fontFamily: 'Inter_600SemiBold', fontSize: 12, letterSpacing: 0.5 },
  talkBtnWide: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: c.background,
    borderWidth: 1,
    borderColor: c.border,
    paddingVertical: 14,
    borderRadius: ui.radiusCtl,
  },
  talkBtnText: { color: c.primary, fontFamily: 'Inter_600SemiBold', fontSize: 12, letterSpacing: 0.5 },
  // Karen face variants for TALK buttons
  karenFaceSmall: { width: 24, height: 24, borderRadius: 12 },
  karenFaceIcon:  { width: 44, height: 44, borderRadius: 22 },
  karenIconBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    overflow: 'hidden' as const,
    borderWidth: 1,
    borderColor: c.border,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  // Pulsing ring overlaid on the icon-variant button
  karenIconRing: {
    position: 'absolute' as const,
    top: -3,
    left: -3,
    right: -3,
    bottom: -3,
    borderRadius: 26,
    borderWidth: 3,
    borderColor: 'transparent',
    zIndex: 1,
  },
  // Pulsing ring overlaid on the wide-variant button (inset border glow)
  talkBtnWideRing: {
    ...StyleSheet.absoluteFillObject,
    borderWidth: 2,
    borderColor: 'transparent',
    zIndex: 1,
    pointerEvents: 'none' as const,
  },
  // Spinner centred on the small karen face in wide variant
  thinkingSpinner: {
    position: 'absolute' as const,
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },

  // ── driving strip ──
  driveStrip: { flexDirection: 'row', alignItems: 'center', paddingBottom: 4, gap: 12 },
  driveEta: { flex: 1, gap: 2, minWidth: 0 },
  driveEtaTime: { color: c.primary, fontFamily: 'Inter_700Bold', fontSize: 21 },
  driveEtaDist: { color: c.mutedForeground, fontFamily: 'Inter_500Medium', fontSize: 13 },
  driveActions: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  iconBtn: {
    width: 44,
    height: 44,
    backgroundColor: c.background,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: ui.radiusCtl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stopBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: c.destructive,
    paddingHorizontal: 14,
    paddingVertical: 11,
    minHeight: 44,
    borderRadius: ui.radiusPill,
    ...ui.shadowSoft,
  },
  stopBtnText: { color: c.primaryForeground, fontFamily: 'Inter_700Bold', fontSize: 13, letterSpacing: 1 },
});

const chipStyles = StyleSheet.create({
  scroll: { marginTop: 8, borderTopWidth: 1, borderTopColor: c.border },
  row: { flexDirection: 'row', gap: 6, paddingVertical: 8, alignItems: 'center' },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: c.background,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: ui.radiusPill,
    paddingHorizontal: 12,
    paddingVertical: 8,
    maxWidth: 130,
    minHeight: 36,
  },
  chipText: { color: c.mutedForeground, fontFamily: 'Inter_500Medium', fontSize: 12, flexShrink: 1 },
  chipTextActive: { color: c.foreground },
});
