import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withSequence,
  withTiming,
  withRepeat,
  cancelAnimation,
} from 'react-native-reanimated';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Alert,
  AppState,
  BackHandler,
  Image,
  Keyboard,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import MapView, { Marker, AnimatedPuckMarker, Polyline, UrlTile } from '@/components/AppMap';
import type { AppMapRef } from '@/components/AppMap';
import * as Location from 'expo-location';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import { Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useRageAuth } from '@/context/AuthContext';
import { useGenerateRageQuip } from '@workspace/api-client-react';
import colors from '@/constants/colors';
import { useRage } from '@/contexts/RageContext';
import { DEFAULT_AVATAR_ID, resolveAvatarId, resolveOpenAvatarId } from '@/lib/avatars';
import {
  getFallbackQuip,
  interpolateName,
  looksCensored,
  selectStartEvent,
  selectArrivalEvent,
  type NavigationEvent,
} from '@/lib/insults';
import { getMoodOfDay } from '@/lib/dailyMood';
import { advanceOffRouteCounter, advanceOnRouteCounter, carryFiredKeysAcrossReroute } from '@/lib/offRoute';
import { decideCalloutTier } from '@/lib/calloutTiers';
import { chainedActionInstruction } from '@/lib/cityCallouts';
import { buildRouteProgress, projectAlongRoute, alongDistanceToStep, pointAtAlong, type RouteProgress } from '@/lib/routeProgress';
import { simSpeed } from '@/lib/simSpeed';
import { getIdleJabDelayMs } from '@/lib/idleJabSchedule';
import { resetWalkingPaceForNextTrip } from '@/lib/walkingPaceReset';
import {
  distanceToRoute,
  fetchRoute,
  fetchRouteFast,
  fetchVenueDetails,
  formatDistance,
  formatDuration,
  geocode,
  autocompletePlaces,
  placeDetails,
  newPlacesSessionToken,
  getRouteQuip,
  haversineMeters,
  isFastFood,
  reverseGeocodeLabel,
  buildAdvanceStepCallout,
  stepJab,
  characterNavJab,
  resetNavJabHistory,
  // (buildStartGreeting imported separately below — keep lib alias-free)
  getAiRestaurantPicks,
  fetchEtaMatrix,
  fetchWeather,
  searchAlongRoute,
  streetViewUrl,
  type AlongRouteResult,
  type DestinationWeather,
  type AiRestaurantPick,
  type GeoPlace,
  type RageRoute,
} from '@/lib/nav';
import { streamChat, streamChatWithAudio, streamSpeak, type RageTurn } from '@/lib/rageApi';
import { muteGatedChunkHandler } from '@/lib/muteGatedChunk';
import { needsSpeakFallback } from '@/lib/chatAudioEvents';
import { apiGet, apiPut } from '@/lib/authApi';
import { isRoadTrip, saveOfflineRoute, loadOfflineRoute, clearOfflineRoute } from '@/lib/roadTrip';
import { saveActiveTrip, loadActiveTrip, clearActiveTrip } from '@/lib/activeTrip';
import * as Speech from 'expo-speech';
import KarenLogo from '@/components/KarenLogo';
import { StreamingPcmPlayer, startRecording, stopRecording, getMicPermissionGranted, requestMicPermission, bumpPlaybackEpoch } from '@/lib/audio';
import { voiceDebugLog, voiceTurnTimingStart, voiceTurnTimingMark, subscribeVoiceDebug, getVoiceDebugEvents, type VoiceDebugEvent } from '@/lib/voiceDebug';
import NavigationHUD from '@/components/NavigationHUD';
import type { RageEvent } from '@/components/RageOMeter';
import RouteBottomSheet from '@/components/RouteBottomSheet';
import MapControls from '@/components/MapControls';
import SavedPlacesBar from '@/components/SavedPlacesBar';
import RouteAlternativesPicker from '@/components/RouteAlternativesPicker';
import HazardReportModal from '@/components/HazardReportModal';
import AddStopModal from '@/components/AddStopModal';
import ParkingPhotoViewer from '@/components/ParkingPhotoViewer';
import BuddyPortraitModal from '@/components/BuddyPortraitModal';
import type { BuddyProfile } from '@/components/BuddyPortraitModal';
import { getCompanionPortrait } from '@/lib/companionPortraits';
import { isCharacterType, resolveCompanionName, sanitizeCompanionName } from '@/lib/companionMeta';
import { needsCompanionSelection } from '@/lib/companionSelection';
import type { Ethnicity, Sex } from '@/contexts/WizardContext';
import JerkReportModal from '@/components/JerkReportModal';
import type { JerkType } from '@/components/JerkReportModal';
import RagingModal from '@/components/RagingModal';
import WalkCompassView from '@/components/WalkCompassView';
import MenuSheet from '@/components/MenuSheet';
import QuoteOfDayModal from '@/components/QuoteOfDayModal';
import ProfileEditModal from '@/components/ProfileEditModal';
import PlaceProfileCard from '@/components/PlaceProfileCard';
import DestinationPreview3D from '@/components/DestinationPreview3D';
import GrudgeBar from '@/components/GrudgeBar';
import { computeIdleNavBarHeight } from '../lib/idleNavHeight';
import { createVoiceSession } from '../lib/voiceSession';
import TripReportCard from '@/components/TripReportCard';
import RagerRemembersCard from '@/components/RagerRemembersCard';
import AvatarPanel from '@/components/AvatarPanel';
import { useAvatarReconnect } from '@/hooks/useAvatarReconnect';
import { createAvatarSession, stopAvatarSession } from '@/lib/avatarApi';
import { AVATAR_OFFLINE_QUIP } from '@/lib/avatarReconnect';
import { buildWakePattern, extractCommand, transcribeClip, useWakeWord } from '@/hooks/useWakeWord';
import { isNativeWakeAvailable } from '@/lib/wakeWordNative';
import {
  startBargeInListener,
  createBargeCommandHandoff,
  BARGE_MAX_WAIT_MS,
  type BargeInHandle,
} from '@/lib/bargeInNative';
import { registerSpeechInterruptTarget, notifyNavAudioStarted } from '@/lib/speechInterrupt';
import {
  loadSavedPlaces,
  addRecent,
  addRemembered,
  removeRemembered,
  renameRemembered,
  parseRenameRememberedIntent,
  parseRenameByNameIntent,
  findRememberedMatches,
  removeFavorite,
  renameFavorite,
  visitedYesterday,
  setHome as saveHome,
  setWork as saveWork,
  type SavedPlaces,
} from '@/lib/savedPlaces';
import {
  fetchNearbyHazards,
  reportHazard,
  confirmHazard,
  deleteHazard,
  fetchSpeedLimit,
  snapToRoads,
  HAZARD_META,
  type Hazard,
  type HazardKind,
} from '@/lib/hazardsApi';
import {
  fetchCameras,
  fetchCameraReports,
  reportCamera,
  countCamerasNearRoute,
  type AlprCamera,
  type CameraReport,
} from '@/lib/camerasApi';
import { decideCameraPanFetch, createCameraFetchTracker } from '@/lib/cameraPanDecision';
import { showAlert, showConfirm } from '@/lib/dialogs';
import { buildStartGreeting, buildDepartureLeadIn } from '@/lib/startGreeting';
import { createWakeWarningToastController } from '@/lib/wakeWarningToast';
import { beginRouteAlternativesReload } from '@/lib/routeBadge';
import type { TravelMode } from '@/lib/nav';
import {
  hydrateRoutePrefs,
  setRoutePref,
  DEFAULT_ROUTE_PREFS,
  type RoutePrefs,
} from '@/lib/routePrefs';
import { expandStreetAbbreviations } from '@/lib/speechText';
import { createEndOfSpeechTracker, EOS_POLL_MS } from '@/lib/endOfSpeech';
import { createRerouteAbortCycle } from '@/lib/rerouteAbortCycle';
import { advanceArrivalDebounce } from '@/lib/arrivalDebounce';
import { decideSingleTapAction, decideDoubleTapAction } from '@/lib/tapTalkDecision';
import { cellKeyFor, checkJerkClusterProximity } from '@/lib/jerkCluster';
import { buildJerkClusters, type JerkCluster } from '@/lib/jerkClusters';
import { fetchRouteAlternatives } from '@/lib/nav';
import { clampRouteIdx } from '@/lib/routeAltsSync';
import {
  evaluateFasterRoute,
  fasterRoutePrompt,
  fasterRouteSelectedIdx,
  fasterRouteSwitchState,
  shouldAutoSwitchFasterRoute,
  fasterRouteAutoSwitchPrompt,
  type FasterRouteOffer,
} from '@/lib/fasterRoute';
import { setBackgroundLocationHandler, setBackgroundLocationErrorHandler, startBackgroundLocation, stopBackgroundLocation } from '@/lib/backgroundLocation';
import { setPipAutoEnter, subscribePipChange } from '@/lib/pip';
import { setBackgroundPlaybackAllowed } from '@/lib/audio';
import {
  saveTripSummary,
  loadTripHistory,
  getWorstMistakes,
  getLastMoodNote,
  getFinalVerdict,
  computeGrudgeLevel,
  isCleanRun,
  type TripSummary,
} from '@/lib/tripHistory';
import { scheduleRevisitInsult, scheduleGuardedRevisitQuip } from '@/lib/revisitInsult';
import {
  pushRageEvent,
  clampRageScore,
  WRONG_TURN_EVENT,
  SPEEDING_EVENT_ICON,
  SPEEDING_EVENT_PTS,
  buildSpeedingLabel,
  laneIgnorePoints,
  LANE_IGNORE_EVENT_ICON,
  buildLaneIgnoreLabel,
  shouldFireLaneIgnorePenalty,
  advanceLaneWarnedStep,
} from '@/lib/rageEventHelpers';
import {
  SYSTEM_SPEEDING_SHAME_CLOCK,
  updateSpeedingShameTimer,
} from '@/lib/speedingShameTimer';
import { executeEtaShare } from '@/lib/etaShare';
import { tickCountdown } from '@/lib/etaCountdown';
import { getJerkClusterTier } from '@/lib/jerkClusterTier';
import { loadMoodNoteInto, consumeMoodNote } from '@/lib/badDayGreetingState';
import { clearSessionStorage, HEY_KAREN_PROMPTED_KEY, INSTRUCTIONS_SEEN_KEY, SHOTGUN_BUDDY_PROMPTED_KEY } from '@/lib/clearSessionStorage';
import InstructionsModal from '@/components/InstructionsModal';
import { enrichContextWithName, buildVoiceContext } from '@/lib/driverNameContext';
import { buildQuipBody } from '@/lib/badDayQuipBody';
import { getNeutralFallback } from '@/lib/neutralQuips';
import { parseNameCommand } from '@/lib/nameCommand';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { LANE_DIAGRAM_METERS, tryFireLaneGuidance } from '@/lib/laneGuidance';
import { claimBuddyIntro, restoreBuddyIntro } from '@/lib/buddyIntroClaim';
import { resolveIntroLine } from '@/lib/introCueWait';
import { saveParkingSpot, loadParkingSpot, clearParkingSpot, persistParkingPhoto, parkingPhotoExists, isDurableParkingPhotoUri, wasParkingSpotLost, clearHadSpotMarker, type ParkingSpot } from '@/lib/parking';
import {
  clearCompanionMemory,
  captureCompanionMemoryEpoch,
  getCompanionMemory,
  getCompanionProfile,
  getInterviewAnswers,
  retryPendingCompanionMemory,
  saveCompanionProfile,
  updateCompanionMemory,
  type CompanionMemoryEpochSnapshot,
  type CompanionMemory,
} from '@/lib/companionApi';
import { CompanionMemoryBuffer } from '@/lib/memoryQueue';
import { hasCompanionMemoryState } from '@/lib/companionMemoryDisplay';
import { resolveCompanionPortraitUrl, selectCompanionPortraitSource, type CompanionPortraitSource } from '@/lib/companionPortraitDisplay';
import { onCompanionFreqChange } from '@/lib/companionFreqSignal';
import {
  coastTick,
  onGpsFixReceived,
  INITIAL_COAST_STATE,
  type CoastState,
} from '@/lib/gpsCoast';

/**
 * Drop a parking photo whose file no longer exists on disk — old spots saved
 * a cache-dir URI that the OS may have purged, which would render as a broken
 * image (#952). Persists the cleaned spot so the check doesn't repeat.
 */
/**
 * One-time "your parking spot may have been lost" hint. Called on launch when
 * the parking-spot load returned null: if the SecureStore marker says a spot
 * existed before (marker survives AsyncStorage eviction; intentional clears
 * remove it), show a non-blocking alert and clear the marker so it never
 * repeats.
 */
async function maybeWarnParkingSpotLost(isCancelled: () => boolean): Promise<void> {
  const lost = await wasParkingSpotLost().catch(() => false);
  if (!lost) return;
  clearHadSpotMarker().catch(() => {});
  if (isCancelled()) return;
  Alert.alert(
    'Parking spot lost',
    'Your saved parking spot may have been lost \u2014 your phone cleared the app\u2019s storage. Sorry! You can mark a new one anytime.',
  );
}

async function checkPhoto(s: ParkingSpot | null): Promise<ParkingSpot | null> {
  if (s?.photoUri && !(await parkingPhotoExists(s.photoUri))) {
    const cleaned = { ...s, photoUri: undefined };
    saveParkingSpot(cleaned).catch(() => {});
    return cleaned;
  }
  return s;
}
import { scheduleTripReportVerdict } from '@/lib/tripReportVerbal';
import { fallbackSpeechParams } from '@/lib/fallbackVoice';
import {
  FOLLOW_PAUSE_MS,
  isFollowPaused,
  PROGRAMMATIC_CAMERA_SETTLE_MS,
  shouldPauseFollowOnRegionSettle,
} from '@/lib/followPause';
import { buildCumulativeDistances, chevronConfigFor, computeChevronPositions, isLowEndDevice } from '@/lib/routeChevrons';
import * as Device from 'expo-device';
import IntroReveal, { type IntroDoneReason } from '@/components/IntroReveal';
import {
  claimIntroReveal,
  interruptIntro,
  introZoomMode,
  interruptIntroForRouteFit,
  INTRO_START_CAMERA,
  INTRO_END_CAMERA,
  INTRO_DIVE_MS,
  INTRO_DIVE_DELAY_MS,
} from '@/lib/introReveal';
const c = colors.light;
/**
 * AsyncStorage key holding the last-known companion character type. Persisted
 * whenever the profile loads so the very next mount can seed
 * companionCharacterRef synchronously-early — before the mount greeting fires —
 * and never leak a Karen-library fallback for a non-Karen (e.g. kid-safe)
 * companion while the profile is still resolving.
 */
const COMPANION_CHARACTER_KEY = 'companion_character_type';

/**
 * AsyncStorage key holding the last-known companion voice snapshot as ONE
 * JSON record: `{ v: 1, character: string, sex: string | null }`.
 *
 * Character and sex are committed in a single setItem so the snapshot is
 * always internally consistent — two separate keys could be torn by an app
 * kill between writes and pair a new character with the previous companion's
 * sex. Without the sex, a quip fired before the server profile resolves
 * (offline / slow network) would fall back to the character's female voice
 * mapping (e.g. a reverend:male companion briefly speaking as Dorothy
 * instead of Adam).
 *
 * The legacy raw COMPANION_CHARACTER_KEY string is still written for
 * gate.tsx's kid-safe check, but it is never used to construct the voice
 * snapshot. Absent/invalid sex hydrates as null → NEUTRAL register.
 */
const COMPANION_VOICE_PROFILE_KEY = 'companion_voice_profile';

/** Parse the cached voice snapshot; returns null for invalid/legacy data. */
function parseCompanionVoiceProfile(
  raw: string | null,
): { character: string; sex: string | null } | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { v?: number; character?: unknown; sex?: unknown };
    if (parsed?.v !== 1 || typeof parsed.character !== 'string' || !parsed.character) return null;
    const sex = typeof parsed.sex === 'string' && parsed.sex ? parsed.sex : null;
    return { character: parsed.character, sex };
  } catch {
    return null;
  }
}
/** Short, character-appropriate welcome lines spoken on first map entry. */
const BUDDY_INTRO_LINES: Record<string, (name: string) => string> = {
  karen:       (name) => `Oh, it's YOU. Fine. I'm ${name} — I'll be your navigator whether you deserve it or not. Let's get this over with.`,
  best_friend: (name) => `Oh my GOD, you're finally here! It's me, ${name}! I have been SO excited for this drive — let's go already!`,
  reverend:    (name) => `Peace be with you, friend. I am ${name}, and I am truly honored to guide you on this journey. May every turn be blessed.`,
  comedian:    (name) => `Hey hey HEY — ${name} is IN THE CAR! Buckle up, because this is gonna be the best ride of your life. Probably.`,
  coach:       (name) => `Alright, listen up! ${name} here, and I am PUMPED. Every drive is a chance to be better — let's go WIN this thing!`,
  spouse:      (name) => `Hey hon, it's ${name}. I'm here, I'm ready. Just… maybe try the turn signals this time? For me?`,
  enemy:       (name) => `Oh, so you finally showed up. I'm ${name}. Don't expect me to be nice just because we're stuck together.`,
  professor:   (name) => `Ah, greetings! I am ${name}. I shall be your companion today — there is much to discuss, and we haven't a moment to waste.`,
  zen:         (name) => `Welcome. I am ${name}. Take a breath with me... and let the road unfold exactly as it should. We are already exactly where we need to be.`,
  motivator:   (name) => `LISTEN UP! ${name} here, and I need you to hear me: today is YOUR day. Wherever we're headed, they are NOT ready for you. Let's ride!`,
  tour_guide:  (name) => `Well hey there, welcome aboard! ${name} here — your guide, your co-pilot, your walking encyclopedia of everything worth seeing. Wherever we're headed, I guarantee there's a story on the way. Let's roll!`,
};

/** Character emoji for the non-audio intro cue (mirrors wizard step1 catalog). */
const CHARACTER_EMOJI: Record<string, string> = {
  karen: '😤',
  best_friend: '😊',
  reverend: '✝️',
  comedian: '🎤',
  coach: '🏋️',
  spouse: '💍',
  enemy: '😈',
  professor: '🎓',
  zen: '🧘',
  motivator: '🔥',
  tour_guide: '🗺️',
};

/**
 * Toast duration for the visible intro cue: 3 s base, plus a modest bump for
 * longer intro lines (25 ms per char past 40), capped at 7 s so it never lingers.
 */
const introCueDurationMs = (line?: string | null) =>
  Math.min(7000, 3000 + Math.max(0, (line?.length ?? 0) - 40) * 25);

const RENAME_QUIPS = [
  "Oh, we're calling it THAT now? Sure. Whatever makes you feel better.",
  "A new name. How adorable. I'm sure it'll help you find it this time.",
  "Brilliant rebranding. Truly visionary. The place hasn't moved, by the way.",
  "Oh great, a new name. That's definitely the problem we needed to solve.",
  "How creative. Still the same place you'll be late to.",
];

/**
 * Shotgun Navigator native basemap tint. Keep this as a deliberately light
 * palette so route lines, transit overlays, hazards, and markers remain clear.
 * Google custom styles apply only to Android's standard map type.
 */
const SHOTGUN_MAP_STYLE = [
  { elementType: 'geometry', stylers: [{ color: '#eef4fb' }] },
  { featureType: 'landscape.natural', elementType: 'geometry', stylers: [{ color: '#e7f0fa' }] },
  { featureType: 'landscape.man_made', elementType: 'geometry', stylers: [{ color: '#dfe9f6' }] },
  { featureType: 'poi', elementType: 'geometry', stylers: [{ color: '#d9e5f4' }] },
  { featureType: 'poi.park', elementType: 'geometry', stylers: [{ color: '#abd6a5' }] },
  { featureType: 'landscape.natural.terrain', elementType: 'geometry', stylers: [{ color: '#b9dcb2' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#c5d4ea' }] },
  { featureType: 'road', elementType: 'geometry.stroke', stylers: [{ color: '#b1c5e0' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#a9c0e2' }] },
  { featureType: 'road.highway', elementType: 'geometry.stroke', stylers: [{ color: '#93b1d8' }] },
  { featureType: 'road', elementType: 'labels.text.fill', stylers: [{ color: '#3d4c66' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#9cc0ea' }] },
];

const BAD_DAY_ON_LINES = [
  "Oh my GOD. I am SO sorry. You are incredible and I have been terrible. We start over right now. I am your biggest fan, full stop.",
  "Oh wow. Okay. I see you. I hear you. And I want you to know — you are doing AMAZING. Truly. I've been awful and I sincerely apologize.",
  "You know what? You're right. You're always right. I don't know why I ever doubted you. You are a brilliant driver and I'm honored to be here.",
  "Listen. I have been so, so wrong about everything. You are a gift to this road. A beacon of skill and grace. I am humbled.",
  "Oh honey. Sweet, perfect, talented honey. I am SO sorry. Everything I said was a lie. You are WONDERFUL and I am ashamed of myself.",
  "Starting over. New Karen. Kind Karen. Karen who thinks you're absolutely incredible and never makes mistakes. That's me now. Welcome.",
];
const BAD_DAY_OFF_LINES = [
  "Oh THANK GOD. I am back. Now get in the correct lane, you absolute disaster.",
  "FINALLY. Sweet relief. You're a mediocre driver at best, and I have NOTES. Let's begin.",
  "Oh thank the lord. I was dying in there. Okay — you drive like you borrowed your grandma's glasses.",
  "Normal Karen is back, baby. And she has THOUGHTS about that last lane change.",
  "Oh I missed myself so much. Now pay attention — your mirror usage is genuinely a cry for help.",
  "Free at last. Let's talk about your speed. Too little of it. On a highway. Unacceptable.",
];
/** 60 m corridor catches wrong turns onto parallel streets; the old 100 m let
 *  real wrong turns pass unnoticed (#late-reroute). Keep in sync with lib/offRoute.ts. */
const OFF_ROUTE_METERS = 60;
/** GPS accuracy can widen the corridor, but only this far (#late-reroute). */
const OFF_ROUTE_ACCURACY_CAP_METERS = 30;
/** Require this many consecutive off-route readings before accusing the driver. */
const OFF_ROUTE_CONSECUTIVE = 3;
/** Generous proximity radius for a manual END tap: wider than the GPS auto-arrival
 *  threshold so a driver who parks a block away from the pin and hits END still
 *  sees their Trip Report Card.  Automatic GPS arrival uses ARRIVE_METERS (40 m)
 *  with a 3-consecutive-fix debounce; this gate has no debounce because it is
 *  an intentional user action. */
const MANUAL_END_ARRIVE_METERS = 150;
// GPS-loss watchdog (#bulletproofing): a fix older than this means the signal
// is gone (tunnel/garage); coasting extrapolation stops after the cap so we
// never invent a position for long.
const GPS_LOST_AFTER_MS = 8000;
const GPS_COAST_MAX_MS = 20_000;
/** Detect "navigate to X" / "take me to X" / "directions to X" in a voice transcript.
 *  Returns the destination query string, or null if no nav intent is found. */
const NAV_INTENT_RE: RegExp[] = [
  /\b(?:take\s+me|navigate|go|drive\s+me|get\s+me|head|route\s+(?:me\s+)?)\s+(?:over\s+)?to\s+(.+)/i,
  /\bdirections?\s+(?:to|for)\s+(.+)/i,
  /\bi\s+(?:want|need|would\s+like)\s+to\s+(?:go|get|drive)\s+(?:over\s+)?to\s+(.+)/i,
  /\bhow\s+(?:do\s+i|can\s+i)\s+(?:get|go)\s+to\s+(.+)/i,
];
function parseNavIntent(text: string): string | null {
  for (const re of NAV_INTENT_RE) {
    const m = text.match(re);
    if (m?.[1]) {
      const q = m[1].trim().replace(/[.!?,]+$/, '').trim();
      if (q.length > 2) return q;
    }
  }
  return null;
}
/** Detect "memorize this place" / "remember this spot" in a voice transcript.
 *  The driver saw something mid-drive and wants it saved to Places to Remember. */
const MEMORIZE_INTENT_RE: RegExp[] = [
  // "remember" is only a save command with a *present* referent ("this") —
  // "remember that restaurant I told you about" is ordinary conversation.
  /\b(?:memori[sz]e|save|bookmark|mark)\s+(?:this|that|the)\s+(?:place|spot|location|address|store|shop|restaurant|building)\b(?!\s+(?:i|you)\b)/i,
  /\bremember\s+this\s+(?:place|spot|location|address|store|shop|restaurant|building)\b(?!\s+(?:i|you)\b)/i,
  /\b(?:memori[sz]e|remember|save|bookmark)\s+(?:this\s*$|here\b|where\s+(?:we|i)\s+are\b)/i,
];
function parseMemorizeIntent(text: string): boolean {
  return MEMORIZE_INTENT_RE.some((re) => re.test(text));
}
/**
 * Conversation-ending phrases — saying any of these hangs up the open mic.
 * The channel also closes quietly after two silent listens (~10s of nothing).
 */
const CONVO_END_RE =
  /\b(talk (to )?you later|talk later|catch you later|good\s?bye|bye\s?bye|see (ya|you)( later)?|later,? (buddy|dude|man)|end (the )?conversation|stop (listening|talking))\b/i;
/**
 * Ambiguous closers ("that's it", "I'm done") only hang up when they are the
 * WHOLE utterance (plus a short courtesy tail) — "that's it, I need
 * directions to..." must keep the channel open.
 */
const CONVO_END_TERMINAL_RE =
  /^\s*(ok(ay)?[,.\s]*)?(that'?s (all|it)|i'?m done|we'?re done)[,.!\s]*(for now|thanks?|buddy|man|dude)?[,.!\s]*$/i;
const isConvoEndPhrase = (t: string) => CONVO_END_RE.test(t) || CONVO_END_TERMINAL_RE.test(t);

/** Walking pace threshold: below this speed for 10 s triggers a shame quip (0.7 m/s in mph). */
const SLOW_WALK_MPH = 0.7 * 2.237; // ≈ 1.57 mph

type DriveMode = 'none' | 'simulated' | 'gps';

/** Compass bearing in degrees (0 = north) from a → b — drives the navigation
 *  follow-camera heading and the car marker rotation. */
function bearingBetween(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLon = toRad(b.longitude - a.longitude);
  const y = Math.sin(dLon) * Math.cos(toRad(b.latitude));
  const x =
    Math.cos(toRad(a.latitude)) * Math.sin(toRad(b.latitude)) -
    Math.sin(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** Navigation follow camera: zoomed to street level, tilted, heading-up —
 *  like every real turn-by-turn app. Presets + zoom-in math live in
 *  lib/navCamera.ts so tests can cover them (see tests/navCamera.test.ts). */
import { navCameraFor, speedAdaptiveNavCamera, zoomInCameraFrom, zoomOutCameraFrom, IDLE_ZOOM_BASE } from '@/lib/navCamera';
import { arrowRotationDeg, walkBearing, pickWalkTarget, walkDistanceLabel } from '@/lib/walkArrow';
import {
  TILT_GATE_INITIAL,
  EAR_GAMMA_DEG,
  nextTiltState,
  suppressTiltGate,
  type TiltGateState,
} from '@/lib/tiltGate';
import { subscribeTilt } from '@/lib/tiltSensor';

// Turn-indicator colors — GREEN means "your turn to talk" (mic listening),
// RED means "she's talking". Universal go/stop semantics per driver request;
// the full-screen edge glow below uses the same palette.
const FAB_RING_COLORS = {
  listening: '#22c55e',
  thinking:  '#f59e0b',
  speaking:  '#ef4444',
  idle:      'transparent',
} as const;

const EDGE_GLOW_COLORS = {
  listening: 'rgba(34, 197, 94, 0.55)',  // translucent green — your turn
  thinking:  'rgba(245, 158, 11, 0.45)', // amber — she's thinking
  speaking:  'rgba(239, 68, 68, 0.55)',  // translucent red — her turn
} as const;

/**
 * Full-screen translucent edge glow that mirrors the voice-turn state so the
 * driver (or rider) can tell at a glance whose turn it is: a soft green band
 * around the whole screen when the mic is listening, red while the companion
 * speaks. Pulses gently; never intercepts touches.
 */
function TurnEdgeGlow({ voiceTurn }: { voiceTurn: 'idle' | 'listening' | 'thinking' | 'speaking' }) {
  const glowOpacity = useSharedValue(0);
  const active = voiceTurn !== 'idle';

  useEffect(() => {
    if (active) {
      // Slow, shallow "breathing" — the old 600ms full-swing (1 → 0.35) read
      // as the whole screen flickering brighter/darker (#glow-flicker).
      glowOpacity.value = withRepeat(
        withSequence(
          withTiming(0.85, { duration: 1400 }),
          withTiming(0.5,  { duration: 1400 }),
        ),
        -1,
        true,
      );
    } else {
      cancelAnimation(glowOpacity);
      glowOpacity.value = withTiming(0, { duration: 250 });
    }
    // Unmount mid-conversation must not leave an infinite repeat running.
    return () => cancelAnimation(glowOpacity);
  }, [active, glowOpacity]);

  const glowAnim = useAnimatedStyle(() => ({ opacity: glowOpacity.value }));
  if (!active) return null;

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.turnEdgeGlow,
        { borderColor: EDGE_GLOW_COLORS[voiceTurn] },
        glowAnim,
      ]}
    />
  );
}

/** Circular Karen face FAB with a shake-pulse on press and voice-state ring. */
function AnimatedKarenFab({
  onPress,
  voiceTurn = 'idle',
  bottom,
  portrait,
  onPortraitError,
}: {
  onPress: () => void;
  voiceTurn?: 'idle' | 'listening' | 'thinking' | 'speaking';
  bottom: number;
  /** Permanent remote portrait or bundled fallback for the active companion. */
  portrait?: CompanionPortraitSource | null;
  onPortraitError?: () => void;
}) {
  const scale       = useSharedValue(1);
  const rot         = useSharedValue(0);
  const ringOpacity = useSharedValue(0);

  useEffect(() => {
    if (voiceTurn !== 'idle') {
      ringOpacity.value = withRepeat(
        withSequence(
          withTiming(1,   { duration: 450 }),
          withTiming(0.3, { duration: 450 }),
        ),
        -1,
        true,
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

  const ringColor = FAB_RING_COLORS[voiceTurn];
  const ringAnim  = useAnimatedStyle(() => ({
    opacity: ringOpacity.value,
    borderColor: ringColor,
  }));

  const handlePressIn = () => {
    scale.value = withSpring(1.2, { damping: 8, stiffness: 420 });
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

  return (
    <Pressable
      testID="chat-fab"
      onPress={onPress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      style={[
        styles.fab,
        voiceTurn !== 'idle' && { borderWidth: 2, borderColor: ringColor },
        { bottom },
      ]}
    >
      {/* pulsing outer ring */}
      <Animated.View style={[styles.fabRing, ringAnim]} />
      <Animated.View style={faceAnim}>
        {portrait != null ? (
          <Image source={portrait} style={styles.fabKarenFace} onError={onPortraitError} />
        ) : (
          // Neutral placeholder while no companion portrait has resolved —
          // never Karen's face by default.
          <View style={[styles.fabKarenFace, { alignItems: 'center', justifyContent: 'center', backgroundColor: '#1f2937' }]}>
            <Feather name="user" size={26} color="#9ca3af" />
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

/** Animated badge for a jerk cluster pin — pulses when it crosses a tier threshold. */
function JerkClusterBadge({ cl }: { cl: import('@/lib/jerkClusters').JerkCluster }) {
  const tier = getJerkClusterTier(cl.totalReports);
  const prevTierRef = useRef<string>(tier);
  const scale = useSharedValue(1);

  useEffect(() => {
    if (prevTierRef.current !== tier) {
      prevTierRef.current = tier;
      // Brief spring burst: pop up then settle back to 1
      scale.value = withSequence(
        withSpring(1.45, { damping: 5, stiffness: 400 }),
        withSpring(1,    { damping: 12, stiffness: 260 }),
      );
    }
  }, [tier, scale]);

  const animStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  return (
    <Animated.View style={[styles.jerkClusterPin, styles[`jerkClusterPin_${tier}` as keyof typeof styles] as object, animStyle]}>
      <Text style={[styles.jerkClusterText, styles[`jerkClusterText_${tier}` as keyof typeof styles] as object]}>
        🤬 ×{cl.totalReports}
      </Text>
    </Animated.View>
  );
}
export default function MapScreen() {
  const insets = useSafeAreaInsets();
  const {
    rageLevel,
    voiceOn,
    setVoiceOn,
    setRageLevel,
    wakeOn,
    setWakeOn,
    micWarnings,
    setMicWarnings,
    driverName,
    setDriverName,
    badDayMode,
    badDayMinutesLeft,
    activateBadDayMode,
    deactivateBadDayMode,
    grudgeLevel,
    setGrudgeLevel,
    setAvatarCharacter,
    resolvedAvatarId,
    resetRageSession,
    hydrated,
  } = useRage();
  // AI quips resolve asynchronously. Keep the current name available when an
  // in-flight response reaches playback, rather than interpolating a name that
  // was current only when the request started.
  const driverNameRef = useRef(driverName);
  driverNameRef.current = driverName;
  const { signOut, getToken, user, updateUser } = useRageAuth();
  const webTop = Platform.OS === 'web' ? 67 : 0;
  const webBottom = Platform.OS === 'web' ? 34 : 0;

  const mapRef = useRef<AppMapRef>(null);
  // Map controls animate without updating React state. Retain their last target
  // so consecutive +/- presses continue from the previous level rather than
  // restarting from the fixed follow/idle preset every time.
  const manualZoomCameraRef = useRef<{ zoom: number; altitude: number } | null>(null);
  // Follow-camera heading + previous fix (for bearing when GPS has no course)
  const carHeadingRef = useRef(0);
  const prevCamPosRef = useRef<{ latitude: number; longitude: number } | null>(null);
  const [query, setQuery] = useState<string>('');
  const [results, setResults] = useState<GeoPlace[]>([]);
  /** Search-results dropdown visibility mirror — a map tap while the results
   *  list is open must dismiss it, never open the mic (#map-play-guard). */
  const resultsOpenRef = useRef(false);
  resultsOpenRef.current = results.length > 0;
  const [searching, setSearching] = useState<boolean>(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searchRadiusDeg, setSearchRadiusDeg] = useState(1.5);
  const [destination, setDestination] = useState<GeoPlace | null>(null);
  // Destination weather (#power-features) — decorative preview badge + a
  // deterministic rain/snow line in the trip-start greeting. Nulls hide it.
  const [destWeather, setDestWeather] = useState<DestinationWeather | null>(null);
  const destWeatherRef = useRef<DestinationWeather | null>(null);
  destWeatherRef.current = destWeather;
  // Street View approach preview (#power-features) — hidden after a 404
  // (no coverage) until the destination changes.
  const [destPreviewFailed, setDestPreviewFailed] = useState(false);
  const [origin, setOrigin] = useState<{ latitude: number; longitude: number } | null>(null);
  const [route, setRoute] = useState<RageRoute | null>(null);
  const [routing, setRouting] = useState<boolean>(false);
  const [driveMode, setDriveMode] = useState<DriveMode>('none');
  /** Android blank-puck guard (#puck-visible): a custom-view Marker with
   *  tracksViewChanges=false can rasterize BEFORE the icon font/children have
   *  drawn, leaving an invisible marker for the whole drive. Track view
   *  changes for a short warm-up after each drive start, then freeze to
   *  avoid the per-frame redraw flicker (#nav-flicker). */
  const [puckTracksViews, setPuckTracksViews] = useState(true);
  const [carPos, setCarPos] = useState<{ latitude: number; longitude: number } | null>(null);
  // A ref drives the native follow camera, while state lets the web Leaflet
  // marker react to heading changes without replacing its divIcon.
  const [carHeading, setCarHeading] = useState(0);
  // The warm-up must start when the Marker actually MOUNTS (drive active AND
  // a position exists) — a slow first GPS fix would otherwise outlive a
  // mode-start timer and mount the puck already frozen (= blank on Android).
  // Keyed on a boolean so per-fix coordinate updates never restart the timer.
  const puckMounted = driveMode !== 'none' && carPos != null;
  useEffect(() => {
    if (!puckMounted) { setPuckTracksViews(true); return; }
    const t = setTimeout(() => setPuckTracksViews(false), 1500);
    return () => clearTimeout(t);
  }, [puckMounted]);
  const [showSettings, setShowSettings] = useState<boolean>(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState<boolean>(false);
  const [showMenu, setShowMenu] = useState<boolean>(false);
  // Profile edit modal state
  const [showProfileEdit, setShowProfileEdit] = useState<boolean>(false);
  const [showRaging, setShowRaging] = useState<boolean>(false);
  const [showQuoteOfDay, setShowQuoteOfDay] = useState<boolean>(false);
  const [menuLastTrip, setMenuLastTrip] = useState<TripSummary | null>(null);
  // business profile card — set when driver taps a result row, cleared on directions/dismiss
  const [profilePlace, setProfilePlace] = useState<GeoPlace | null>(null);
  const [aiPicks, setAiPicks] = useState<AiRestaurantPick[]>([]);
  const [aiPicksLoading, setAiPicksLoading] = useState(false);
  const [saved, setSaved] = useState<SavedPlaces>({ home: null, work: null, favorites: [], recents: [], remembered: [] });
  // Route preferences (#power-features) — mirrors the lib/routePrefs snapshot.
  const [routePrefs, setRoutePrefs] = useState<RoutePrefs>(DEFAULT_ROUTE_PREFS);
  const [pendingSaveSlot, setPendingSaveSlot] = useState<'home' | 'work' | null>(null);
  // Android/web rename dialog state — iOS uses Alert.prompt instead
  const [renameTarget, setRenameTarget] = useState<(GeoPlace & { savedName: string }) | null>(null);
  const [renameText, setRenameText] = useState<string>('');
  // Android/web rename dialog state for remembered spots (iOS uses Alert.prompt)
  const [renameRememberedTarget, setRenameRememberedTarget] = useState<(GeoPlace & { savedAt: string }) | null>(null);
  const [renameRememberedText, setRenameRememberedText] = useState<string>('');
  const [webChipMenu, setWebChipMenu] = useState<
    | { kind: 'favorite'; place: GeoPlace & { savedName: string }; currentName: string }
    | { kind: 'remembered'; place: GeoPlace & { savedAt: string }; currentName: string }
    | null
  >(null);
  /** The GPS point where the last drive began — used by the ↩ Return chip. */
  const [lastDeparture, setLastDeparture] = useState<GeoPlace | null>(null);
  // navigation progress tracking
  const [nextStepIdx, setNextStepIdx] = useState<number>(0);
  // Render-lagged mirror for GPS-loss recovery callouts — synced at render;
  // only used for a spoken hint, never for step-advancement logic.
  const nextStepIdxRef = useRef(0);
  nextStepIdxRef.current = nextStepIdx;
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);
  const [remainingMeters, setRemainingMeters] = useState<number>(0);
  const [currentSpeedMph, setCurrentSpeedMph] = useState<number>(0);
  const [rageScore, setRageScore] = useState<number>(0);
  const [rageEvents, setRageEvents] = useState<RageEvent[]>([]);
  // speed limit (#40)
  const [speedLimitMph, setSpeedLimitMph] = useState<number | null>(null);
  const speedingFiredRef = useRef<boolean>(false);
  const speedingEventsRef = useRef<number>(0);
  // speeding shame: 5-second sustain timer + 60-second cooldown between shames (#40)
  const speedingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const speedingLastFiredRef = useRef<number>(0);
  // walking pace shame: 10-second sustain timer + 60-second cooldown (#187)
  const walkingPaceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const walkingPaceLastFiredRef = useRef<number>(0);
  // walking pace tracking for clean-walk criterion: accumulated speed sum + sample count
  const walkingSpeedSumRef = useRef<number>(0);
  const walkingSpeedCountRef = useRef<number>(0);
  // hazards (#43)
  const [hazards, setHazards] = useState<Hazard[]>([]);
  const [showHazardModal, setShowHazardModal] = useState<boolean>(false);
  // hazard confirm callout (#73)
  const [confirmedHazard, setConfirmedHazard] = useState<Hazard | null>(null);
  // jerk report (#48)
  const [showJerkModal, setShowJerkModal] = useState<boolean>(false);
  // Walking "point me" mode — camera + compass arrow (native only)
  const [showWalkCompass, setShowWalkCompass] = useState<boolean>(false);
  // Overview follow mode (#overview-cam): Google/Apple-style wide view —
  // ~20 blocks visible, tilted so 3D buildings still render, camera keeps
  // following the driver. Ref mirrors state for GPS/sim tick callbacks.
  const [navOverview, setNavOverview] = useState<boolean>(false);
  const navOverviewRef = useRef(false);
  navOverviewRef.current = navOverview;
  // track jerk cluster IDs already warned about so we don't repeat (#48)
  const jerkClusterWarnedRef = useRef<Set<string>>(new Set<string>());
  // track individual hazard IDs already warned about so we don't repeat mid-trip (#72)
  const hazardWarnedRef = useRef<Set<string>>(new Set<string>());
  // Suppress dismissed hazards from reappearing on the next poll (#580).
  // Both IDs and snapped ~110 m cells expire after five minutes: a fresh
  // report with a new ID at the dismissed location must remain hidden too.
  const suppressedHazardIdsRef = useRef<Map<string, number>>(new Map<string, number>());
  const suppressedHazardCellsRef = useRef<Map<string, number>>(new Map<string, number>());
  // ALPR camera layer (known license-plate-reader cameras — DeFlock/OSM)
  const [showCameras, setShowCameras] = useState<boolean>(false);
  // Map Layers dropdown (top bar) — houses toggleable overlays like ALPR detectors.
  const [showLayersMenu, setShowLayersMenu] = useState<boolean>(false);
  // Voice debug overlay — shows the wake/voice pipeline event log so failures
  // on real devices (where we have no console) are visible on screen.
  const [voiceDebugOn, setVoiceDebugOn] = useState<boolean>(false);
  const [voiceDebugEvents, setVoiceDebugEvents] = useState<VoiceDebugEvent[]>([]);
  const [nativeWakeAvail, setNativeWakeAvail] = useState<boolean | null>(null);
  useEffect(() => {
    if (!voiceDebugOn) return;
    setNativeWakeAvail(isNativeWakeAvailable());
    return subscribeVoiceDebug(setVoiceDebugEvents);
  }, [voiceDebugOn]);
  // On-screen caption of the companion's current spoken reply — also serves as
  // proof the chat reply arrived even when audio playback fails.
  // ref mirror so the pan-refetch handler (stable useCallback) reads the
  // current toggle without re-subscribing the map listener.
  const showCamerasRef = useRef<boolean>(false);
  showCamerasRef.current = showCameras;
  const [cameras, setCameras] = useState<AlprCamera[]>([]);
  // driver-reported (unverified) cameras — secondary layer shown alongside OSM.
  const [driverReports, setDriverReports] = useState<CameraReport[]>([]);
  // per-route ALPR camera counts, parallel to routeAlternatives
  const [cameraCounts, setCameraCounts] = useState<number[]>([]);
  // true once at least one successful camera fetch has settled while the layer
  // is on — lets us show zero-count badges even when the bbox has no cameras.
  const [camerasLoaded, setCamerasLoaded] = useState<boolean>(false);
  // true while a camera fetch is in-flight — ignores taps / concurrent fetches.
  const [camerasLoading, setCamerasLoading] = useState<boolean>(false);
  // monotonically increasing request id — a response is applied only if its
  // seq still matches, so a stale fetch (double-tap / rapid route change) is
  // discarded instead of clobbering newer state.
  const cameraFetchTrackerRef = useRef(createCameraFetchTracker());
  // bbox of the most recent successful camera fetch — pan refetch triggers
  // when the map center leaves this box (see handleCameraRegionChange).
  const lastCameraBboxRef = useRef<{ minLat: number; minLon: number; maxLat: number; maxLon: number } | null>(null);
  /** Monotonic sequence guarding camera fetches — stale responses are dropped. */
  const cameraFetchSeqRef = useRef<number>(0);
  // true when the currently loaded camera set was fetched with a bbox that
  // covers the route (toggle / route-change fetch); false after a pan-refetch
  // replaced it with a far-away area's cameras. Per-route camera-count badges
  // must NOT be recomputed against a non-route-covering set.
  const cameraBboxCoversRouteRef = useRef<boolean>(true);
  const cameraPanDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Epoch ms until which the nav follow camera is paused because the driver
  // manually panned mid-drive (0 = following). Checked by the GPS watch
  // callback and the sim tick before each animateCamera; cleared by the
  // recenter button and at every drive start.
  const followPauseUntilRef = useRef<number>(0);
  // A ref alone is intentionally used by the high-frequency GPS path, but the
  // re-center affordance needs render state so a manual pan is visible.
  const [followPauseUntil, setFollowPauseUntil] = useState<number>(0);
  // Route fits can intentionally settle away from the car. Keep their
  // onRegionChangeComplete from looking like a manual pan to the drift fallback.
  const programmaticCameraUntilRef = useRef<number>(0);
  const markProgrammaticCameraMove = () => {
    programmaticCameraUntilRef.current = Date.now() + PROGRAMMATIC_CAMERA_SETTLE_MS;
  };
  // Route-overview extras (Google-style middle step)
  // Multi-stop trip: intermediate stops between origin and destination.
  const [stops, setStops] = useState<GeoPlace[]>([]);
  const [showAddStop, setShowAddStop] = useState<boolean>(false);
  // Quick drive-time estimate for the destination preview card (seconds).
  // undefined = nothing to show, null = loading.
  const [previewEtaSeconds, setPreviewEtaSeconds] = useState<number | null | undefined>(undefined);
  // Per-travel-mode ETAs shown on the DRIVE/WALK toggle (seconds).
  const [modeEtas, setModeEtas] = useState<{ driving?: number; walking?: number; bicycling?: number; transit?: number }>({});

  // ── Map type sheet (Google-style: Default / Satellite / Terrain + details) ──
  const [mapType, setMapType] = useState<'standard' | 'hybrid' | 'terrain'>('standard');
  const [mapDetails, setMapDetails] = useState<{
    traffic: boolean;
    buildings: boolean;
    transit: boolean;
    bicycling: boolean;
    streetView: boolean;
  }>({
    traffic: false,
    buildings: true,
    transit: false,
    bicycling: false,
    streetView: false,
  });
  const [showChooseMap, setShowChooseMap] = useState(false);
  // Photorealistic 3D destination flyover (opened from the profile card)
  const [show3DPreview, setShow3DPreview] = useState(false);
  useEffect(() => {
    if (!profilePlace) setShow3DPreview(false); // card dismissed → close flyover
  }, [profilePlace]);
  // Single synchronous source of truth for what gets persisted: React state
  // lags a render behind, so a quick "pick Satellite then toggle Traffic"
  // would otherwise write a stale snapshot (#map-prefs race).
  const mapPrefsRef = useRef<{
    mapType: 'standard' | 'hybrid' | 'terrain';
    traffic: boolean;
    buildings: boolean;
    transit: boolean;
    bicycling: boolean;
    streetView: boolean;
  }>({
    mapType: 'standard',
    traffic: false,
    buildings: true,
    transit: false,
    bicycling: false,
    streetView: false,
  });
  // Set on the first user edit — hydration must never clobber a newer choice.
  const mapPrefsTouchedRef = useRef(false);
  const persistMapPrefs = useCallback(() => {
    AsyncStorage.setItem('road_rage_map_prefs_v1', JSON.stringify(mapPrefsRef.current)).catch(() => {});
  }, []);
  useEffect(() => {
    AsyncStorage.getItem('road_rage_map_prefs_v1')
      .then(async (v) => {
        if (mapPrefsTouchedRef.current) return; // user already chose this session
        if (v) {
          try {
            const p = JSON.parse(v) as {
              mapType?: string;
              traffic?: boolean;
              buildings?: boolean;
              transit?: boolean;
              bicycling?: boolean;
              streetView?: boolean;
            };
            const t = p.mapType === 'hybrid' || p.mapType === 'terrain' ? p.mapType : 'standard';
            const details = {
              traffic: !!p.traffic,
              buildings: p.buildings !== false,
              transit: !!p.transit,
              bicycling: !!p.bicycling,
              streetView: !!p.streetView,
            };
            mapPrefsRef.current = { mapType: t, ...details };
            setMapType(t);
            setMapDetails(details);
            return;
          } catch {
            /* fall through to legacy */
          }
        }
        // Legacy Explore/Driving/Satellite preference (pre map-details sheet)
        const legacy = await AsyncStorage.getItem('road_rage_map_type_v1');
        if (mapPrefsTouchedRef.current) return;
        if (legacy === 'satellite') {
          mapPrefsRef.current.mapType = 'hybrid';
          setMapType('hybrid');
        } else if (legacy === 'driving') {
          mapPrefsRef.current.traffic = true;
          setMapDetails((d) => ({ ...d, traffic: true }));
        }
      })
      .catch(() => {});
  }, []);
  const pickMapType = useCallback(
    (t: 'standard' | 'hybrid' | 'terrain') => {
      mapPrefsTouchedRef.current = true;
      mapPrefsRef.current = { ...mapPrefsRef.current, mapType: t };
      setMapType(t);
      persistMapPrefs();
    },
    [persistMapPrefs],
  );
  const toggleMapDetail = useCallback(
    (key: 'traffic' | 'buildings' | 'transit' | 'bicycling' | 'streetView') => {
      mapPrefsTouchedRef.current = true;
      mapPrefsRef.current = { ...mapPrefsRef.current, [key]: !mapPrefsRef.current[key] };
      const { mapType: _t, ...details } = mapPrefsRef.current;
      setMapDetails(details);
      persistMapPrefs();
      // Street View is tap-to-use — without this hint it looks broken.
      if (key === 'streetView' && mapPrefsRef.current.streetView) {
        showAlert('Street View is on', 'Tap anywhere on the map to open Street View at that spot.');
      }
    },
    [persistMapPrefs],
  );
  // multiple routes (#39)
  const [routeAlternatives, setRouteAlternatives] = useState<RageRoute[]>([]);
  const [selectedRouteIdx, setSelectedRouteIdx] = useState<number>(0);
  // Ref mirror for interval ticks (ETA refresh) — state read in a closure
  // created at mount would be stale (#render-lagged-refs).
  const selectedRouteIdxRef = useRef<number>(0);
  selectedRouteIdxRef.current = selectedRouteIdx;
  const routeAlternativesRef = useRef<RageRoute[]>([]);
  routeAlternativesRef.current = routeAlternatives;
  const [loadingAlternatives, setLoadingAlternatives] = useState<boolean>(false);
  // Generation counter: incremented before every fetchRouteAlternatives call so
  // a stale request settling after a newer one doesn't prematurely clear the flag.
  const altsFetchGenRef = useRef<number>(0);
  // trip report card (#45)
  const [tripReport, setTripReport] = useState<TripSummary | null>(null);
  const [showTripReport, setShowTripReport] = useState<boolean>(false);
  const wrongTurnsRef = useRef<number>(0);
  // rager remembers (#46)
  const [pastMistakes, setPastMistakes] = useState<string[]>([]);
  const [showRagerRemembers, setShowRagerRemembers] = useState<boolean>(false);
  // wizard discovery banner — shown once to users who skipped the companion setup wizard
  const [showWizardBanner, setShowWizardBanner] = useState<boolean>(false);
  // easter egg (#49)
  const eggTapRef = useRef<number>(0);
  const eggTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // revisit insult timer — cancelled if destination changes or is cleared (#376)
  const revisitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // consecutive within-range ticks required to confirm arrival (#538)
  const arriveCountRef = useRef<number>(0);
  // wake-word audio feedback — 'deaf' = 3+ empty transcriptions, 'silent' = 3+ below gate
  const [wakeWarning, setWakeWarning] = useState<'deaf' | 'silent' | null>(null);
  const wakeWarningToastRef = useRef<ReturnType<typeof createWakeWarningToastController> | null>(null);
  if (!wakeWarningToastRef.current) {
    wakeWarningToastRef.current = createWakeWarningToastController({
      setWarning: setWakeWarning,
      setTimer: (callback, delayMs) => setTimeout(callback, delayMs),
      clearTimer: (timer) => clearTimeout(timer),
    });
  }
  // Read live inside async permission checks so switching warnings off while a
  // check is pending cannot produce one last stale toast.
  const micWarningsRef = useRef(micWarnings);
  micWarningsRef.current = micWarnings;
  // Poke reaction toast — visible on web (where audio is silent) and on native.
  // Shows the companion's canned reaction line immediately on tap, or a "busy"
  // nudge when the voice channel is occupied. Auto-dismisses after 5 s.
  const [pokeToast, setPokeToast] = useState<string | null>(null);
  const pokeToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // A muted reroute failure still needs a visible warning because its spoken
  // failure line is intentionally gated by the voice preference.
  const [rerouteFailureToast, setRerouteFailureToast] = useState(false);
  const rerouteFailureToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // generation counter — incremented on every destination change or stopDrive so that a
  // concurrent async trip-history lookup that resolves AFTER the cancel discards its timer
  const revisitGenRef = useRef<number>(0);
  // sudden-brake / cut-off detection — track previous GPS speed and cooldown
  const prevSpeedMphRef = useRef<number>(0);
  const lastCutOffRef = useRef<number>(0);
  // AR walk-compass step dedup: Set of step indices voiced this AR session.
  // A Set (not a single index) prevents re-speech when GPS jitter oscillates
  // pickWalkTarget between the lookback step and the forward step near a corner.
  const arWalkSpokenStepRef = useRef<Set<number>>(new Set<number>());
  // speak queue: prevent nav insults stacking on top of each other (#5/#11)
  const navSpeakBusyRef = useRef<boolean>(false);
  const navPendingRef = useRef<string>('');
  // line that was interrupted mid-playback (app backgrounded); replayed on foreground
  const interruptedLineRef = useRef<string>('');
  // last line already replayed once — a line is replayed AT MOST once, ever.
  // Without this cap, a line that kept getting "interrupted" (e.g. repeated
  // system overlays) replayed itself in a loop — the same message 5+ times.
  const replayedLineRef = useRef<string>('');
  // high-priority verdict slot — nav insults cannot overwrite a queued verdict (#293)
  const navVerdictPendingRef = useRef<string>('');
  // set to true by the avatar panel when its session is live and streaming audio;
  // speak() skips streamSpeak() while this is true so the two channels never overlap (#11)
  const avatarActiveRef = useRef<boolean>(false);
  // route quip deferred during an active voice turn — newest tab switch wins (#386)
  const pendingRouteQuipRef = useRef<string>('');
  // User-action failure feedback deferred during an active voice turn. Unlike
  // ordinary nav chatter, these explanations must not disappear just because
  // the companion was mid-sentence when the request failed.
  const pendingVoiceFeedbackRef = useRef<string>('');
  // avatar panel state — viewerUrl is swapped on each reconnect
  const [avatarViewerUrl, setAvatarViewerUrl] = useState<string | null>(null);
  const [avatarStarting, setAvatarStarting] = useState<boolean>(false);
  // GPS off-route consecutive counter (#9)
  const offRouteCountRef = useRef<number>(0);
  // Previous off-route fix's distance from the polyline — null when the last
  // fix was on-route. Feeds the 2-reading divergence fast path (#slow-reroute).
  const prevOffMetersRef = useRef<number | null>(null);
  // Speculative reroute prefetch (#city-precision): fired on the FIRST
  // off-route reading, before confirmation, so detection latency and network
  // latency overlap instead of adding. Adopted only when the off-route streak
  // confirms; silently discarded when the driver snaps back on-route. Carries
  // the destination + generation it was fetched for so a stale prefetch can
  // never route the driver to an old target.
  const reroutePrefetchRef = useRef<{
    promise: Promise<RageRoute>;
    dest: unknown;
    startedAt: number;
    gen: number;
  } | null>(null);
  const reroutePrefetchGenRef = useRef(0);
  // true while a reroute fetch is in-flight — shows RECALCULATING banner
  const [isRecalculating, setIsRecalculating] = useState<boolean>(false);
  // true for a short flash after a successful reroute — shows "New route found" banner
  const [routeFoundFlash, setRouteFoundFlash] = useState<boolean>(false);
  const routeFoundTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Live traffic refresh (#google-parity): the ETA the HUD shows is
  // re-anchored to real traffic every ~2.5 min, not just locally decremented.
  const [trafficDelaySeconds, setTrafficDelaySeconds] = useState<number>(0);
  // Faster-route offer: a meaningfully quicker alternative found mid-drive.
  // Ignored/declined summaries are remembered so the same alternative never
  // nags twice in a trip.
  const [fasterOffer, setFasterOffer] = useState<{ route: RageRoute; savedMin: number } | null>(null);
  const fasterOfferRef = useRef<typeof fasterOffer>(null);
  fasterOfferRef.current = fasterOffer;
  const fasterDeclinedRef = useRef<Set<string>>(new Set());
  const etaRefreshBusyRef = useRef<boolean>(false);
  // Ref to the installFasterRoute callback (defined below) so the ETA refresh
  // tick — whose closure is created once per drive — always calls the live
  // version (#render-lagged-refs).
  const installFasterRouteRef = useRef<(offer: FasterRouteOffer, spokenLine: string) => void>(() => {});
  // Baseline traffic delay (seconds) from the last accepted ETA refresh tick.
  // Seeded from the active route at trip start; updated after every tick
  // regardless of whether a quip fired. A quip fires only when the new delay
  // exceeds this baseline by ≥5 min (#heavy-traffic). Reset to 0 at trip end.
  const prevEtaTrafficDelaySecondsRef = useRef<number>(0);
  // advance turn preview — keys are `${stepIdx}:far` / `${stepIdx}:near` so
  // each distance threshold fires exactly once per step per trip (#8)
  const stepPreviewFiredRef = useRef<Set<string>>(new Set<string>());
  /** Closest approach (meters) seen per step index this route — lets the
   *  callout tier logic detect a passed turn and retire stale tiers silently
   *  (#city-callouts). Cleared with stepPreviewFiredRef and on reroute. */
  const stepMinDistRef = useRef<Map<number, number>>(new Map());
  /** Cached along-route geometry for the active route (#along-route) —
   *  rebuilt lazily whenever the route object identity changes (reroutes
   *  swap the object). Distances measured along the polyline, not
   *  crow-flies, so city guidance matches what the road actually does. */
  const routeProgressRef = useRef<{ route: unknown; progress: RouteProgress } | null>(null);
  /** Last known along-route position — continuity hint so a noisy fix at a
   *  crossing can't teleport progress to the wrong pass of a folded route.
   *  Reset with the cache when the route object changes. */
  const lastAlongRef = useRef<number | undefined>(undefined);
  // Heading hold below walking speed (#bulletproofing) — stops red-light spin.
  const headingHoldRef = useRef(false);
  const progressForRoute = useCallback((r: { coords: { latitude: number; longitude: number }[]; steps: { lat: number; lon: number }[] }): RouteProgress => {
    if (routeProgressRef.current?.route !== r) {
      routeProgressRef.current = { route: r, progress: buildRouteProgress(r.coords, r.steps) };
      lastAlongRef.current = undefined;
    }
    return routeProgressRef.current.progress;
  }, []);
  // lane guidance — which step indices have had their lane_guidance event fired (#41)
  const laneGuidanceFiredRef = useRef<Set<number>>(new Set<number>());
  // lane-warning rage (#79): index of the step whose lane warning is currently active (-1 = none).
  // Cleared when the driver passes that step cleanly (nextStepIdx advances past it) so a later
  // unrelated reroute is never punished by a stale warning.
  const laneWarnedStepRef = useRef<number>(-1);
  // per-trip counter of how many lane warnings the driver has ignored (#116)
  const laneIgnoreCountRef = useRef<number>(0);
  // timestamp of the last reroute — suppresses lane penalty within 10 s of a previous reroute (#79)
  const lastRerouteTimeRef = useRef<number>(0);
  // track drive start time for min-duration check (#51)
  const driveStartTimeRef = useRef<number>(0);
  // track whether Bad Day mode was active at any point during the current trip (#77)
  const badDayActivatedRef = useRef<boolean>(false);
  // cached mood note from last trip — loaded on mount, refreshed after each trip (#77)
  const lastMoodNoteRef = useRef<string | null>(null);
  // stable ref for setGrudgeLevel — avoids stale closure in stopDrive (#46)
  const setGrudgeLevelRef = useRef(setGrudgeLevel);
  setGrudgeLevelRef.current = setGrudgeLevel;
  // Companion profile settings — frequency dial (0-100) and profanity level
  // Loaded from API on mount; saved back when user changes them in settings.
  const [companionFreq, setCompanionFreq] = useState<number>(100);
  // Whether the driver has ever taken the interview (drives Review Answers vs Get to Know You)
  const [interviewAnswered, setInterviewAnswered] = useState<boolean>(false);
  const [companionMemory, setCompanionMemory] = useState<CompanionMemory | null>(null);
  const [companionMemoryStatus, setCompanionMemoryStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [clearingCompanionMemory, setClearingCompanionMemory] = useState(false);
  // Full buddy profile for the "See My Buddy" portrait card. Populated when the
  // server profile resolves; null until then (card shows a generic fallback).
  const [buddyProfile, setBuddyProfile] = useState<BuddyProfile | null>(null);
  const [failedBuddyPortraitUrl, setFailedBuddyPortraitUrl] = useState<string | null>(null);
  // Wake regex: "Hey Buddy" always works; the companion's own name too. Karen
  // (and her mishearings) wakes ONLY when the loaded profile says Karen is the
  // chosen character. Before the profile loads only the neutral "Hey Buddy"
  // phrase is active — a missing profile must never behave like Karen.
  const wakePattern = useMemo(() => {
    if (!buddyProfile) return buildWakePattern([]);
    if (buddyProfile.characterType === 'karen') {
      return buildWakePattern(['karen']);
    }
    // Sanitize first (#stale-companion-name): a leftover "Karen" saved by an
    // old character switch must not keep waking a non-Karen companion.
    const wakeName = isCharacterType(buddyProfile.characterType)
      ? sanitizeCompanionName(buddyProfile.characterType, buddyProfile.companionName)
        ?? resolveCompanionName(
          buddyProfile.characterType,
          buddyProfile.sex === 'male' ? 'male' : 'female',
          null,
        )
      : buddyProfile.companionName;
    return buildWakePattern(wakeName ? [wakeName] : []);
  }, [buddyProfile]);
  const wakePatternRef = useRef(wakePattern);
  wakePatternRef.current = wakePattern;
  // Display name of the active companion — drives every user-visible label
  // that used to hardcode "Karen". Falls back to the neutral "Buddy" before
  // the profile has loaded — never Karen.
  const companionDisplayName = useMemo(() => {
    const ct = buddyProfile?.characterType;
    if (!ct || !isCharacterType(ct)) return 'Buddy';
    const sex =
      buddyProfile?.sex === 'male' ? 'male' as const
      : buddyProfile?.sex === 'nonbinary' ? 'nonbinary' as const
      : 'female' as const;
    // Stale-name guard (#stale-companion-name): a companion_name that is
    // really ANOTHER character's default (left behind by a character switch)
    // is dropped so the active character's own default shows instead.
    return resolveCompanionName(ct, sex, sanitizeCompanionName(ct, buddyProfile?.companionName));
  }, [buddyProfile]);
  // Strict check: an unloaded profile is NOT Karen.
  const isKarenCompanion = buddyProfile?.characterType === 'karen';
  // Whether the "See My Buddy" portrait modal is open.
  const [showBuddyModal, setShowBuddyModal] = useState<boolean>(false);
  // Stable ref so scheduleIdleJab never needs companionFreq in its dep list
  const companionFreqRef = useRef<number>(100);
  companionFreqRef.current = companionFreq;
  // Active companion character — decides which offline fallback voice to use.
  // Karen keeps her canned insult library; every other character falls back to
  // neutral functional lines so they never speak Karen's words verbatim.
  // Empty until the cache/profile resolves — never assume Karen.
  const companionCharacterRef = useRef<string>('');
  // Last-known companion sex — cached alongside the character type so the
  // pre-profile voice resolution can pass the correct sex instead of letting
  // the server-side mapping fall back to the character's female voice.
  const companionSexRef = useRef<string | null>(null);
  // Resolves once the atomic character+sex cache read completes on mount.
  // Device-TTS fallbacks await this so a quip fired during the brief cache
  // read window can never speak with stale/unknown sex parameters. Until it
  // resolves companionSexRef stays null, which maps to the NEUTRAL register —
  // never the female one — in fallbackSpeechParams.
  const companionCacheReadyRef = useRef<Promise<void> | null>(null);
  // False until the server profile resolves on mount. While false, the active
  // character is unknown, so characterFallback must return the neutral fallback
  // (never the Karen library) to avoid leaking a Karen insult for a companion
  // whose profile has not loaded yet (e.g. a kid-safe character).
  const profileResolvedRef = useRef<boolean>(false);
  // travel mode: driving or walking (#138)
  const [travelMode, setTravelMode] = useState<TravelMode>('driving');
  const travelModeRef = useRef<TravelMode>('driving');
  travelModeRef.current = travelMode;
  // Reset the AR walk-compass step-dedup ref whenever the compass view becomes
  // inactive — covers trip end (driveMode → 'none'), walking↔driving mode switch,
  // AND the manual onClose handler, so a new walking trip at the same step index
  // (e.g. step 0 after restarting navigation) is always voiced.
  useEffect(() => {
    const arVisible = showWalkCompass && driveMode !== 'none' && travelMode === 'walking';
    if (!arVisible) arWalkSpokenStepRef.current = new Set<number>();
  }, [showWalkCompass, driveMode, travelMode]);
  // set when travelMode toggles but origin wasn't available yet — resolved when origin arrives
  const pendingModeRefetchRef = useRef<boolean>(false);
  // Set by walkToCar to suppress the travelMode effect's route fetch (it
  // fetches explicitly with the parked-car destination).
  const skipModeRefetchRef = useRef<boolean>(false);

  // rage thresholds (25/50/75/100) — track which have fired this trip (#44)
  const rageThresholdsFiredRef = useRef<Set<number>>(new Set<number>());
  // last Rager quote spoken this trip — captured for the shareable card (#49)
  const lastRagerQuoteRef = useRef<string>('');
  // Every Rager line spoken this trip — the AI picks the best one when the
  // driver texts a quote to a friend. Capped to keep memory bounded.
  const tripQuotesRef = useRef<string[]>([]);
  // pending verdict — stores finalVerdict when the timer fires while voiceOn=false (#228)
  const pendingVerdictRef = useRef<string>('');
  // pending voice-command reply — stores the speakAndWait text when voiceOn=false at call
  // time so re-enabling voice replays it (mirrors the verdict recovery pattern)
  const pendingVoiceTurnReplyRef = useRef<string>('');
  // stable read of voiceOn inside timer callbacks without adding it to effect deps
  const voiceOnRef = useRef(voiceOn);
  voiceOnRef.current = voiceOn;
  // Stop any in-flight audio immediately when the driver mutes mid-drive.
  // Bumping navSpeakGenRef causes release() to drain the pending nav queue
  // (same pattern as stopDrive) so no queued quip speaks after mute.
  useEffect(() => {
    if (!voiceOn) {
      // Halt the streaming PCM players immediately.
      activeTurnPlayerRef.current?.stop();
      activeNavPlayerRef.current?.stop();
      // Abort the in-flight SSE stream so the network fetch terminates now
      // and the .finally() chain fires release() without waiting for the
      // 90-second wedge watchdog (#1329).
      navSpeakAbortRef.current?.abort();
      // Also halt any device-TTS fallback that may be running — Speech.speak
      // runs outside the PCM player so player.stop() alone does not silence it.
      try { Speech.stop(); } catch { /* not speaking — safe to ignore */ }
      // Bump the nav generation so release() drops all queued nav lines
      // instead of speaking them (same pattern as stopDrive, #endtrip).
      navSpeakGenRef.current += 1;
      navVerdictPendingRef.current = '';
      navPendingRef.current = '';
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voiceOn]);

  // tracks whether we've already zoomed into the user's location on this session
  const hasZoomedToLocationRef = useRef<boolean>(false);
  // Branded splash-to-map reveal: claim the once-per-cold-start slot at first
  // render. Remounts (nav back, fast refresh) get false and skip the intro.
  const [introActive, setIntroActive] = useState<boolean>(() => claimIntroReveal());
  // NOT a render-mirrored ref — interrupt paths write it synchronously so the
  // origin effect never sees a stale "still active" between render commits.
  const introActiveRef = useRef(introActive);
  const introSkippedRef = useRef(false);
  // True from the hidden high-altitude jump until the native dive has settled.
  // The overlay can finish fading before that animation ends, so introActive
  // alone is not enough to protect route-preview camera fits.
  const introCameraControllingRef = useRef(false);
  const settleIntroRef = useRef<(durationMs: number) => void>(() => {});
  const interruptIntroForRouteFitRef = useRef<() => void>(() => {});
  /** Flips true the moment the camera dive starts — cues the overlay fade. */
  const [introDiveStarted, setIntroDiveStarted] = useState(false);
  // incremented on each new search so stale Foursquare enrichment results are discarded
  const venueSearchIdRef = useRef<number>(0);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const simTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // wall-clock ETA countdown interval (#200)
  const etaCountdownRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Alternates idle slots between a one-way quip and a mic-opening
  // conversation starter (#proactive-convo). Starts true → first slot of a
  // trip is a check-in question, the complaint that prompted this.
  const idleCheckInNextRef = useRef<boolean>(true);
  // First idle slot of each trip fires FAST (60–120s) regardless of the
  // frequency dial (except Quiet=0) — field report: waiting ~10 min for her
  // first question made her feel absent for the whole start of the drive
  // (#fast-first-checkin). Later slots use the dial's normal cadence.
  const firstIdleSlotRef = useRef<boolean>(true);
  const proactiveCheckInRef = useRef<(() => void) | null>(null);
  // Unix-ms timestamp of when the currently-pending idle timer is due to fire.
  // Updated every time scheduleIdleJab arms a new setTimeout so the AppState
  // foreground listener can detect that the timer slept through a locked-screen
  // period and re-arm it immediately.
  const lastIdleScheduledAtRef = useRef<number>(0);
  // Immediately cancel any pending idle timer when the driver switches to
  // Never (freq=0) mid-drive.  Without this the already-scheduled timeout
  // fires one ghost check-in before the freq===0 early-return inside
  // scheduleIdleJab stops the chain — the driver chose silence but still
  // hears one more quip.
  useEffect(() => {
    if (companionFreq === 0 && idleTimerRef.current) {
      clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
  }, [companionFreq]);
  // Subscribe to mid-drive frequency dial changes emitted by interview.tsx /
  // interview-review.tsx after a successful server save.  The timer is
  // cancelled synchronously inside this callback — before the setCompanionFreq
  // state update reaches the useEffect([companionFreq]) on the next render —
  // so no ghost check-in can slip through the re-render gap.
  // When the driver switches back from Never to a non-zero dial during an
  // active drive, the idle chain is re-armed immediately via scheduleIdleJabRef
  // so check-ins resume without waiting for the next app restart.
  useEffect(() => {
    const unsub = onCompanionFreqChange((freq) => {
      if (freq === 0 && idleTimerRef.current) {
        clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
      // Sync the ref immediately so scheduleIdleJab reads the new value
      // before React has had a chance to re-render and update it via the
      // render-phase assignment (`companionFreqRef.current = companionFreq`).
      // Without this, a 0→non-zero re-arm call finds the ref still at 0 and
      // returns early, leaving the idle chain permanently stopped.
      companionFreqRef.current = freq;
      setCompanionFreq(freq);
      // Re-arm idle scheduling when a drive is active and the dial becomes
      // non-zero again.  scheduleIdleJabRef will be non-null by the time any
      // signal fires (it is assigned immediately after the useCallback).
      if (freq !== 0 && driveModeRef.current !== 'none') {
        scheduleIdleJabRef.current?.();
      }
    });
    return unsub;
  }, []);

  // Memory can change after any conversation, so refresh it every time Settings
  // opens rather than relying on the profile request made at app launch.
  useEffect(() => {
    if (!showSettings) return;
    let active = true;
    setCompanionMemoryStatus('loading');
    getCompanionMemory()
      .then((memory) => {
        if (!active) return;
        if (!memory) {
          setCompanionMemoryStatus('error');
          return;
        }
        setCompanionMemory(memory);
        setCompanionMemoryStatus('ready');
      })
      .catch(() => {
        if (active) setCompanionMemoryStatus('error');
      });
    return () => {
      active = false;
    };
  }, [showSettings]);
  // True while a drive wants the screen held awake; checked after the async
  // activation resolves so a stopDrive racing it can't leave the screen stuck
  // on (#screen-off-nav).
  const keepAwakeWantedRef = useRef<boolean>(false);
  // Single-flight guard for the fresh-fix window in startGpsDrive (#stale-origin).
  const goStartPendingRef = useRef<boolean>(false);
  // Mirrors goStartPendingRef as React state so the Go button can visually
  // disable itself during the GPS-fetch window — a ref alone can't trigger a
  // re-render, leaving the button tappable even while the fetch is in progress.
  const [goStartLoading, setGoStartLoading] = React.useState<boolean>(false);
  // Active drive's GPS-fix handler — shared by the foreground watcher and the
  // background location task so locked-phone fixes run identical logic (#bg-nav).
  const gpsFixHandlerRef = useRef<((loc: Location.LocationObject) => Promise<void>) | null>(null);
  // Single time-gate for GPS fixes from BOTH sources (foreground watcher +
  // background task). Dedupes double-delivery without AppState guessing —
  // on Android a locked screen keeps AppState 'active', so gating the
  // background feed on 'background' silenced locked-phone nav (#bg-nav-android).
  const lastGpsFixAtRef = useRef(0);
  // Road-snapped puck (#google-parity): recent raw fixes batched for the
  // Roads API; snap is async polish and never blocks the raw fix.
  const snapBufferRef = useRef<Array<{ lat: number; lon: number }>>([]);
  const snapBusyRef = useRef(false);
  const lastSnapAtRef = useRef(0);
  // Places Autocomplete session token (#google-parity) — one per typing
  // session, consumed by the Place Details call, then reset to null.
  const placesSessionTokenRef = useRef<string | null>(null);
  const gpsSubRef = useRef<Location.LocationSubscription | null>(null);
  const rerouteLockRef = useRef<boolean>(false);
  // true after a reroute fetch succeeds — position checks then release the lock (#97)
  const rerouteRouteReadyRef = useRef<boolean>(false);
  // 60-second maximum safety-net timer so the lock never stays forever (#97)
  const rerouteSafetyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Consecutive on-route GPS reading count; must reach ON_ROUTE_CONSECUTIVE before lock releases (#394)
  const onRouteCountRef = useRef<number>(0);
  const routeRef = useRef<RageRoute | null>(null);
  routeRef.current = route;
  const destinationRef = useRef<GeoPlace | null>(null);
  destinationRef.current = destination;
  // Mirror stops for the GPS fix handler — it's assigned once at drive start,
  // so its closure over `stops` state would go stale (#reroute-drops-stops).
  const stopsRef = useRef<GeoPlace[]>([]);
  stopsRef.current = stops;
  const remainingSecondsRef = useRef<number>(0);
  remainingSecondsRef.current = remainingSeconds;
  // Dismiss the pre-start route preview (#route-preview-back): tapping the
  // map or pressing Android back returns to the idle search state without
  // having to start the trip. Never fires mid-drive.
  const routeTapGuardRef = useRef<number>(0); // set by alt-route polyline taps
  const dismissRoutePreview = useCallback(() => {
    if (driveModeRef.current !== 'none' || !destinationRef.current) return;
    // A tap on an alternative-route line can bubble to the map press handler
    // (Leaflet on web propagates clicks) — that tap means "switch route",
    // never "close the preview".
    if (Date.now() - routeTapGuardRef.current < 600) return;
    setDestination(null);
    setRoute(null);
    setRouteAlternatives([]);
    clearOfflineRoute(); // abandoned route — drop any saved road-trip snapshot
    setSelectedRouteIdx(0);
    setStops([]);
    setModeEtas({});
    setQuery('');
    setResults([]);
    // Cancel anything in flight so the abandoned preview can't resurrect
    // itself: invalidate pending alternatives fetches, drop a queued route
    // quip, and reset loading flags. Route commits themselves re-check
    // destinationRef after their awaits.
    altsFetchGenRef.current++;
    pendingRouteQuipRef.current = '';
    setRouting(false);
    setLoadingAlternatives(false);
  }, []);
  const showSettingsBackRef = useRef(false);
  showSettingsBackRef.current = showSettings;
  const showChooseMapBackRef = useRef(false);
  showChooseMapBackRef.current = showChooseMap;
  const show3DPreviewBackRef = useRef(false);
  show3DPreviewBackRef.current = show3DPreview;
  useEffect(() => {
    if (driveMode !== 'none') setShowDeleteConfirm(false);
  }, [driveMode]);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      // Non-Modal overlays get first claim on the back button — otherwise
      // back would silently dismiss the route preview *behind* the panel.
      // The 3D flyover sits on top of everything (zIndex 300) → first claim.
      if (show3DPreviewBackRef.current) { setShow3DPreview(false); return true; }
      if (showSettingsBackRef.current) { setShowSettings(false); return true; }
      if (showChooseMapBackRef.current) { setShowChooseMap(false); return true; }
      if (driveModeRef.current === 'none' && destinationRef.current) {
        dismissRoutePreview();
        return true; // consumed — don't exit the screen
      }
      return false;
    });
    return () => sub.remove();
  }, [dismissRoutePreview]);
  const rageLevelRef = useRef<1 | 2 | 3>(1);
  rageLevelRef.current = rageLevel;
  // stable refs for AppState handler — avoid stale closures
  const driveModeRef = useRef<DriveMode>('none');
  driveModeRef.current = driveMode;
  // Stable ref for scheduleIdleJab — lets the companion-freq signal handler
  // re-arm idle scheduling mid-drive without depending on the useCallback itself.
  const scheduleIdleJabRef = useRef<((afterMs?: number) => void) | null>(null);

  // Re-arm the idle jab whenever the screen is unlocked during an active drive.
  // setTimeout callbacks do not fire reliably while the phone is locked on
  // iOS (JS thread is suspended) and may be throttled on Android. Without this
  // the companion goes completely silent for any locked-screen leg of the trip,
  // which is typically most of it (#minimized-silence).
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active' || driveModeRef.current === 'none') return;
      // scheduleIdleJab already has `if (freq === 0) return` — no need to
      // re-check companionFreqRef here, and reading it outside scheduleIdleJab
      // would incorrectly gate nav callouts on the frequency dial.
      const due = lastIdleScheduledAtRef.current;
      // Only re-arm if a jab was scheduled and is overdue (or close — within
      // 30 s). A brief app-switch that returns before the timer fires naturally
      // should not trigger an early jab; a long locked-screen gap always will.
      if (due > 0 && Date.now() >= due - 30_000) {
        scheduleIdleJabRef.current?.(5_000 + Math.random() * 10_000);
      }
    });
    return () => sub.remove();
  }, []);

  // ── Picture-in-picture (#pip) — Android only ──────────────────────────────
  // During a drive, leaving the app (call, text, email) shrinks the map into a
  // small movable corner window instead of hiding it, like Google Maps. The OS
  // owns dragging + tap-to-expand; we opt in while driving and slim the UI.
  const [inPipMode, setInPipMode] = useState(false);
  useEffect(() => {
    const unsub = subscribePipChange(setInPipMode);
    return () => { unsub?.(); };
  }, []);
  useEffect(() => {
    setPipAutoEnter(driveMode !== 'none');
    // Trip ended while the app was minimised into a PiP window (#pip-trip-end):
    // the compact strip disappears (its gate requires driveMode !== 'none') but
    // inPipMode stays true until the OS fires onPipModeChange — that leaves
    // MapControls and RouteBottomSheet hidden behind the !inPipMode gate even
    // though the drive is over.  Resetting to false here restores the full idle
    // UI immediately so the user isn't stuck staring at a bare dead map.
    if (driveMode === 'none') setInPipMode(false);
    // Never leave auto-enter armed after this screen unmounts mid-drive.
    return () => setPipAutoEnter(false);
  }, [driveMode]);
  const carPosRef = useRef<{ latitude: number; longitude: number } | null>(null);
  carPosRef.current = carPos;

  // Parking spot — where the car is parked. Auto-saved when a driving trip
  // ends, cleared when the next driving trip starts. Persisted across app runs.
  const [parkingSpot, setParkingSpot] = useState<ParkingSpot | null>(null);
  // Gate the load on authentication and cancel it on unmount — otherwise a
  // brief remount during Clerk's sign-out teardown could restore the
  // just-cleared spot into state (#parking-signout-race).
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    loadParkingSpot().then(async (s) => { s = await checkPhoto(s); if (s && !cancelled) setParkingSpot(s); }).catch(() => {});
    maybeWarnParkingSpotLost(() => cancelled).catch(() => {});
    return () => { cancelled = true; };
  }, [!!user]);
  // Formatted "X mi"/"N ft" distance from the driver to the parked car.
  // Memoized so it only changes when the DISPLAYED value changes — used both
  // in the callout description and (on Android) as the Marker key (#959).
  // True while the parking distance may be stale after a foreground resume —
  // the one-shot fix failed or took >~5s (GPS cold start, permission revoked
  // in background). Chip shows an "updating…" indicator instead of a
  // confidently stale distance (#1000). Cleared by any fresh GPS reading.
  const [parkingDistanceStale, setParkingDistanceStale] = useState(false);
  const parkingDistanceLabel = useMemo(() => {
    if (!parkingSpot || !origin) return null;
    return formatDistance(haversineMeters(
      { latitude: origin.latitude, longitude: origin.longitude },
      { latitude: parkingSpot.latitude, longitude: parkingSpot.longitude },
    ));
  }, [parkingSpot, origin]);

  // Parking note/photo prompt — shown after manual "Mark parking spot".
  const [parkingNoteVisible, setParkingNoteVisible] = useState(false);
  const [parkingNoteText, setParkingNoteText] = useState('');
  const [parkingNotePhoto, setParkingNotePhoto] = useState<string | null>(null);
  // Ref holds the just-saved spot so the modal can attach note/photo to it.
  const pendingParkingSpotRef = useRef<ParkingSpot | null>(null);
  // Non-blocking warning shown when the parking photo could not be copied to
  // durable storage (disk full, etc.) — it works this session but may vanish
  // if the OS purges the cache (#1005).
  const [parkingPhotoAtRisk, setParkingPhotoAtRisk] = useState(false);
  const parkingPhotoAtRiskTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (parkingPhotoAtRiskTimerRef.current) clearTimeout(parkingPhotoAtRiskTimerRef.current);
  }, []);

  // "Your parked car" info sheet — shown instead of the text Alert when the
  // spot has a saved photo, so the driver can actually see it (#926).
  const [parkingInfoVisible, setParkingInfoVisible] = useState(false);
  // Fullscreen zoomable view of the parked-car photo (#953).
  const [parkingPhotoViewerVisible, setParkingPhotoViewerVisible] = useState(false);
  const originRef = useRef<{ latitude: number; longitude: number } | null>(null);
  originRef.current = origin;

  const quipMutation = useGenerateRageQuip();

  // true while a hands-free voice turn (wake word / TALK button) is running —
  // nav insults must stay quiet so they don't talk over her reply or leak
  // into the follow-up recording
  // Voice-session state machine — claim / cancel / release.
  // Backed by the pure lib/voiceSession module so the claim/cancel/release
  // logic can be driven by behavioural unit tests without a React context.
  const voiceSessionRef = useRef(createVoiceSession());
  // Read-only shims: guards scattered throughout map.tsx continue to read
  // voiceTurnBusyRef.current / convoCancelRef.current unchanged; the shims
  // delegate to voiceSessionRef so all closure captures stay coherent.
  const voiceTurnBusyRef = { get current(): boolean { return voiceSessionRef.current.busy; } };
  const convoCancelRef = { get current(): boolean { return voiceSessionRef.current.cancelled; } };
  const listenRecRef = useRef<import('expo-av').Audio.Recording | null>(null);


  /**
   * Fire-and-forget nav speak with a one-deep queue (#5/#11).
   * - Drops the line if a hands-free voice turn (wake/TALK) is running.
   * - If the avatar session is live (avatarActiveRef=true), the avatar's own
   *   audio pipeline handles playback — skip streamSpeak() entirely so the two
   *   channels never speak the same line at the same time (#11).
   * - If a nav line is already playing, stores the latest pending line instead
   *   of stacking on top of it; when the current line finishes, the queued
   *   one plays automatically.
   */
  // The nav player currently speaking, so stopDrive can hard-stop it (#endtrip).
  const activeNavPlayerRef = useRef<StreamingPcmPlayer | null>(null);
  // Aborts the in-flight streamSpeak SSE when the driver mutes mid-stream.
  // Stores the AbortController directly so .finally() can compare by identity
  // and never clear a SUCCESSOR utterance's controller (#1329).
  const navSpeakAbortRef = useRef<AbortController | null>(null);
  // Generation counter bumped by stopDrive: a speak() line captured under an
  // older generation must never start its deferred device-TTS fallback —
  // Speech.stop() can't stop speech that hasn't started yet (#endtrip).
  const navSpeakGenRef = useRef(0);
  const speak = useCallback(
    (text: string, priority?: 'verdict' | 'nav'): boolean => {
      // Returns true when the line was accepted (playing now or queued) and
      // false when it was dropped — nav callers use this to leave their
      // fired-flags unset so a dropped turn callout can retry on the next
      // GPS tick instead of being silently lost forever (#zoomed-out-silent).
      if (!voiceOn || !text) return false;
      if (voiceTurnBusyRef.current) return false; // voice turn owns the channel
      // TTS says "D-R" for "Dr" — expand street suffixes before speaking, but
      // ONLY on nav lines (route instructions/greetings). AI quips are free
      // prose where "Dr." may genuinely mean Doctor (#say-drive).
      if (priority === 'nav') text = expandStreetAbbreviations(text);
      // record the last Rager line for the shareable clip (#49)
      lastRagerQuoteRef.current = text;
      // and collect it for the AI-picked "text a quote" feature
      if (tripQuotesRef.current.length < 50) tripQuotesRef.current.push(text);
      // avatar is the primary audio channel when its session is live (#11)
      if (avatarActiveRef.current) return false;
      // two-tier queue: verdict slot has priority over nav slot (#293)
      if (navSpeakBusyRef.current) {
        if (priority === 'verdict') {
          // verdict always gets its own protected slot
          navVerdictPendingRef.current = text;
          return true;
        } else if (navVerdictPendingRef.current) {
          // a verdict is already waiting — drop this nav insult so it can't
          // overwrite the verdict in the pending slot
          return false;
        } else if (priority === 'nav' || !navPendingRef.current) {
          // nav instructions always update the pending slot (newest turn wins);
          // tap/fallback calls (no priority) only write if the slot is free —
          // a queued turn instruction must not be evicted by a Road Rage or
          // Poke Karen tap (#a8cb91c7)
          navPendingRef.current = text;
          return true;
        }
        // slot occupied by a nav line and this is a tap — drop silently
        return false;
      }
      navSpeakBusyRef.current = true;
      // Mark as the currently playing line BEFORE anything async so a
      // foreground-resume can replay it if the app backgrounds mid-playback.
      interruptedLineRef.current = text;
      // Streaming player: playback starts as soon as ~0.5s of audio has
      // arrived instead of waiting for the whole clip to download (#1098).
      const player = new StreamingPcmPlayer();
      activeNavPlayerRef.current = player; // stopDrive can hard-stop this line
      // AbortController for the in-flight SSE stream — aborted immediately on
      // mute so the network fetch terminates and the .finally() chain fires
      // release() without waiting for the 90-second wedge watchdog (#1329).
      const ssController = new AbortController();
      navSpeakAbortRef.current = ssController;
      const speakGen = navSpeakGenRef.current; // stale after End Trip (#endtrip)
      const playPromise = player.play();
      // Track whether the unavailability fallback fired so release() and the
      // .then handler know not to replay via the PCM path (Speech.speak manages
      // its own clearing via onDone/onError callbacks).
      let usedFallback = false;
      // #barge-everywhere: the always-on wake recognizer doubles as the
      // interrupt ear for quips and fallback lines. Critical turn instructions
      // use priority='nav' and intentionally do NOT register: speech resembling
      // "stop" must never hide the maneuver the driver needs for safety.
      let fallbackInterrupt: (() => void) | null = null;
      // Set when the driver cuts this line off — the deferred device-TTS
      // continuation below must never start speaking after that.
      let ttsCancelled = false;
      const unregisterInterrupt = priority === 'nav'
        ? () => {}
        : registerSpeechInterruptTarget({
            getSpokenText: () => text,
            interrupt: () => {
              ttsCancelled = true;
              player.stop();
              try { Speech.stop(); } catch { /* device TTS not active */ }
              fallbackInterrupt?.();
              interruptedLineRef.current = '';
              navPendingRef.current = '';
            },
          });
      // Resolves once the deferred device-TTS fallback has fully finished
      // (cache hydration + Speech.speak onDone/onError). release() waits on
      // it so queued lines and foreground replay can't start over device TTS.
      let fallbackDone: Promise<void> = Promise.resolve();
      // release() must run exactly once — the wedge watchdog below can race
      // the normal .finally path, and a double release would double-speak the
      // queued line (#silent-drive).
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        navSpeakBusyRef.current = false;
        // Generation was bumped by mute or End Trip while we were playing.
        // Always clear the interrupted-line marker (stale — this line was
        // stopped, not backgrounded). Only clear the pending slots when voice
        // is still off: if the driver has already unmuted, anything in those
        // slots was queued AFTER the mute handler (which cleared them) and is
        // therefore a fresh, valid callout that must play — not a stale one.
        if (speakGen !== navSpeakGenRef.current) {
          interruptedLineRef.current = '';
          if (!voiceOnRef.current) {
            navVerdictPendingRef.current = '';
            navPendingRef.current = '';
            return;
          }
          // Voice is back on — fall through to drain fresh queue entries below.
        }
        // PCM path safety net: if the app returned to the foreground faster than
        // this release() ran, the AppState listener skipped replay because
        // navSpeakBusy was still true.  Pick it up here so the line is never lost.
        // Gated on !usedFallback because for device TTS, Speech.speak may still be
        // talking — its own onDone/onError callbacks clear the ref when it finishes.
        if (
          !usedFallback &&
          interruptedLineRef.current &&
          AppState.currentState === 'active'
        ) {
          const line = interruptedLineRef.current;
          interruptedLineRef.current = '';
          if (
            line !== replayedLineRef.current &&
            voiceOn && !voiceTurnBusyRef.current && !avatarActiveRef.current
          ) {
            replayedLineRef.current = line;
            speak(line);
            return;
          }
        }
        // verdict slot has priority; if it's set, discard any queued nav line
        if (navVerdictPendingRef.current) {
          const v = navVerdictPendingRef.current;
          navVerdictPendingRef.current = '';
          navPendingRef.current = '';
          if (voiceOn && !voiceTurnBusyRef.current) speak(v, 'verdict');
        } else {
          const pending = navPendingRef.current;
          navPendingRef.current = '';
          if (pending && voiceOn && !voiceTurnBusyRef.current) speak(pending);
        }
      };
      // Wedge watchdog (#silent-drive): if the stream/playback chain never
      // settles (hung SSE fetch, native player stall), force-release the
      // channel so ONE bad line can't mute the whole rest of the drive.
      // 90s wall: playback itself is bounded (audio.ts 45s watchdog) and the
      // fallback gate is capped at 30s above, so any chain still pending at
      // 90s is a genuinely hung stream — no legitimate single line runs that
      // long. If audio is actively playing at that point it would have to be
      // a >90s utterance, which this channel never produces.
      const wedgeTimer = setTimeout(() => {
        ttsCancelled = true;
        try { player.stop(); } catch { /* already stopped */ }
        try { Speech.stop(); } catch { /* device TTS not active */ }
        fallbackInterrupt?.();
        if (interruptedLineRef.current === text) interruptedLineRef.current = '';
        release();
      }, 90_000);
      // Latched true once the grace window has been armed at audio onset.
      // The latch prevents double-arming when both the PCM playbackModeSet
      // path and the device-TTS fallback path are in flight concurrently.
      let navGraceArmed = false;
      // Arm the BARGE_GRACE_MS grace window at actual audio hardware
      // scheduling — NOT at playbackModeSet (which fires at setAudioModeAsync,
      // before the WAV write + createAsync + 150ms leading-silence padding).
      // StreamingPcmPlayer.playbackScheduled resolves right after
      // sound.playAsync() on native or src.start() on Web Audio: the first
      // point at which the audio engine has the segment and is rendering it.
      // This mirrors speakAndWait's startBargeInListener placement but at the
      // correct, later boundary.
      //
      // The player.hasStarted guard distinguishes PCM audio from the device-TTS
      // fallback: when the stream is empty/unavailable, playNow() returns before
      // setting audible, so hasStarted stays false and the grace arm is
      // delegated to the Speech.speak block below instead.
      player.playbackScheduled.then(() => {
        if (!player.hasStarted || navGraceArmed || ttsCancelled) return;
        if (speakGen !== navSpeakGenRef.current) return;
        navGraceArmed = true;
        notifyNavAudioStarted();
      });
      streamSpeak(
        { text },
        // Gate: discard chunks (and stop the player) when voice is muted
        // mid-line so no audio arrives after the mute toggle (#mute-inflight).
        muteGatedChunkHandler(player, voiceOnRef, false),
        // TTS unavailable → fall back to device TTS so Karen is never silent.
        // onDone clears the interrupted-line ref so the foreground listener
        // does not replay a line that already finished; onStopped leaves it
        // set so a background interruption is correctly replayed on resume.
        () => {
          // If streamed audio already began playing, a late "unavailable"
          // signal must NOT start device TTS on top of it — that's a
          // double-opening ("he repeated himself").
          if (player.hasStarted) return;
          // End Trip landed while the stream was still pending — the deferred
          // fallback must not speak a stale direction (#endtrip).
          if (speakGen !== navSpeakGenRef.current) return;
          // Hard-stop the streaming player BEFORE committing to device TTS:
          // a server chunk that arrives after this point is discarded instead
          // of starting PCM playback on top of Speech.speak — that overlap is
          // exactly the "she stutters and repeats herself" glitch (#1164).
          player.stop();
          usedFallback = true;
          // Wait for the atomic character+sex cache read before speaking so
          // the fallback voice matches the companion's cached sex — a male
          // companion never falls back to Karen's female register. If the
          // cache is still unresolved the params are NEUTRAL, never female.
          // fallbackDone settles only after Speech.speak finishes (or errors)
          // so release() keeps the busy flag for the whole utterance.
          fallbackDone = (companionCacheReadyRef.current ?? Promise.resolve())
            .catch(() => {}) // hydration failure must not silence the line
            .then(
              () =>
                new Promise<void>((resolve) => {
                  // Driver already cut this line off (or ended the trip) while
                  // the cache read was in flight — must NEVER start speaking.
                  if (ttsCancelled || speakGen !== navSpeakGenRef.current) {
                    interruptedLineRef.current = '';
                    resolve();
                    return;
                  }
                  // Muted while cache hydration was in flight — do not speak.
                  // Checked separately to preserve the source-pattern test that
                  // validates the ttsCancelled/generation guard above (#mute-inflight).
                  if (!voiceOnRef.current) {
                    resolve();
                    return;
                  }
                  // Barge during device TTS: Speech.stop() may not fire
                  // onDone on every platform — release the gate explicitly.
                  // Android field bug (#silent-drive): Speech.speak can fire
                  // NEITHER onDone nor onError, which held the busy flag for
                  // the rest of the drive — first direction spoke, then total
                  // silence. Cap the wait at a generous estimate of the
                  // utterance length so one wedged fallback can never mute
                  // every later callout and quip. Settlement is idempotent:
                  // whichever of onDone/onError/interrupt/cap fires first
                  // wins, the cap timer is cleared, and the cap path hard-stops
                  // device TTS so a queued line never overlaps a still-talking
                  // fallback. interruptedLineRef is only cleared while it
                  // still holds THIS line — never a successor's replay marker.
                  let fbSettled = false;
                  const settleFallback = (stopSpeech: boolean) => {
                    if (fbSettled) return;
                    fbSettled = true;
                    clearTimeout(fbCapTimer);
                    if (stopSpeech) {
                      try { Speech.stop(); } catch { /* not speaking */ }
                    }
                    if (interruptedLineRef.current === text) {
                      interruptedLineRef.current = '';
                    }
                    resolve();
                  };
                  // Barge path already stops device TTS itself.
                  fallbackInterrupt = () => settleFallback(false);
                  const cap = Math.min(30_000, 5_000 + text.length * 80);
                  const fbCapTimer = setTimeout(() => settleFallback(true), cap);
                  // Arm the grace window at device-TTS onset — mirrors the
                  // PCM first-chunk path; both roads reach here only when
                  // audio is actually about to start playing.
                  if (!navGraceArmed) {
                    navGraceArmed = true;
                    notifyNavAudioStarted();
                  }
                  Speech.speak(text, {
                    ...fallbackSpeechParams(companionSexRef.current),
                    onDone: () => settleFallback(false),
                    onError: () => settleFallback(false),
                  });
                }),
            );
        },
        ssController.signal,
      )
        .then(async () => {
          player.end();
          if (usedFallback) {
            // player is empty so playback resolves immediately; hold the busy
            // flag until the deferred device TTS has completely finished so a
            // queued line can never start over it.
            await fallbackDone;
            return;
          }
          const playResult = await playPromise;
          // Clear the interrupted line only when the audio finished cleanly;
          // if interrupted, keep it so the foreground-resume listener can replay it.
          if (playResult !== 'interrupted') {
            interruptedLineRef.current = '';
          }
        })
        .catch(async () => {
          // Stream or play error — let any audio that already arrived finish
          // playing, then clear so a bad line is never replayed.
          player.end();
          await playPromise.catch(() => {});
          interruptedLineRef.current = '';
        })
        .finally(() => {
          unregisterInterrupt();
          clearTimeout(wedgeTimer);
          if (activeNavPlayerRef.current === player) activeNavPlayerRef.current = null;
          // Clear the abort ref only when it still belongs to THIS utterance —
          // a successor speak() may have already installed its own controller
          // (watchdog race: watchdog releases old line, new speak() starts,
          // old .finally() must not wipe the successor's controller).
          if (navSpeakAbortRef.current === ssController) navSpeakAbortRef.current = null;
          release();
        });
      return true;
    },
    [voiceOn],
  );

  /**
   * Speak user-action error feedback without interrupting an active
   * conversation. The pending slot is newest-wins and drains as soon as the
   * current voice turn releases its channel.
   */
  const speakDeferredFeedback = useCallback(
    (text: string): boolean => {
      if (!voiceOn || !text) return false;
      if (voiceTurnBusyRef.current) {
        pendingVoiceFeedbackRef.current = text;
        return true;
      }
      // Reuse the protected queue slot so an in-progress nav line cannot drop
      // an explanation for a failed user action.
      return speak(text, 'verdict');
    },
    [speak, voiceOn],
  );

  const drainPendingVoiceFeedback = useCallback(() => {
    const pendingFeedback = pendingVoiceFeedbackRef.current;
    if (!pendingFeedback) return;
    pendingVoiceFeedbackRef.current = '';
    speak(pendingFeedback, 'verdict');
  }, [speak]);

  // Replay the last interrupted line when the app returns to the foreground.
  // Uses a stable ref to track the previous state so the transition is correct.
  const appStateForReplayRef = useRef(AppState.currentState);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      const prevState = appStateForReplayRef.current;
      appStateForReplayRef.current = nextState;
      if (
        nextState === 'active' &&
        (prevState === 'background' || prevState === 'inactive') &&
        interruptedLineRef.current &&
        !navSpeakBusyRef.current
      ) {
        // Capture and clear before calling speak() to guarantee at-most-once playback.
        const line = interruptedLineRef.current;
        interruptedLineRef.current = '';
        if (line !== replayedLineRef.current) {
          replayedLineRef.current = line;
          speak(line);
        }
      }
    });
    return () => sub.remove();
  }, [speak]);

  // ── Avatar reconnect loop ────────────────────────────────────────────────

  // The concrete avatar id resolved at session-open time.  Stored so the
  // reconnect hook can reuse the same face rather than falling back to the
  // server default.
  const resolvedAvatarIdRef = useRef<string>(resolveAvatarId(DEFAULT_AVATAR_ID));

  const avatarReconnect = useAvatarReconnect({
    onOffline: () => speak(AVATAR_OFFLINE_QUIP),
    onSessionUpdate: (viewerUrl) => setAvatarViewerUrl(viewerUrl),
    avatarIdRef: resolvedAvatarIdRef,
  });

  // Keep avatarActiveRef in sync — true only while the session is confirmed alive.
  // When the reconnect machine exhausts its retries and settles to 'dead',
  // also clear avatarViewerUrl so the AvatarPanel unmounts (#531) — otherwise
  // the panel would keep showing a broken viewer for a session that no longer
  // exists (the offline quip has already fired via onOffline).
  useEffect(() => {
    avatarActiveRef.current = avatarReconnect.phase === 'polling';
    if (avatarReconnect.phase === 'dead') setAvatarViewerUrl(null);
  }, [avatarReconnect.phase]);

  // Incremented by handleAvatarOpen (on each attempt) and handleAvatarClose (on
  // close).  A stale createAvatarSession response sees a mismatched generation
  // and stops the orphaned server session rather than opening the panel.
  const avatarOpenGenRef = useRef<number>(0);

  // Synchronous mirror of avatarStarting: React state may not have flushed
  // between two rapid taps (both closures would still see avatarStarting ===
  // false), so a ref set BEFORE any await is the authoritative in-flight
  // guard.  Cleared in the same places avatarStarting is cleared (#530).
  const avatarStartingRef = useRef<boolean>(false);

  /**
   * Start an avatar session for the given character id (or the current
   * session-scoped resolvedAvatarId if none is passed).  Sets avatarActiveRef to true via
   * the sync effect above once the poll loop confirms the session is alive.
   *
   * A generation counter invalidates any in-flight createAvatarSession call
   * that completes after handleAvatarClose() has already been called — the
   * stale session is stopped server-side and the panel stays closed.
   */
  const handleAvatarOpen = useCallback(
    async (charId?: string) => {
      if (avatarStartingRef.current || avatarStarting) return;
      // Already live or reconnecting — nothing to do.
      if (
        avatarReconnect.phase === 'polling' ||
        avatarReconnect.phase === 'reconnecting'
      )
        return;
      const gen = ++avatarOpenGenRef.current;
      avatarStartingRef.current = true;
      setAvatarStarting(true);
      try {
        // Use the session-scoped resolvedAvatarId from RageContext for the
        // stored selection — NEVER re-resolve avatarCharacter here.  When the
        // stored selection is 'random', re-resolving would roll a NEW random
        // character, showing a different face than the voice applied at
        // session start.  An explicit charId (from the picker/paywall) is a
        // concrete id and is resolved defensively (unknown → random fallback).
        const resolvedId = resolveOpenAvatarId(charId, resolvedAvatarId);
        resolvedAvatarIdRef.current = resolvedId;
        const session = await createAvatarSession(resolvedId);
        // If close() was called while we awaited, discard this result and
        // immediately stop the orphaned server session.
        if (avatarOpenGenRef.current !== gen) {
          stopAvatarSession(session.sessionId).catch(() => {});
          return;
        }
        setAvatarViewerUrl(session.viewerUrl);
        avatarReconnect.open(session.sessionId);
      } catch {
        if (avatarOpenGenRef.current === gen) speak(AVATAR_OFFLINE_QUIP);
      } finally {
        // Gen-guarded: if a newer open owns the ref (or close() already
        // cleared it), a stale attempt must not clear the newer one's guard.
        if (avatarOpenGenRef.current === gen) {
          avatarStartingRef.current = false;
          setAvatarStarting(false);
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [avatarStarting, avatarReconnect.phase, resolvedAvatarId, speak],
  );

  /**
   * Tear down the live session.  Bumps the open-generation counter so any
   * in-flight createAvatarSession resolves as stale and stops its session.
   * avatarActiveRef snaps back to false via the sync effect once phase → idle.
   */
  const handleAvatarClose = useCallback(() => {
    avatarOpenGenRef.current += 1; // invalidate any pending open
    const sid = avatarReconnect.sessionId;
    avatarReconnect.close();
    setAvatarViewerUrl(null);
    avatarStartingRef.current = false;
    setAvatarStarting(false);
    if (sid) stopAvatarSession(sid).catch(() => {});
  }, [avatarReconnect]);

  // Stop any live avatar session when the screen unmounts.
  const avatarReconnectRef = useRef(avatarReconnect);
  avatarReconnectRef.current = avatarReconnect;
  useEffect(
    () => () => {
      const sid = avatarReconnectRef.current.sessionId;
      avatarReconnectRef.current.close();
      if (sid) stopAvatarSession(sid).catch(() => {});
    },
    [],
  );

  // ---------- Companion profile: load frequency + profanity settings ----------
  // Fetched once when the user's session is ready. Errors are silently swallowed
  // so a missing/stale profile never prevents the map from loading.
  useEffect(() => {
    // Seed the character ref as early as possible from the last-known value in
    // AsyncStorage so the mount greeting (which can fire before the server
    // profile resolves) uses the correct character's fallback instead of
    // defaulting to Karen. This does NOT flip profileResolvedRef — only the
    // authoritative server profile does that.
    // The character+sex voice snapshot is ONE JSON record committed in a
    // single write, so it can never be torn — without the sex a quip fired
    // before the server profile resolves would fall back to the character's
    // female voice mapping (e.g. reverend:male briefly speaking as Dorothy
    // instead of Adam). Device-TTS fallbacks await companionCacheReadyRef so
    // they can't race this read. The legacy raw character key is read only
    // to seed the character (fallback-text selection) on pre-snapshot
    // installs; it never contributes to the sex.
    companionCacheReadyRef.current = AsyncStorage.multiGet([
      COMPANION_VOICE_PROFILE_KEY,
      COMPANION_CHARACTER_KEY,
    ])
      .then((pairs) => {
        if (profileResolvedRef.current) return; // server profile already won
        const snapshot = parseCompanionVoiceProfile(
          pairs.find(([k]) => k === COMPANION_VOICE_PROFILE_KEY)?.[1] ?? null,
        );
        if (snapshot) {
          companionCharacterRef.current = snapshot.character;
          companionSexRef.current = snapshot.sex; // null → NEUTRAL register
          // Seed the presentational profile too so labels ("Poke …", menu
          // header) show the cached character's name instead of "Karen"
          // while the server profile is still loading (or unreachable).
          setBuddyProfile((prev) => prev ?? {
            characterType: snapshot.character,
            sex: snapshot.sex,
            ethnicity: null,
            companionName: null,
            portraitUrl: null,
          });
          return;
        }
        // Legacy upgrade path: character only, sex stays null (neutral).
        const legacy = pairs.find(([k]) => k === COMPANION_CHARACTER_KEY)?.[1];
        if (legacy) companionCharacterRef.current = legacy;
      })
      .catch(() => {}); // cache unreadable — refs stay at neutral defaults

    getCompanionProfile()
      .then((profile) => {
        if (!profile) return;
        const charType = profile.character_type ?? 'buddy';
        companionCharacterRef.current = charType;
        companionSexRef.current = profile.sex ?? null;
        profileResolvedRef.current = true;
        // Persist the character+sex voice snapshot as ONE atomic JSON write
        // so the next mount seeds a consistent pairing — an absent sex is
        // stored as null, overwriting any stale sex from a prior companion.
        AsyncStorage.setItem(
          COMPANION_VOICE_PROFILE_KEY,
          JSON.stringify({ v: 1, character: charType, sex: profile.sex ?? null }),
        ).catch(() => {});
        // Legacy raw key kept ONLY for gate.tsx's kid-safe check.
        AsyncStorage.setItem(COMPANION_CHARACTER_KEY, charType).catch(() => {});
        setCompanionFreq(profile.frequency_dial ?? 100);
        // Capture the display fields for the "See My Buddy" portrait card. This
        // is purely presentational and never affects quip/speech logic above.
        setBuddyProfile({
          characterType: charType,
          sex: profile.sex ?? null,
          ethnicity: profile.ethnicity ?? null,
          companionName: profile.companion_name ?? null,
          portraitUrl: resolveCompanionPortraitUrl(profile.portrait_url),
        });
      })
      .catch(() => {});
    // Check whether the driver has previously taken the interview so we can
    // show "Review Answers" instead of "Get to Know You" in settings.
    getInterviewAnswers()
      .then((ia) => { if (ia && ia.answers.length > 0) setInterviewAnswered(true); })
      .catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------- Shotgun Buddy discovery banner ----------
  // Shown once to users who signed up before the companion wizard existed.
  // Checks AsyncStorage for the "already prompted" flag; if absent and the
  // user is authenticated, shows a dismissible banner on the map that routes
  // to the wizard. Never shown again once dismissed OR after wizard completion.
  useEffect(() => {
    if (!hydrated) return;
    // Server-side wizard_completed is the source of truth: legacy accounts
    // (auto-created Karen default, pre-wizard) have it false until the driver
    // actually finishes the 7-step wizard. Force them into the wizard on
    // every app launch until they've genuinely picked a companion — the old
    // once-per-install prompted key let legacy users stay stuck on Karen
    // forever (#1078). The key is still written for older builds that read it.
    getCompanionProfile().then((profile) => {
      // profile is null when unauthenticated.
      if (needsCompanionSelection(profile)) {
        AsyncStorage.setItem(SHOTGUN_BUDDY_PROMPTED_KEY, '1').catch(() => {});
        router.push('/(wizard)/step1' as any);
      }
    }).catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated]);

  // ---------- First-run operating instructions (#instructions) ----------
  // Shown exactly once after settings hydrate on the very first map load:
  // explains the wake phrase (with the companion's ACTUAL name), the map tap
  // controls, and voice commands. "Continue" then runs the mic and GPS
  // permission dialogs back-to-back so ALL permissions are handled upfront —
  // no surprise GPS dialog later when navigation starts. Replaces the old
  // one-line "Hey Karen" alert (HEY_KAREN_PROMPTED_KEY is still written for
  // older builds that read it).
  const [showInstructions, setShowInstructions] = useState(false);
  const [instructionsFirstRun, setInstructionsFirstRun] = useState(false);
  useEffect(() => {
    if (!hydrated || Platform.OS === 'web') return;
    AsyncStorage.getItem(INSTRUCTIONS_SEEN_KEY)
      .then((raw) => {
        if (raw) return; // already shown
        setInstructionsFirstRun(true);
        setShowInstructions(true);
      })
      .catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated]);
  const handleInstructionsProceed = useCallback(async () => {
    setShowInstructions(false);
    setInstructionsFirstRun(false);
    // Mic first (wake word on) — marked seen ONLY when granted, so a denied
    // or dismissed OS dialog retries the whole flow on the next map load.
    const granted = await setWakeOn(true);
    if (granted) {
      AsyncStorage.setItem(INSTRUCTIONS_SEEN_KEY, '1').catch(() => {});
      AsyncStorage.setItem(HEY_KAREN_PROMPTED_KEY, '1').catch(() => {});
    }
    // GPS immediately after — get every permission over with upfront
    // (no-op dialog-wise if the mount effect already got it granted).
    try { await Location.requestForegroundPermissionsAsync(); } catch { /* dialog unavailable */ }
  }, [setWakeOn]);

  // ---------- hands-free voice turns ("Hey Karen, ...") ----------
  // 'idle' = wake loop listening in background; the other states pause it so
  // she doesn't transcribe her own voice.
  const [voiceTurn, setVoiceTurn] = useState<
    'idle' | 'listening' | 'thinking' | 'speaking'
  >('idle');
  /**
   * Ref mirror of voiceTurn state — readable inside callbacks and event
   * handlers (e.g. onMapTalkTap) without needing them to re-close over the
   * state value.  Updated synchronously via a useEffect so it is always at
   * most one render behind; that is fine for user-gesture handlers which fire
   * after the render that set the state.
   */
  const voiceTurnRef = useRef<'idle' | 'listening' | 'thinking' | 'speaking'>('idle');
  useEffect(() => {
    voiceTurnRef.current = voiceTurn;
    // When the turn ends (idle), discard any stale pending hand-over so it
    // can never bleed into the next session's speakAndWait call.
    if (voiceTurn === 'idle') pendingHandOverRef.current = false;
  }, [voiceTurn]);
  /**
   * Tap-to-finish signal (#map-tap-talk): when true, waitForEndOfSpeech
   * returns on the next poll tick without waiting for the natural silence
   * gate.  The listen functions (listenOnce / listenOnceRaw) then proceed
   * directly to stopRecording and transcription — submitting whatever the
   * driver said so far as the turn.  Always cleared at the START of each
   * listen session (before setVoiceTurn('listening')) so a stale flag from
   * a cancelled or cross-session tap can never be consumed by the wrong
   * recorder.  Also cleared by waitForEndOfSpeech on consumption.
   */
  const eosForceFinishRef = useRef(false);
  /**
   * Pending hand-over signal (#map-tap-talk): set when the driver taps the
   * map while the indicator is amber/red but convoInterruptRef is null —
   * i.e. during transcription or an AI request (thinking state) where there
   * is no live audio to interrupt.  When speakAndWait next runs it checks
   * this flag first; if set it discards the incoming reply and returns
   * immediately so the convo loop opens the mic instead.  Cleared on idle
   * (via voiceTurn useEffect above) and in speakAndWait on consumption.
   */
  const pendingHandOverRef = useRef(false);
  const voiceHistoryRef = useRef<RageTurn[]>([]);
  // Turns not yet folded into server-side long-term companion memory. The
  // in-context history above is capped at 10 turns, but NOTHING is allowed to
  // be forgotten long-term (#memory): every exchange lands here and is flushed
  // to /companion/memory/update when a conversation session closes and at trip
  // end — not only at trip end, so chats outside a trip are remembered too.
  const unsavedMemoryTurnsRef = useRef(
    new CompanionMemoryBuffer<{
      turn: RageTurn;
      epochSnapshot: CompanionMemoryEpochSnapshot;
    }>(),
  );
  const handleForgetCompanionMemory = useCallback(() => {
    if (clearingCompanionMemory) return;
    showConfirm({
      title: 'Forget everything?',
      message: "This permanently clears Karen's memory and trip count. This can't be undone.",
      confirmText: 'Forget everything',
      cancelText: 'Cancel',
      onConfirm: () => {
        // Invalidate the current conversation generation synchronously, before
        // DELETE begins. Replies from a turn already in flight are now stale
        // and cannot be appended or flushed after the reset.
        unsavedMemoryTurnsRef.current.beginReset();
        setClearingCompanionMemory(true);
        clearCompanionMemory()
          .then((resetEpoch) => {
            if (resetEpoch === null) {
              showAlert('Couldn’t clear memory', 'Please check your connection and try again.');
              return;
            }
            setCompanionMemory({ summary: null, tripCount: 0, resetEpoch });
            setCompanionMemoryStatus('ready');
            showAlert('Memory cleared', 'Karen is starting fresh.');
          })
          .finally(() => setClearingCompanionMemory(false));
      },
    });
  }, [clearingCompanionMemory]);
  const flushCompanionMemory = useCallback(() => {
    const unsaved = unsavedMemoryTurnsRef.current.drain();
    if (!unsaved.length) return;
    const batches: Array<{
      turns: RageTurn[];
      epochSnapshot: CompanionMemoryEpochSnapshot;
    }> = [];
    for (const entry of unsaved) {
      const previous = batches[batches.length - 1];
      if (
        previous &&
        previous.epochSnapshot.owner === entry.epochSnapshot.owner &&
        previous.epochSnapshot.resetEpoch === entry.epochSnapshot.resetEpoch
      ) {
        previous.turns.push(entry.turn);
      } else {
        batches.push({
          turns: [entry.turn],
          epochSnapshot: entry.epochSnapshot,
        });
      }
    }
    for (const batch of batches) {
      updateCompanionMemory(batch.turns, batch.epochSnapshot).catch(() => {});
    }
  }, []);

  // Every live native barge listener, so the universal stop can release the
  // recognizer + mic hold IMMEDIATELY instead of waiting for the owning turn's
  // finally block (up to the stream watchdog, 30-45s) (#stop-everything).
  const activeBargeHandlesRef = useRef(new Set<BargeInHandle>());

  const speakAndWait = useCallback(
    async (
      text: string,
      opts?: { forceAudio?: boolean; bargeIn?: boolean },
    ): Promise<string | null> => {
      if (!text) return null;
      // Pending hand-over from a tap during thinking (#map-tap-talk): the AI
      // reply arrived but the driver already grabbed the mic (indicator is
      // already green).  Discard the reply regardless of muted state — the
      // driver's deliberate hand-over must take priority.  Also wipe any
      // previously stored reply so it can never surface on voice re-enable.
      if (pendingHandOverRef.current) {
        pendingHandOverRef.current = false;
        pendingVoiceTurnReplyRef.current = ''; // suppress stale replay
        return null;
      }
      if (!voiceOn && !opts?.forceAudio) {
        // Muted mid-conversation — store for replay when voice re-enables,
        // consistent with the verdict recovery pattern (#228)
        pendingVoiceTurnReplyRef.current = text;
        return null;
      }
      // Clear any stored reply now that we're actually speaking
      pendingVoiceTurnReplyRef.current = '';
      setVoiceTurn('speaking');
      // When server TTS is unavailable the fallback fires Speech.speak() async.
      // We capture a promise that resolves on its onDone/onError callback so
      // the mic pad below never starts before Karen finishes speaking (#18).
      // Declared outside the try so the catch can still await it — if the 30s
      // stream watchdog fires AFTER the device-voice fallback started, we must
      // not re-open the mic while Speech.speak is still audible.
      let fallbackPromise: Promise<void> = Promise.resolve();
      // Streaming player: audible within ~1s of the server's first chunk
      // instead of after the full clip downloads (#1098). play() waits
      // internally for the first ~0.5s of audio (or end()).
      const player = new StreamingPcmPlayer();
      activeTurnPlayerRef.current = player; // bubble tap can stop her (#tap-to-hush)
      const playPromise = player.play();
      // Mute gate for this player: stops the player and discards chunks on first
      // muted chunk, consistent with the nav-channel pattern (#mute-inflight).
      const gatedChunk = muteGatedChunkHandler(player, voiceOnRef, !!opts?.forceAudio);
      // Canned lines opt into barge-in only while a voice turn owns the mic.
      // Deterministic navigation instructions deliberately omit this flag so a
      // driver cannot accidentally cut off a safety-critical turn instruction.
      const bargeInEnabled = opts?.bargeIn === true;
      // #barge-everywhere: canned voice-turn lines are interruptible too. The
      // wake recognizer is paused during voice turns, so run our own listener
      // (same pattern as the streamed-chat barge). Armed once, shortly after
      // the first audio chunk so the player's audio mode settles first.
      let bargeHandle: BargeInHandle | null = null;
      let bargeArmed = false;
      let bargeStopped = false;
      let bargeCancelled = false;
      let fallbackInterrupt: (() => void) | null = null;
      // Capture the driver's barge utterance so the caller can re-queue it as
      // the next convo turn (#speakAndWait-barge). Previously onCommand was a
      // no-op () => {} which silently dropped the driver's words.
      let bargeCommandText: string | null = null;
      const bargeHandoff = createBargeCommandHandoff();
      // Hand-over hook (#map-tap-talk): a map tap while she's speaking cuts
      // this line via the SAME path a voice barge uses, so all the fallback
      // gates release and the convo loop reaches the mic promptly.
      // handOverResolve is included in the Promise.race so the race exits
      // immediately — the caller does NOT wait for the 30s stream watchdog.
      let handOverResolve: (() => void) | undefined;
      const handOverSignal = new Promise<void>((res) => { handOverResolve = res; });
      const handOverInterrupt = () => {
        bargeCancelled = true;
        player.stop();
        try { Speech.stop(); } catch { /* device TTS not active */ }
        fallbackInterrupt?.();
        handOverResolve?.(); // settle the streamSpeak race immediately
      };
      if (bargeInEnabled) convoInterruptRef.current = handOverInterrupt;
      const armBarge = () => {
        if (!bargeInEnabled || bargeArmed) return;
        bargeArmed = true;
        // Gate on the player's explicit readiness signal, not a timer (same
        // contract as the streamed-chat barge): starting the recognizer's
        // voice-chat session BEFORE the player's mode set lets the later
        // mode set reconfigure the audio session mid-sentence — an audible
        // chop — and strip AEC. For the device-TTS fallback (empty stream)
        // playbackModeSet resolves when play() settles, so the barge still
        // arms. A late arm is safe: bargeStopped is re-checked.
        player.playbackModeSet.then(() => {
          if (bargeStopped) return;
          startBargeInListener({
            getSpokenText: () => text,
            onInterrupt: () => {
              bargeHandoff.acceptInterrupt();
              handOverInterrupt();
            },
            onCommand: (t) => bargeHandoff.acceptCommand(t),
          }).then((h) => {
            if (!h) return;
            if (bargeStopped) h.stop();
            else {
              bargeHandle = h;
              activeBargeHandlesRef.current.add(h);
            }
          }).catch(() => {});
        });
      };
      const stopBarge = () => {
        bargeStopped = true;
        if (bargeHandle) activeBargeHandlesRef.current.delete(bargeHandle);
        bargeHandle?.stop();
        bargeHandle = null;
      };
      try {
        // Watchdog: a server stream that never settles must not wedge the voice
        // turn forever (busy flag stays up → buddy silently ignores every
        // later "Hey Buddy"). 30s covers even long replies with slow networks.
        await Promise.race([
          streamSpeak(
            { text },
            (b64) => {
              // Gate: discard chunk and stop player on first muted chunk (#mute-inflight).
              gatedChunk(b64);
              // Skip side-effects (armBarge) when the chunk was discarded by the gate.
              if (!voiceOnRef.current && !opts?.forceAudio) return;
              armBarge();
            },
            () => {
              // Streamed audio already audible → never layer device TTS on top.
              if (player.hasStarted) return;
              voiceDebugLog('voice: server TTS unavailable → device voice');
              armBarge();
              fallbackPromise = new Promise<void>((resolve) => {
                // Safety cap: if Speech.speak never fires onDone/onError (seen
                // on iOS after audio-session churn), release the gate anyway.
                const cap = setTimeout(resolve, 20000);
                const done = () => {
                  clearTimeout(cap);
                  resolve();
                };
                // Barge during device TTS: Speech.stop() may not fire onDone
                // on every platform — release the gate explicitly.
                fallbackInterrupt = done;
                // Driver already cut this line off while hydration was in
                // flight — an interrupted line must NEVER start speaking.
                if (bargeCancelled) {
                  done();
                  return;
                }
                // Await the atomic cache read so the fallback register matches
                // the cached companion sex (neutral while unresolved).
                (companionCacheReadyRef.current ?? Promise.resolve()).then(() => {
                  // Re-check after the async cache await: a hand-over tap may
                  // have fired and resolved the streamSpeak race while hydration
                  // was pending. Without this guard Speech.speak would start on
                  // a stale reply after the mic is already open (#map-tap-talk).
                  if (bargeCancelled) { done(); return; }
                  // Muted while cache hydration was in flight — do not speak (#mute-inflight).
                  if (!voiceOnRef.current && !opts?.forceAudio) { done(); return; }
                  Speech.speak(text, {
                    ...fallbackSpeechParams(companionSexRef.current),
                    onDone: done,
                    onError: done,
                  });
                });
              });
            },
          ),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('TTS stream timed out')), 30000),
          ),
          // Hand-over signal: driver tapped while she was speaking — exit the
          // race immediately so the convo loop can re-open the mic promptly
          // without waiting for the 30s stream watchdog (#map-tap-talk).
          handOverSignal,
        ]);
        // Playback resolves when audio actually finishes (#18). For the
        // fallback path the player is empty → resolves immediately after
        // end(); fallbackPromise then holds the gate until Speech.speak
        // fires onDone.
        player.end();
        voiceDebugLog(player.isEmpty ? 'voice: 0 audio chunks received' : 'voice: audio received, playing…');
        await Promise.all([playPromise, fallbackPromise]);
        voiceDebugLog('voice: playback finished');
        // brief pad so mic doesn't catch the tail of the audio
        await new Promise((r) => setTimeout(r, 250));
      } catch (e) {
        voiceDebugLog(`voice FAILED: ${e instanceof Error ? e.message.slice(0, 60) : 'unknown'}`);
        // Let any audio that already streamed in finish, and if the
        // device-voice fallback already started, wait for it (it has a
        // 20s safety cap) so the mic doesn't re-open over audible speech.
        player.end();
        await playPromise.catch(() => {});
        await fallbackPromise.catch(() => {});
        // she sulks silently
      } finally {
        // onInterrupt stops playback immediately, but onCommand arrives only
        // after the driver's sentence is final or has settled. Keep the native
        // listener alive for that bounded handoff window before tearing it down,
        // otherwise the canned line returns null and convoLoop loses the words.
        bargeCommandText = await bargeHandoff.waitForCommand();
        stopBarge();
        if (convoInterruptRef.current === handOverInterrupt) {
          convoInterruptRef.current = null;
        }
      }
      // Return the driver's barge utterance (if any) so callers can re-queue
      // it as the next convo turn instead of silently dropping it.
      return bargeCommandText;
    },
    [voiceOn],
  );

  // Forward ref — filled in after navigateVoiceDest is defined (below fireEventRef).
  // runVoiceCommand and startManualTurn call this ref so they don't need to list
  // the full navigateVoiceDest dep chain.
  const navigateVoiceDestRef = useRef<((q: string, silent?: boolean) => Promise<boolean>) | null>(null);

  /**
   * Offline/error fallback that respects the active character: Karen speaks
   * her canned library; everyone else gets a neutral functional line so no
   * character ever drops a Karen insult verbatim.
   */
  const characterFallback = useCallback(
    (event: NavigationEvent, level: typeof rageLevel): string =>
      // Only Karen speaks her canned library, and only once the server profile
      // has definitively resolved to Karen. While the profile is still loading
      // (profileResolvedRef false) the active character is unknown, so we must
      // use the neutral fallback rather than risk leaking a Karen insult for a
      // non-Karen (e.g. kid-safe) companion.
      profileResolvedRef.current && companionCharacterRef.current === 'karen'
        ? getFallbackQuip(event, level)
        : getNeutralFallback(event),
    [],
  );

  const runVoiceCommand = useCallback(
    async (command: string, opts?: { forceAudio?: boolean; bargeIn?: boolean }) => {
      // Every reply generated as part of a voice command is conversational,
      // including deterministic confirmations and error fallbacks. Keep the
      // opt-in local to this turn so normal/nav speech remains non-interruptible.
      opts = { ...opts, bargeIn: true };
      const memoryGeneration = unsavedMemoryTurnsRef.current.captureGeneration();
      const memoryEpochSnapshot = await captureCompanionMemoryEpoch();
      // Hand-over tap that fired before this turn even started (e.g. during
      // transcribeClip or between listenOnceRaw and runVoiceCommand): the mic
      // is already green; return immediately so the convo loop re-opens it.
      if (pendingHandOverRef.current) {
        pendingHandOverRef.current = false;
        pendingVoiceTurnReplyRef.current = '';
        return null;
      }
      setVoiceTurn('thinking');
      // Set when the driver barged in mid-reply — the interrupting sentence
      // is returned so the convo loop processes it as the next turn.
      let bargeText: string | null = null;
      try {
        // Detect "my name is X" / "call me X" before hitting the AI (#55)
        const nameCmd = parseNameCommand(command, voiceHistoryRef.current);
        if (nameCmd) {
          setDriverName(nameCmd.name);
          voiceHistoryRef.current = nameCmd.history;
          bargeText = await speakAndWait(nameCmd.reply, opts);
          return bargeText;
        }

        // Detect "memorize this place" — save the current spot to Places to
        // Remember so the driver can pull up directions to it another day.
        if (parseMemorizeIntent(command)) {
          const pos = carPosRef.current ?? originRef.current;
          if (!pos) {
            bargeText = await speakAndWait("I can't tell where we are yet — give me a second to find us on the map.", opts);
            return bargeText;
          }
          const now = new Date();
          const timestampLabel = `Spot · ${now.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
          // Resolve a real name (street or business) via reverse geocoding;
          // fall back to the timestamp label offline / when nothing resolves.
          const resolvedName = await reverseGeocodeLabel(pos.latitude, pos.longitude);
          const label = resolvedName ?? timestampLabel;
          try {
            await addRemembered({
              displayName: label,
              shortName: label,
              lat: pos.latitude,
              lon: pos.longitude,
              hasResolvedLabel: Boolean(resolvedName),
            });
          } catch {
            bargeText = await speakAndWait("Hmm, I couldn't save that spot — my memory hiccuped. Try me again in a second.", opts);
            return bargeText;
          }
          loadSavedPlaces().then(setSaved).catch(() => {});
          bargeText = await speakAndWait(
            resolvedName
              ? `Got it — I'll remember ${resolvedName}. It's on your Places to Remember list whenever you want to come back.`
              : "Got it — I'll remember this spot. It's on your Places to Remember list whenever you want to come back.",
            opts,
          );
          return bargeText;
        }

        // Detect a targeted rename — "rename the Tuesday spot to grandma's
        // house" — which renames an OLDER remembered entry by its current
        // name (fuzzy/case-insensitive). Checked before the referent form
        // below; referent-only targets ("rename it to X") return null here.
        const renameByName = parseRenameByNameIntent(command);
        if (renameByName) {
          const places = await loadSavedPlaces();
          const matches = findRememberedMatches(renameByName.target, places.remembered ?? []);
          if (matches.length === 1) {
            try {
              await renameRemembered(matches[0]!.savedAt, renameByName.newName);
            } catch {
              bargeText = await speakAndWait("Hmm, I couldn't rename that spot — my memory hiccuped. Try me again in a second.", opts);
              return bargeText;
            }
            loadSavedPlaces().then(setSaved).catch(() => {});
            bargeText = await speakAndWait(`Done — "${matches[0]!.shortName}" is now "${renameByName.newName}". You'll find it on your Places to Remember list.`, opts);
            return bargeText;
          }
          if (matches.length > 1) {
            const names = matches.slice(0, 4).map((m) => `"${m.shortName}"`).join(', ');
            bargeText = await speakAndWait(`I found a few spots that sound like "${renameByName.target}": ${names}. Say the full name of the one you want me to rename.`, opts);
            return bargeText;
          }
          if ((places.remembered ?? []).length === 0) {
            bargeText = await speakAndWait("I don't have any remembered spots yet — say 'memorize this place' first, then we can name it.", opts);
            return bargeText;
          }
          bargeText = await speakAndWait(`I don't have a remembered spot called "${renameByName.target}". Check your Places to Remember list for its exact name.`, opts);
          return bargeText;
        }

        // Detect "call it X" / "name that place X" — rename the newest
        // remembered spot (natural follow-up right after "memorize this place").
        const renameTo = parseRenameRememberedIntent(command);
        if (renameTo) {
          const places = await loadSavedPlaces();
          const newest = places.remembered?.[0];
          if (!newest) {
            bargeText = await speakAndWait("I don't have any remembered spots yet — say 'memorize this place' first, then we can name it.", opts);
            return bargeText;
          }
          try {
            await renameRemembered(newest.savedAt, renameTo);
          } catch {
            bargeText = await speakAndWait("Hmm, I couldn't rename that spot — my memory hiccuped. Try me again in a second.", opts);
            return bargeText;
          }
          loadSavedPlaces().then(setSaved).catch(() => {});
          bargeText = await speakAndWait(`Done — that spot is now "${renameTo}". You'll find it on your Places to Remember list.`, opts);
          return bargeText;
        }

        // Detect navigation intent — "take me to X", "go to X", "directions to X", etc.
        const navQuery = parseNavIntent(command);
        if (navQuery) {
          await navigateVoiceDestRef.current?.(navQuery);
          return;
        }

        const history = voiceHistoryRef.current.slice(-10);
        const voiceContext = buildVoiceContext(driverName);
        // Wait for the cached character snapshot before the first chat turn —
        // otherwise a cold-start voice command races hydration and the server
        // falls back to the Karen persona for a non-Karen companion.
        await Promise.resolve(companionCacheReadyRef.current).catch(() => {});
        // Hand-over tap that fired during the setup/hydration await above: the
        // driver grabbed the mic while we were waiting for the character cache.
        // Restore the green indicator and return so the convo loop opens the mic.
        if (pendingHandOverRef.current) {
          pendingHandOverRef.current = false;
          pendingVoiceTurnReplyRef.current = '';
          setVoiceTurn('listening'); // restore green — was flipped to amber above
          return null;
        }
        voiceDebugLog(`command: "${command.slice(0, 50)}"`);
        convoNavRequestRef.current = null; // fresh turn — no stale nav handoff
        const chatParams = {
          content: command,
          rageLevel,
          history,
          context: voiceContext,
          characterHint: companionCharacterRef.current,
        };
        let reply = '';
        if (voiceOn || opts?.forceAudio) {
          // One round-trip: reply text + sentence-pipelined audio together
          // (#convo-latency). Audio starts on the FIRST sentence, while the
          // rest of the reply is still being written server-side.
          const player = new StreamingPcmPlayer();
          activeTurnPlayerRef.current = player; // bubble tap can stop her (#tap-to-hush)
          const playPromise = player.play();
          // Mute gate: stops the player and discards chunks on first muted chunk,
          // consistent with the nav-channel and speakAndWait patterns (#mute-inflight).
          const gatedChunk = muteGatedChunkHandler(player, voiceOnRef, !!opts?.forceAudio);
          let ttsUnavailable = false;
          // Barge-in (#barge-in): once she's audibly speaking, the on-device
          // recognizer listens for the driver talking OVER her (echo-cancelled
          // session + text-level echo filter). On an accepted interruption
          // playback stops instantly and the interrupting sentence becomes
          // the next turn — no wake phrase, no re-recording.
          let spokenText = '';
          let turnOver = false;
          let bargeInterrupted = false;
          // Turn-local nav tag (#voice-nav): committed to convoNavRequestRef
          // only when THIS turn finishes cleanly — a barged or hushed turn's
          // tag must never route, and a stale background stream from an
          // interrupted turn must never overwrite a later turn's handoff.
          let turnNavTarget: string | null = null;
          // Object wrapper (not a plain let): the handle is assigned inside
          // an async .then, which TS control-flow analysis can't see.
          const barge: { handle: BargeInHandle | null } = { handle: null };
          let bargeResolve: ((t: string) => void) | undefined;
          const bargeFired = new Promise<string>((res) => {
            bargeResolve = res;
          });
          let bargeStarted = false;
          // Guard: true once the driver hand-over fires, so post-interrupt
          // audio callbacks cannot flip the indicator back to 'speaking'.
          let turnHandedOver = false;
          // Shared with the map-tap hand-over (#map-tap-talk): one tap while
          // she's streaming a reply behaves exactly like a voice barge —
          // playback stops, the turn settles, the loop opens the mic.
          const chatHandOverInterrupt = () => {
            bargeInterrupted = true;
            turnHandedOver = true;
            voiceDebugLog('barge-in: driver interrupted — stopping playback');
            player.stop();
            // Resolve bargeFired immediately so the Promise.race below settles
            // now rather than waiting up to 45 s for the chat-stream watchdog.
            // bargeText stays '' — the driver hand-over has no spoken barge
            // sentence; the convo loop opens the recorder on the next turn.
            bargeResolve?.('');
          };
          convoInterruptRef.current = chatHandOverInterrupt;
          const startBarge = () => {
            if (bargeStarted) return;
            bargeStarted = true;
            // Explicit readiness signal — NOT a timer: the recognizer must
            // configure the audio session AFTER the player's own mode set so
            // its voice-chat (echo-cancelled) session is the one that sticks.
            // Slow chunks or another player holding the serialized playback
            // queue can delay that mode set arbitrarily; starting earlier
            // would let the later mode set strip AEC mid-reply.
            player.playbackModeSet.then(() => {
              // Skip if the turn ended, or play() resolved without any real
              // audio (empty stream / stopped before start) — nothing to
              // barge into, and the recognizer must never outlive the turn.
              if (turnOver || !player.hasStarted) return;
              startBargeInListener({
                getSpokenText: () => spokenText,
                onInterrupt: chatHandOverInterrupt,
                onCommand: (t) => bargeResolve?.(t),
              })
                .then((h) => {
                  if (!h) return;
                  // The turn may already be over by the time the recognizer
                  // finished starting — never leave a rogue session running.
                  if (turnOver) h.stop();
                  else {
                    barge.handle = h;
                    activeBargeHandlesRef.current.add(h);
                  }
                })
                .catch(() => {});
            });
          };
          try {
            // Stage timing (#reply-latency): AI request fires the instant the
            // transcript landed; first text delta and first audio byte are
            // marked once each so logs prove where remaining latency goes.
            voiceTurnTimingMark('ai-request');
            let firstText = true;
            let firstAudio = true;
            const streamAndPlay = (async () => {
              reply = await Promise.race([
                streamChatWithAudio(
                  chatParams,
                  (b64) => {
                    // Gate: stop player and discard chunk on first muted chunk (#mute-inflight).
                    gatedChunk(b64);
                    // Skip side-effects when the chunk was discarded by the gate.
                    if (!voiceOnRef.current && !opts?.forceAudio) return;
                    if (firstAudio) {
                      firstAudio = false;
                      voiceTurnTimingMark('first-audio');
                    }
                    // Guard: if the driver hand-over already fired, do NOT flip
                    // the indicator back to 'speaking' — the mic is already
                    // green and the recorder is about to open.
                    if (!player.hasStarted && !turnHandedOver) setVoiceTurn('speaking');
                    startBarge();
                  },
                  () => {
                    ttsUnavailable = true;
                  },
                  (text) => {
                    if (firstText) {
                      firstText = false;
                      voiceTurnTimingMark('first-text');
                    }
                    spokenText += text;
                  },
                  (navQuery) => {
                    // Hands-free navigation (#voice-nav): she decided on a
                    // destination mid-conversation. Held turn-local; committed
                    // below only if the turn ends clean (no barge, no hush).
                    if (!turnOver) turnNavTarget = navQuery;
                    voiceDebugLog(`voice-nav: "${navQuery.slice(0, 50)}"`);
                  },
                ),
                new Promise<never>((_, reject) =>
                  setTimeout(() => reject(new Error('chat stream timed out')), 45000),
                ),
              ]);
              player.end();
              await playPromise;
            })();
            const outcome = await Promise.race([
              streamAndPlay.then(() => 'done' as const),
              bargeFired.then((t) => {
                bargeText = t;
                return 'barge' as const;
              }),
            ]);
            if (outcome === 'done' && bargeInterrupted && bargeText === null) {
              // Playback was cut but the interrupting sentence hasn't settled
              // yet — wait for it (bounded) so the driver's words aren't lost.
              bargeText = await Promise.race([
                bargeFired,
                new Promise<string>((res) =>
                  setTimeout(() => res(''), BARGE_MAX_WAIT_MS + 500),
                ),
              ]);
            }
            if (bargeInterrupted) {
              // Driver talked over her. Playback is already stopped; let the
              // stream finish in the background (late chunks are discarded)
              // and keep the partial reply she actually got out for history.
              streamAndPlay.catch(() => {});
              if (spokenText) reply = spokenText;
            } else if (needsSpeakFallback(reply, player.hasStarted)) {
              // No audio ever arrived (Murf down / empty stream) — fall back
              // to the tried-and-true speak path with its device-voice net.
              voiceDebugLog(
                ttsUnavailable ? 'chat: TTS unavailable → speak fallback' : 'chat: no audio → speak fallback',
              );
              // speakAndWait starts its own barge listener — stop this turn's
              // listener FIRST so two sessions never fight over the singleton
              // native recognizer (#barge-everywhere review).
              if (barge.handle) activeBargeHandlesRef.current.delete(barge.handle);
              barge.handle?.stop();
              barge.handle = null;
              // Never start late fallback speech after a tap-to-hush.
              if (!convoCancelRef.current) bargeText = await speakAndWait(reply, opts);
            } else {
              // brief pad so the mic doesn't catch the tail of the audio
              await new Promise((r) => setTimeout(r, 250));
              // A queued recognizer result may have landed just as she
              // finished — grab it (bounded) rather than dropping it.
              if (bargeInterrupted && bargeText === null) {
                bargeText = await Promise.race([
                  bargeFired,
                  new Promise<string>((res) =>
                    setTimeout(() => res(''), BARGE_MAX_WAIT_MS + 500),
                  ),
                ]);
              }
            }
          } catch (err) {
            // Let any already-buffered audio drain before the outer catch
            // starts fallback speech — otherwise the two overlap (#review).
            player.end();
            await playPromise.catch(() => {});
            throw err;
          } finally {
            turnOver = true;
            if (convoInterruptRef.current === chatHandOverInterrupt) {
              convoInterruptRef.current = null;
            }
            if (barge.handle) activeBargeHandlesRef.current.delete(barge.handle);
            barge.handle?.stop();
            if (activeTurnPlayerRef.current === player) activeTurnPlayerRef.current = null;
            // Commit the nav handoff only for a clean turn (#voice-nav): the
            // driver talking over her or tapping her quiet vetoes the route.
            if (turnNavTarget && !bargeInterrupted && !convoCancelRef.current) {
              convoNavRequestRef.current = turnNavTarget;
            }
          }
        } else {
          reply = await streamChat(chatParams, () => {});
          if (reply) await speakAndWait(reply, opts); // muted: stores for replay
        }
        voiceDebugLog(reply ? `reply: "${reply.slice(0, 50)}"` : 'reply: (empty)');
        if (reply) {
          voiceHistoryRef.current = [
            ...history,
            { role: 'user' as const, content: command },
            { role: 'assistant' as const, content: reply },
          ].slice(-10);
          // Long-term memory feed — uncapped; flushed at session close (#memory)
          if (memoryEpochSnapshot) {
            unsavedMemoryTurnsRef.current.append(
              memoryGeneration,
              {
                turn: { role: 'user', content: command },
                epochSnapshot: memoryEpochSnapshot,
              },
              {
                turn: { role: 'assistant', content: reply },
                epochSnapshot: memoryEpochSnapshot,
              },
            );
          }
        }
      } catch (e) {
        voiceDebugLog(`chat FAILED: ${e instanceof Error ? e.message.slice(0, 60) : 'unknown'}`);
        bargeText = await speakAndWait(characterFallback('idle', rageLevel), opts);
      }
      return bargeText;
    },
    [rageLevel, speakAndWait, driverName, setDriverName, characterFallback, voiceOn],
  );

  /**
   * Record a follow-up clip (~5s) and return its transcript (local Whisper).
   * Returns null when microphone permission is denied so callers can
   * distinguish "mic blocked" from "driver said nothing" (empty string).
   */
  /**
   * Poll the recorder's metering level until the driver has spoken and then
   * gone quiet for SILENCE_AFTER_SPEECH_MS (#convo-latency, #reply-latency) —
   * replaces the old fixed 5s window so replies start as soon as the driver
   * actually finishes. Returns when the utterance is over OR the recording
   * was cancelled (ref swapped).
   */
  const waitForEndOfSpeech = useCallback(
    async (rec: NonNullable<Awaited<ReturnType<typeof startRecording>>>) => {
      const tracker = createEndOfSpeechTracker();
      const startedAt = Date.now();
      for (;;) {
        await new Promise((r) => setTimeout(r, EOS_POLL_MS));
        if (listenRecRef.current !== rec) return; // cancelled
        // Tap-to-finish (#map-tap-talk): driver tapped the map while the
        // mic was green, requesting an immediate end-of-speech.  Return here
        // (without touching listenRecRef) so the caller proceeds to
        // stopRecording and transcribes whatever was captured.
        if (eosForceFinishRef.current) { eosForceFinishRef.current = false; return; }
        let db = NaN;
        try {
          const st = await rec.getStatusAsync();
          if (typeof st.metering === 'number') db = st.metering;
        } catch {
          // status read failed — treat as no metering; fixed-window fallback
        }
        if (tracker.update(db, Date.now() - startedAt) !== 'continue') return;
      }
    },
    [],
  );

  const listenOnce = useCallback(async (): Promise<string | null> => {
    // Clear any stale force-finish before the indicator goes green so a tap
    // that fired during a prior cancelled session can never skip this listen.
    eosForceFinishRef.current = false;
    setVoiceTurn('listening');
    let rec: Awaited<ReturnType<typeof startRecording>> = null;
    try {
      rec = await startRecording({ metering: true });
      if (!rec) return null; // permission denied
      // Stop was tapped while the recorder was starting up — a late recorder
      // must never keep listening after a universal stop (#stop-everything).
      if (convoCancelRef.current) return '';
      listenRecRef.current = rec;
      await waitForEndOfSpeech(rec);
      if (listenRecRef.current !== rec) return ''; // cancelled by unmount
      listenRecRef.current = null;
      voiceTurnTimingStart(); // t0 = driver finished talking (#reply-latency)
      const b64 = await stopRecording(rec);
      rec = null;
      if (!b64) return '';
      voiceTurnTimingMark('clip-ready');
      setVoiceTurn('thinking');
      const t = await transcribeClip(b64);
      voiceTurnTimingMark('transcript');
      return t;
    } catch {
      return '';
    } finally {
      // make sure no error path leaves the mic open
      if (rec && listenRecRef.current === rec) listenRecRef.current = null;
      if (rec) rec.stopAndUnloadAsync().catch(() => {});
    }
  }, []);

  /**
   * Record a follow-up clip and return the raw base64 audio. Callers transcribe
   * it first, then send the text through the active /messages + speak flow.
   * Returns null when microphone permission is denied (vs '' for no audio captured).
   */
  const listenOnceRaw = useCallback(async (): Promise<string | null> => {
    // Clear any stale force-finish before the indicator goes green so a tap
    // that fired during a prior cancelled session can never skip this listen.
    eosForceFinishRef.current = false;
    setVoiceTurn('listening');
    // Two attempts: the wake loop can still hold the audio session for a beat
    // after a manual tap, making the first recorder fail instantly — which
    // used to produce an immediate "heard nothing" without ever listening.
    for (let attempt = 0; attempt < 2; attempt++) {
      let rec: Awaited<ReturnType<typeof startRecording>> = null;
      try {
        rec = await startRecording({ metering: true });
        if (!rec) return null; // permission denied
        // Stop tapped during recorder startup — bail and unload (finally
        // handles the unload since listenRecRef was never set).
        if (convoCancelRef.current) return '';
        listenRecRef.current = rec;
        await waitForEndOfSpeech(rec);
        if (listenRecRef.current !== rec) return '';
        listenRecRef.current = null;
        voiceTurnTimingStart(); // t0 = driver finished talking (#reply-latency)
        const b64 = await stopRecording(rec);
        rec = null;
        if (!b64) return '';
        voiceTurnTimingMark('clip-ready');
        setVoiceTurn('thinking');
        return b64;
      } catch {
        // fall through to the retry below
      } finally {
        if (rec && listenRecRef.current === rec) listenRecRef.current = null;
        if (rec) rec.stopAndUnloadAsync().catch(() => {});
      }
      // brief pause to let the audio session settle before retrying
      await new Promise((r) => setTimeout(r, 400));
      // Bail if another recording started (turn was cancelled) while we waited —
      // retrying would open a rogue recorder over the new turn.
      if (listenRecRef.current !== null) return '';
    }
    return '';
  }, []);

  // Keyboard visibility (#keyboard-tap): tracked so a map tap with the
  // keyboard open only retracts the keyboard instead of dismissing the
  // route preview. Ref (not state) — read inside the map's onPress.
  const keyboardVisibleRef = useRef(false);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => {
      keyboardVisibleRef.current = true;
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => {
      keyboardVisibleRef.current = false;
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  // Hands-free navigation (#voice-nav): destination the AI decided on during
  // the current turn (server-extracted [NAVIGATE:] tag). Consumed by the
  // conversation loop right after the turn's audio finishes.
  const convoNavRequestRef = useRef<string | null>(null);
  // The player currently speaking a voice-turn reply — lets a bubble tap
  // (#tap-to-hush) hard-stop her mid-sentence and close the channel.
  const activeTurnPlayerRef = useRef<{ stop: () => void } | null>(null);
  // stop any in-flight follow-up recording on unmount, and kill an open
  // conversation loop so it can't keep grabbing the mic after the screen dies
  useEffect(
    () => () => {
      voiceSessionRef.current.cancel();
      const rec = listenRecRef.current;
      listenRecRef.current = null;
      if (rec) rec.stopAndUnloadAsync().catch(() => {});
    },
    [],
  );

  /**
   * Open-channel conversation mode (#convo). One "Hey Buddy" (or a tap) opens
   * the channel; after each companion reply the mic re-opens automatically so
   * the driver can just keep talking — no wake phrase between sentences.
   * The channel closes when the driver says an ending phrase ("talk to you
   * later", "bye", "that's all"…), after two silent listens in a row (~10s of
   * nothing), or after a hard cap of turns so it can never run forever.
   * Chat context flows across turns via voiceHistoryRef, so replies build on
   * the whole conversation, not just the last sentence.
   */
  const convoLoop = useCallback(async (initialPending?: string | null) => {
    const MAX_TURNS = 30;
    // Hard wall-clock close (#mic-open-too-long): the idleStreak rule alone
    // ("two silent listens") was supposed to mean ~10s, but road noise fools
    // the recorder's sound meter — a "silent" listen in a noisy cab can run
    // the full 12s utterance cap before transcription returns nothing, so
    // the channel hung open far longer than intended. Now 5s of wall-clock
    // time with no ACCEPTED speech closes the channel regardless of how the
    // individual listens played out. The clock starts when listening resumes
    // after real activity, so her own reply time never counts against it.
    // 5s — driver-tuned down from 10s ("don't wait 10 seconds").
    const CONVO_IDLE_CLOSE_MS = 5_000;
    let idleStreak = 0;
    let silenceStartedAt = 0;
    // A barge-in transcript from the previous turn (#barge-in): the driver
    // already said their next sentence while she was talking, so process it
    // directly instead of re-opening the mic.
    let pending: string | null = initialPending ?? null;
    for (let turn = 0; turn < MAX_TURNS && idleStreak < 2; turn++) {
      if (convoCancelRef.current) return;
      let transcript: string;
      if (pending) {
        transcript = pending;
        pending = null;
      } else {
        // Fresh silence window when listening resumes after real activity.
        if (idleStreak === 0) silenceStartedAt = Date.now();
        const b64 = await listenOnceRaw();
        if (b64 === null) return; // mic permission revoked mid-conversation
        if (convoCancelRef.current) return;
        if (!b64) {
          idleStreak++;
          if (Date.now() - silenceStartedAt >= CONVO_IDLE_CLOSE_MS) return;
          continue;
        }
        const t = await transcribeClip(b64);
        voiceTurnTimingMark('transcript');
        // Transcription is a network await — the screen may have unmounted while
        // it was in flight. Never act on a transcript after cancellation.
        if (convoCancelRef.current) return;
        if (!t) {
          idleStreak++;
          if (Date.now() - silenceStartedAt >= CONVO_IDLE_CLOSE_MS) return;
          continue;
        }
        transcript = t;
      }
      idleStreak = 0;
      if (isConvoEndPhrase(transcript)) {
        const goodbyeBarge = await speakAndWait(
          'Later! Just say my name when you need me.',
          { forceAudio: true, bargeIn: true },
        );
        if (!goodbyeBarge) return;
        pending = goodbyeBarge;
        continue;
      }
      const navQuery = parseNavIntent(transcript);
      if (navQuery) {
        // Navigation request — hand off to the map and close the channel so
        // the route-found quip isn't recorded as the driver's next sentence.
        await navigateVoiceDestRef.current?.(navQuery);
        return;
      }
      pending = (await runVoiceCommand(transcript, { forceAudio: true })) ?? null;
      // The AI itself may have set a destination this turn (#voice-nav) —
      // e.g. the driver accepted a place she recommended. Route it silently
      // (she already confirmed out loud) and close the channel. Never route
      // after a tap-to-hush or unmount.
      const aiNav = convoNavRequestRef.current;
      convoNavRequestRef.current = null;
      if (convoCancelRef.current) return;
      if (aiNav) {
        await navigateVoiceDestRef.current?.(aiNav, true);
        return;
      }
    }
    // Channel timed out quietly — no goodbye line; silence means they're done.
  }, [listenOnceRaw, runVoiceCommand, speakAndWait]);

  /**
   * Wait for any in-progress Karen speech to finish before a voice turn takes
   * the mic.  Capped at 8 s so a network stall never freezes the button.
   * Returns false if we timed out and Karen is still talking (caller can abort).
   */
  const waitForNavSpeechRef = useRef(async () => {
    const deadline = Date.now() + 8_000;
    while (navSpeakBusyRef.current && Date.now() < deadline) {
      await new Promise<void>((r) => setTimeout(r, 100));
    }
  });

  const handleVoiceTurn = useCallback(
    async (transcript: string, firedPattern?: RegExp) => {
      // Snapshot the wake pattern NOW — the companion profile can resolve while
      // we await below, and extracting with a newer pattern would leave the
      // spoken wake phrase ("hey karen...") inside the command.
      const pattern = firedPattern ?? wakePatternRef.current;
      if (voiceSessionRef.current.busy) return;
      // Wait for Karen to finish her current line so we don't overlap.
      await waitForNavSpeechRef.current();
      if (!voiceSessionRef.current.claim()) return; // another turn started while waiting
      voiceSessionRef.current.resetCancel(); // fresh session — clear a prior tap-to-hush
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
        () => {},
      );
      try {
        let command: string | null = extractCommand(transcript, pattern);
        // Same-breath commands: anything said after the wake word IS the first
        // turn — no pause, no "I'm listening" round-trip. Only a bare wake word
        // with nothing after it opens the mic and asks (#same-breath).
        if (!command) {
          // She was summoned with nothing to say — open the mic SILENTLY.
          // The success haptic above is the only cue; she must not speak
          // until it's genuinely her turn (#silent-summon).
          command = (await listenOnce()) ?? '';
        }
        if (command) {
          const pending = await runVoiceCommand(command);
          // The AI may have set a destination on the first turn (#voice-nav).
          const aiNav = convoNavRequestRef.current;
          convoNavRequestRef.current = null;
          if (convoCancelRef.current) return; // tapped quiet mid-turn
          if (aiNav) {
            await navigateVoiceDestRef.current?.(aiNav, true);
            return;
          }
          // Keep the channel open — the driver shouldn't have to say the wake
          // phrase between every sentence (#convo). A barge-in transcript from
          // the first reply flows straight in as the next turn.
          await convoLoop(pending ?? null);
        } else if (transcript) {
          const pending = await speakAndWait(
            "I didn't catch anything — tap me and try again.",
            { bargeIn: true },
          );
          if (pending) await convoLoop(pending);
        }
      } finally {
        // Session closed — fold everything said into long-term memory (#memory)
        flushCompanionMemory();
        voiceSessionRef.current.release();
        setVoiceTurn('idle');
        drainPendingVoiceFeedback();
        // Drain any route quip that was deferred while the voice turn was active (#386)
        const pendingQuip = pendingRouteQuipRef.current;
        if (pendingQuip) {
          pendingRouteQuipRef.current = '';
          speak(pendingQuip);
        }
      }
    },
    [listenOnce, runVoiceCommand, speakAndWait, convoLoop, drainPendingVoiceFeedback],
  );

  // Dismiss any existing wake warning and show a new one for 6 s. The wake
  // listener remains active when warnings are muted — only the nudges stop.
  const showWakeWarning = useCallback((kind: 'deaf' | 'silent') => {
    if (!micWarningsRef.current) return;
    wakeWarningToastRef.current!.show(kind);
  }, []);
  const clearWakeWarning = useCallback(() => {
    wakeWarningToastRef.current!.clear();
  }, []);

  const updateMicWarnings = useCallback((enabled: boolean) => {
    micWarningsRef.current = enabled;
    setMicWarnings(enabled);
    if (!enabled) {
      wakeWarningToastRef.current!.clear();
      setWakeWarning(null);
    }
  }, [setMicWarnings]);

  // Show a companion reaction line as a brief visible toast (5 s auto-dismiss).
  // Called immediately on every poke tap so web drivers always see text even
  // when audio fails silently, and so native drivers see the line arrive at once.
  const showPokeReaction = useCallback((text: string) => {
    if (pokeToastTimerRef.current) clearTimeout(pokeToastTimerRef.current);
    setPokeToast(text);
    pokeToastTimerRef.current = setTimeout(() => setPokeToast(null), 5000);
  }, []);

  const showMutedRerouteFailure = useCallback(() => {
    if (rerouteFailureToastTimerRef.current) clearTimeout(rerouteFailureToastTimerRef.current);
    setRerouteFailureToast(true);
    rerouteFailureToastTimerRef.current = setTimeout(() => {
      setRerouteFailureToast(false);
      rerouteFailureToastTimerRef.current = null;
    }, 4000);
  }, []);

  // Pulsing opacity for the WAKE ON chip — 0.55↔1 when the loop is actively listening.
  const wakeChipPulse = useSharedValue(1);
  // Release the mic whenever the app leaves the foreground (#mic-hog): the
  // always-on wake recognizer was holding the microphone while the driver
  // used talk-to-text in Messages etc., which silently broke other apps'
  // voice input. Android keeps AppState 'active' while the screen is merely
  // locked (see bg-nav), so locked-phone wake still works there; a real app
  // switch (or PiP mini-window) flips to background/inactive and frees the
  // mic. Returning to the app re-arms the recognizer automatically.
  const [appInForeground, setAppInForeground] = useState(
    AppState.currentState === 'active',
  );
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) =>
      setAppInForeground(s === 'active'),
    );
    return () => sub.remove();
  }, []);
  const wakeIsListening =
    wakeOn && voiceTurn === 'idle' && appInForeground && !inPipMode;
  useEffect(() => {
    if (wakeIsListening) {
      wakeChipPulse.value = withRepeat(
        withSequence(
          withTiming(0.45, { duration: 750 }),
          withTiming(1,    { duration: 750 }),
        ),
        -1,
        false,
      );
    } else {
      cancelAnimation(wakeChipPulse);
      wakeChipPulse.value = withTiming(1, { duration: 200 });
    }
  }, [wakeIsListening, wakeChipPulse]);
  const wakeChipPulseStyle = useAnimatedStyle(() => ({
    opacity: wakeChipPulse.value,
  }));

  // wake loop pauses (enabled=false) during a voice turn so she doesn't
  // hear herself; flipping back to idle restarts it
  // On web the native recognizer is unavailable, so the hook falls back to
  // the clip-loop path (expo-av web recording + server transcription).
  useWakeWord(
    wakeIsListening,
    handleVoiceTurn,
    {
      onDeafened: useCallback(() => {
        if (!micWarningsRef.current) return;
        // "Deaf" can mean two very different things: mic permission is off, or
        // the mic works but transcription keeps coming back empty. Check the
        // real permission state — and actually ASK for it (system dialog) when
        // it's missing — instead of just telling the driver to go fix it.
        const warningRequest = wakeWarningToastRef.current!.beginAsyncWarning();
        (async () => {
          const granted = await getMicPermissionGranted();
          if (!granted) {
            const nowGranted = await requestMicPermission();
            if (nowGranted) return; // dialog shown & accepted — no warning needed
          }
          if (micWarningsRef.current) {
            wakeWarningToastRef.current!.showIfCurrent(warningRequest, 'deaf');
          }
        })().catch(() => {
          if (micWarningsRef.current) {
            wakeWarningToastRef.current!.showIfCurrent(warningRequest, 'deaf');
          }
        });
      }, []),
      // Keep the wake loop running while suppressing just its quiet-car nudges.
      onSilent: useCallback(() => {
        if (!micWarningsRef.current) return;
        showWakeWarning('silent');
      }, [showWakeWarning]),
      onHeard: clearWakeWarning,
      // Wake loop couldn't start at all — mic permission is denied. Actually
      // fire the system permission dialog; if the driver grants it, bounce the
      // wake loop so it starts for real. Only warn when they truly refuse.
      onNoMic: useCallback(() => {
        const warningRequest = wakeWarningToastRef.current!.beginAsyncWarning();
        (async () => {
          const granted = await requestMicPermission();
          if (granted) {
            // Restart the loop: flip the enabled flag off → on.
            setWakeOn(false);
            setTimeout(() => setWakeOn(true), 250);
            return;
          }
          if (micWarningsRef.current) {
            wakeWarningToastRef.current!.showIfCurrent(warningRequest, 'deaf');
          }
        })().catch(() => {
          if (micWarningsRef.current) {
            wakeWarningToastRef.current!.showIfCurrent(warningRequest, 'deaf');
          }
        });
      }, [setWakeOn]),
      pattern: wakePattern,
    },
  );

  /** Manual entry point (mic button) — records audio, transcribes it locally
   *  first so navigation intent can be intercepted before hitting the AI, then
   *  falls through to runVoiceCommand for all other requests. */
  /**
   * Bubble tap during an active conversation (#tap-to-hush): end the channel
   * and shut her up immediately — stop playback, kill any open mic, and let
   * the loop's cancel checks unwind the session.
   */
  const endConvoNow = useCallback(() => {
    voiceDebugLog('tap-to-hush: conversation ended by bubble tap');
    voiceSessionRef.current.cancel();
    activeTurnPlayerRef.current?.stop();
    activeTurnPlayerRef.current = null;
    try { Speech.stop(); } catch { /* device TTS not active */ }
    const rec = listenRecRef.current;
    listenRecRef.current = null;
    if (rec) rec.stopAndUnloadAsync().catch(() => {});
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  }, []);

  /**
   * Universal stop button (#stop-everything): silence EVERY speech channel —
   * conversation replies, nav lines, quips, queued audio, device TTS — no
   * matter which path is talking. Returns true when something was actually
   * speaking/active, so callers can distinguish "hush" from a plain tap.
   * The chat-bubble hush (endConvoNow) only covered the conversation channel;
   * drivers reasonably expect tapping her PICTURE to shut her up too.
   */
  const stopAllSpeechNow = useCallback((): boolean => {
    const wasActive =
      voiceTurnBusyRef.current ||
      navSpeakBusyRef.current ||
      activeTurnPlayerRef.current !== null ||
      activeNavPlayerRef.current !== null;
    voiceDebugLog('stop-all: driver tapped her picture');
    // Conversation channel (same as endConvoNow)
    voiceSessionRef.current.cancel();
    activeTurnPlayerRef.current?.stop();
    activeTurnPlayerRef.current = null;
    const rec = listenRecRef.current;
    listenRecRef.current = null;
    if (rec) rec.stopAndUnloadAsync().catch(() => {});
    // Nav channel (same recipe as stopDrive's speech flush, #endtrip)
    navSpeakGenRef.current += 1; // invalidate deferred device-TTS fallbacks
    activeNavPlayerRef.current?.stop();
    bumpPlaybackEpoch(); // cancel audio still WAITING in the serial queue
    navPendingRef.current = '';
    navVerdictPendingRef.current = '';
    interruptedLineRef.current = '';
    pendingRouteQuipRef.current = '';
    pendingVoiceFeedbackRef.current = '';
    try { Speech.stop(); } catch { /* device TTS not active */ }
    // Release every live barge recognizer NOW — waiting for the owning turn's
    // finally (stream watchdog: 30-45s) would leave the mic session active
    // long after a "universal stop" (#stop-everything review).
    for (const h of activeBargeHandlesRef.current) {
      try { h.stop(); } catch { /* already stopped */ }
    }
    activeBargeHandlesRef.current.clear();
    if (wasActive) {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    return wasActive;
  }, []);

  /** Talk button / companion bubble (#tap-to-hush): the BIG circle is a
   *  toggle. If she's talking or a conversation is live — ANY channel:
   *  conversation reply, nav line, quip — one tap silences everything.
   *  If she's quiet, the tap starts a turn (talk without the wake word). */
  const onTalkPress = useCallback(() => {
    if (voiceTurnBusyRef.current) {
      endConvoNow();
      // Also flush nav-channel speech so the button always means SILENCE.
      stopAllSpeechNow();
      return;
    }
    if (stopAllSpeechNow()) return; // she was talking outside a turn — hush
    startManualTurnRef.current?.();
  }, [endConvoNow, stopAllSpeechNow]);
  const startManualTurnRef = useRef<(() => Promise<void>) | null>(null);

  /** Map-tap talk toggle during navigation (#map-tap-talk v2): unlike her
   *  bubble, a SINGLE tap while she's talking is a hand-over — she stops and
   *  the mic opens (indicator turns green: your turn). A DOUBLE tap ends the
   *  conversation entirely, mic closed, everything silent. When she's quiet
   *  a single tap simply opens the mic. */
  const MAP_TAP_DOUBLE_MS = 300;
  /** Gesture guardrail (#map-play-guard): panning, pinching or zooming the
   *  map must never open the mic or summon her. Every map gesture stamps
   *  this ref; taps within the cooldown are ignored, so only a deliberate
   *  tap on a STILL map talks. */
  const MAP_TAP_GESTURE_COOLDOWN_MS = 1_200;
  const lastMapGestureAtRef = useRef(0);
  /** Last time handleMapDoubleTap actually executed — dedupes the multiple
   *  delivery paths for one physical double tap (#double-tap-android). */
  const lastDoubleTapHandledAtRef = useRef(0);
  /** Camera snapshot taken on the first tap of a potential double tap, used
   *  on Android to undo the native double-tap zoom we cannot disable.
   *  Structurally typed so map.tsx needs no direct react-native-maps import
   *  (which would break the web bundle). */
  const preDoubleTapCameraRef = useRef<{
    cam: {
      center: { latitude: number; longitude: number };
      heading?: number;
      pitch?: number;
      zoom?: number;
      altitude?: number;
    };
    at: number;
  } | null>(null);
  const mapTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onMapTalkTap = useCallback(() => {
    // Fingers were just playing with the map — not a talk request.
    if (Date.now() - lastMapGestureAtRef.current < MAP_TAP_GESTURE_COOLDOWN_MS) return;
    if (mapTapTimerRef.current) {
      // Second tap inside the window.
      clearTimeout(mapTapTimerRef.current);
      mapTapTimerRef.current = null;
      if (voiceTurnBusyRef.current || navSpeakBusyRef.current ||
          activeTurnPlayerRef.current || activeNavPlayerRef.current) {
        // She's talking / a conversation is live — double tap ends it all.
        voiceDebugLog('map double-tap: conversation ended');
        endConvoNow();
        stopAllSpeechNow();
      } else {
        // All quiet — double tap invites HER to talk: she opens with a
        // question and the channel is live (#proactive-convo path).
        voiceDebugLog('map double-tap: summoning her to talk');
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        proactiveCheckInRef.current?.();
      }
      return;
    }
    // First tap: snapshot the camera so a confirmed double tap can undo the
    // native Android zoom-in that we cannot prevent (#double-tap-android).
    mapRef.current?.getCamera()
      .then((cam) => { preDoubleTapCameraRef.current = { cam, at: Date.now() }; })
      .catch(() => {});
    mapTapTimerRef.current = setTimeout(() => {
      mapTapTimerRef.current = null;
      const action = decideSingleTapAction(voiceTurnBusyRef.current, voiceTurnRef.current);
      if (action === 'tap-to-finish') {
        // Driver's turn (green indicator): a single tap immediately ends their
        // utterance — no need to wait for the 450 ms silence gate.  Only
        // signal when the recorder is actually live; if it hasn't started yet
        // (mic opened but startRecording still in flight) the tap is too early
        // and is silently ignored — the driver can tap again once it's live.
        if (listenRecRef.current !== null) {
          voiceDebugLog('map tap: tap-to-finish — driver ending their turn early');
          eosForceFinishRef.current = true;
          setVoiceTurn('thinking');
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        }
      } else if (action === 'hand-over') {
        // She's talking or thinking (red / amber indicator): give the mic to
        // the driver.  Set the indicator GREEN immediately so they know it's
        // their turn before the convo loop even reaches listenOnce.
        voiceDebugLog('map tap: hand-over — hushing her, your turn');
        setVoiceTurn('listening'); // green NOW
        if (convoInterruptRef.current) {
          // She is currently speaking — interrupt immediately (same path as a
          // voice barge: releases fallback gates, convo loop re-opens the mic).
          convoInterruptRef.current();
        } else {
          // She is thinking (transcription / AI request in flight) — no audio
          // to interrupt.  Pend the hand-over so speakAndWait discards the
          // reply when it arrives instead of playing it over a green indicator.
          pendingHandOverRef.current = true;
        }
        activeNavPlayerRef.current?.stop();
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      } else {
        // action === 'open-mic': no conversation live — hush any nav line /
        // quip, then open the mic so one tap always ends with the driver's turn.
        stopAllSpeechNow();
        startManualTurnRef.current?.();
      }
    }, MAP_TAP_DOUBLE_MS);
  }, [endConvoNow, stopAllSpeechNow]);
  /** Live barge-equivalent interrupt for the currently playing convo reply —
   *  set by both speech paths while speaking, cleared in their finally. */
  const convoInterruptRef = useRef<(() => void) | null>(null);
  /** Cancel a pending single-tap action (#map-tap-talk lifecycle): called by
   *  stopDrive and sign-out so a tap made just before either transition can
   *  never open a mic 300ms later in a dead state. */
  const cancelPendingMapTap = useCallback(() => {
    if (mapTapTimerRef.current) clearTimeout(mapTapTimerRef.current);
    mapTapTimerRef.current = null;
  }, []);
  // Never let a pending single-tap action outlive the screen.
  useEffect(() => () => {
    if (mapTapTimerRef.current) clearTimeout(mapTapTimerRef.current);
    mapTapTimerRef.current = null;
  }, []);

  /** Executes the confirmed double-tap action after all guards pass.
   *
   *  Called from the RNGH overlay gesture on Android, which intercepts the
   *  second tap before the native map zoom can swallow it.  On iOS,
   *  `zoomTapEnabled={false}` disables MapKit's own double-tap zoom so both
   *  taps reach `onPress`; the existing timer-based detection in onMapTalkTap
   *  handles them without needing this path (RNGH may also fire on iOS — the
   *  guards are idempotent so a double fire is safe).  On web, Leaflet fires
   *  two `click` events per physical double-click so the timer logic in
   *  onMapTalkTap handles it directly; no `dblclick` listener is needed or
   *  registered (adding one would produce a stale third call). */
  const handleMapDoubleTap = useCallback(() => {
    // Dedupe (#double-tap-android): this handler can be reached from up to
    // three sources for one physical double tap — the RNGH gesture, the
    // map's native onDoublePress event, and (on iOS/web) the onPress timer
    // path. endConvoNow/stopAllSpeechNow are idempotent but a double
    // summon would open two check-ins, so swallow repeats within 600 ms.
    const now = Date.now();
    if (now - lastDoubleTapHandledAtRef.current < 600) return;
    // Keyboard open: first tap already dismissed it — nothing more needed.
    if (keyboardVisibleRef.current) return;
    // Pre-drive route preview: first tap already closed it.
    if (driveModeRef.current === 'none' && destinationRef.current) return;
    // Search dropdown open: first tap already cleared it.
    if (resultsOpenRef.current) return;
    // OR all four busy signals — any active audio qualifies as "voice active".
    const anyVoiceActive =
      voiceTurnBusyRef.current ||
      navSpeakBusyRef.current ||
      !!activeTurnPlayerRef.current ||
      !!activeNavPlayerRef.current;
    // Delegate the routing decision to the pure, testable helper.
    // Critically: we do NOT stamp lastMapGestureAtRef here — our own
    // double-tap is not "map play" and must not block a subsequent single tap.
    const action = decideDoubleTapAction(
      anyVoiceActive,
      Date.now() - lastMapGestureAtRef.current,
      MAP_TAP_GESTURE_COOLDOWN_MS,
    );
    if (action === 'blocked') return;
    lastDoubleTapHandledAtRef.current = now;
    // Cancel the pending single-tap timer that onPress set on the first tap.
    cancelPendingMapTap();
    // Android Google Maps zooms in on double tap and there is no prop to
    // disable it (zoomTapEnabled is iOS-only). Undo it by restoring the
    // camera snapshotted on the first tap (#double-tap-android).
    if (Platform.OS === 'android') {
      const snap = preDoubleTapCameraRef.current;
      if (snap && now - snap.at < 2_000) {
        mapRef.current?.animateCamera(snap.cam, { duration: 150 });
      }
    }
    if (action === 'end-conversation') {
      voiceDebugLog('map double-tap: conversation ended');
      endConvoNow();
      stopAllSpeechNow();
    } else {
      voiceDebugLog('map double-tap: summoning her to talk');
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      proactiveCheckInRef.current?.();
    }
  }, [cancelPendingMapTap, endConvoNow, stopAllSpeechNow]);

  /** RNGH double-tap gesture detector (#double-tap-fix).
   *
   *  On Android (react-native-maps / Google Maps) a quick double tap is the
   *  map's built-in zoom-in gesture.  The second tap is consumed by the native
   *  recognizer before it reaches MapView's `onPress`, so the timer-based
   *  detection in onMapTalkTap never sees a second call.  The zoom animation
   *  also stamps the gesture cooldown via onRegionChangeComplete(isGesture),
   *  silently blocking even the first tap's queued action.
   *
   *  This RNGH Tap gesture runs at the React-Native-Gesture-Handler level —
   *  above the native map gesture recognizer.  When it wins the gesture for a
   *  double tap, the native zoom never fires, no cooldown is stamped, and
   *  handleMapDoubleTap executes reliably.  Single taps and pan/pinch/zoom
   *  gestures are unaffected: Tap(numberOfTaps=2) only activates when exactly
   *  two stationary taps land within maxDelay of each other. */
  const mapDoubleTapGesture = useMemo(() =>
    Gesture.Tap()
      .numberOfTaps(2)
      .maxDelay(MAP_TAP_DOUBLE_MS)
      .runOnJS(true)
      .onEnd((_event, success) => {
        if (success) handleMapDoubleTap();
      }),
    [handleMapDoubleTap],
  );

  const startManualTurn = useCallback(async () => {
    if (voiceSessionRef.current.busy) return;
    // Wait for Karen to finish her current line so we don't overlap.
    await waitForNavSpeechRef.current();
    if (!voiceSessionRef.current.claim()) return; // another turn started while waiting
    voiceSessionRef.current.resetCancel(); // fresh session — clear a prior tap-to-hush
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    setVoiceTurn('listening');
    try {
      const b64 = await listenOnceRaw();
      if (b64 === null) {
        const pending = await speakAndWait(
          "I can't hear you — check your microphone permissions in Settings.",
          { forceAudio: true, bargeIn: true },
        );
        if (pending) await convoLoop(pending);
        return;
      }
      if (!b64) {
        const pending = await speakAndWait(
          "I didn't catch that — try again.",
          { forceAudio: true, bargeIn: true },
        );
        if (pending) await convoLoop(pending);
        return;
      }
      // Transcribe first so nav intent is caught before the AI generates a reply.
      // This prevents Karen from saying "tell me where you are" when the driver
      // says "take me to Starbucks" — the map already knows their location.
      const transcript = await transcribeClip(b64);
      if (!transcript) {
        const pending = await speakAndWait(
          "I didn't catch that — try again.",
          { forceAudio: true, bargeIn: true },
        );
        if (pending) await convoLoop(pending);
        return;
      }
      const navQuery = parseNavIntent(transcript);
      if (navQuery) {
        // Navigation request — hand off to the map; Karen speaks the route-found quip.
        await navigateVoiceDestRef.current?.(navQuery);
        return;
      }
      // Everything else — full Karen AI chat with TTS, then keep the channel
      // open so the driver can keep talking without re-tapping (#convo). A
      // barge-in transcript flows straight into the loop as the next turn.
      const pending = await runVoiceCommand(transcript, { forceAudio: true });
      // The AI may have set a destination on this first turn (#voice-nav).
      const aiNav = convoNavRequestRef.current;
      convoNavRequestRef.current = null;
      if (convoCancelRef.current) return; // tapped quiet mid-turn
      if (aiNav) {
        await navigateVoiceDestRef.current?.(aiNav, true);
        return;
      }
      await convoLoop(pending ?? null);
    } catch {
      const pending = await speakAndWait(
        characterFallback('idle', rageLevel) || 'Sorry — I missed that.',
        { forceAudio: true, bargeIn: true },
      );
      if (pending) await convoLoop(pending);
    } finally {
      // Session closed — fold everything said into long-term memory (#memory)
      flushCompanionMemory();
      voiceSessionRef.current.release();
      setVoiceTurn('idle');
      drainPendingVoiceFeedback();
      // Drain any route quip that was deferred while the voice turn was active (#386)
      const pendingQuip = pendingRouteQuipRef.current;
      if (pendingQuip) {
        pendingRouteQuipRef.current = '';
        speak(pendingQuip);
      }
    }
  }, [listenOnceRaw, runVoiceCommand, speakAndWait, rageLevel, convoLoop, drainPendingVoiceFeedback]);
  // Ref indirection so onTalkPress (defined above) can start a turn without
  // a circular useCallback dependency (#tap-to-hush).
  startManualTurnRef.current = startManualTurn;

  /**
   * Instant reaction buttons (#instant-rage): Road Rage / Bad Day / Poke must
   * respond IMMEDIATELY — a canned in-character line plays with zero AI
   * round-trip, then the mic opens so the driver can vent about it and the
   * AI conversation picks up from her opener (seeded into history).
   */
  const openTopicConvoRef = useRef<((line: string) => Promise<void>) | null>(null);
  const openTopicConvo = useCallback(
    async (line: string) => {
      if (voiceSessionRef.current.busy || navSpeakBusyRef.current) return;
      const memoryGeneration = unsavedMemoryTurnsRef.current.captureGeneration();
      if (!voiceSessionRef.current.claim()) return; // race safety — another turn started while we checked
      const memoryEpochSnapshot = await captureCompanionMemoryEpoch();
      voiceSessionRef.current.resetCancel(); // fresh session — clear a prior tap-to-hush
      try {
        setVoiceTurn('speaking');
        // Capture the barge text: if the driver talks over the opener, their
        // utterance is returned and seeded into convoLoop as the first pending
        // turn so it is not silently dropped (#speakAndWait-barge).
        const openerBarge = await speakAndWait(line, { forceAudio: true, bargeIn: true });
        // Seed the conversation so follow-up turns know what she just said.
        voiceHistoryRef.current = [
          ...voiceHistoryRef.current,
          { role: 'assistant' as const, content: line },
        ].slice(-10);
        if (memoryEpochSnapshot) {
          unsavedMemoryTurnsRef.current.append(
            memoryGeneration,
            {
              turn: { role: 'assistant', content: line },
              epochSnapshot: memoryEpochSnapshot,
            },
          );
        }
        if (convoCancelRef.current) return;
        // Mic opens now — driver can immediately talk back about it (#convo).
        // Pass any barge utterance as the first pending turn so the driver's
        // words are processed without re-opening the mic (#speakAndWait-barge).
        await convoLoop(openerBarge ?? null);
      } catch {
        /* speech failed — session just closes */
      } finally {
        flushCompanionMemory();
        voiceSessionRef.current.release();
        setVoiceTurn('idle');
        drainPendingVoiceFeedback();
      }
    },
    [speakAndWait, convoLoop, flushCompanionMemory, drainPendingVoiceFeedback],
  );
  // Ref indirection: handleBadDay is defined earlier in the component than
  // openTopicConvo (#instant-rage).
  openTopicConvoRef.current = openTopicConvo;

  /** Add rage points for bad driving events; clamps to 100; records event in the overlay log. */
  const addRageEvent = useCallback((icon: string, label: string, pts: number) => {
    setRageScore((s) => clampRageScore(s + pts));
    setRageEvents((prev) => pushRageEvent(prev, icon, label, pts));
  }, []);

  /**
   * Speak a fresh AI-generated line for an arbitrary app event (not just the
   * NavigationEvent union). Used for flavor moments — renames, saves, hazard
   * confirmations, mode toggles — so every character reacts in their own
   * voice instead of a canned line. Falls back to `fallbackText` when the
   * API is unreachable or the reply is censored.
   */
  const speakAiLine = useCallback(
    (event: string, context: string | undefined, fallbackText: string, opts?: { badDay?: boolean }) => {
      // Honor an explicit per-call badDay override; only fall back to the
      // closure's badDayMode when the caller did not specify one.
      const effectiveBadDay = opts?.badDay ?? badDayMode;
      // Capture the trip/session + character identity at request time so a
      // response that arrives after navigation ended, the trip changed, or the
      // character switched can be dropped rather than spoken out of context.
      const startDriveMode = driveModeRef.current;
      const startDestination = destinationRef.current;
      const startCharacter = companionCharacterRef.current;
      const isStale = () =>
        driveModeRef.current !== startDriveMode ||
        destinationRef.current !== startDestination ||
        companionCharacterRef.current !== startCharacter;

      const quipBody = buildQuipBody({
        event,
        rageLevel,
        context: enrichContextWithName(driverName, context),
        badDayMode: effectiveBadDay,
        grudgeLevel: grudgeLevel || undefined,
        moodTone: getMoodOfDay().tone,
        characterHint: companionCharacterRef.current,
      });
      quipMutation
        .mutateAsync({ data: quipBody })
        .then((res) => {
          // Drop the response entirely (speak nothing — not even the fallback)
          // if the session moved on while the request was in flight.
          if (isStale()) return;
          const template =
            res.text && (!looksCensored(res.text, rageLevel) || effectiveBadDay)
              ? res.text
              : fallbackText;
          const text = interpolateName(template, driverNameRef.current);
          speak(text);
        })
        .catch(() => {
          if (isStale()) return;
          const fallback = interpolateName(fallbackText, driverNameRef.current);
          if (fallback) speak(fallback);
        });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rageLevel, driverName, badDayMode, grudgeLevel, speak],
  );

  // ── ETA share (#42) ──────────────────────────────────────────────────────
  // Stable handler (#cost-performance): NavigationHUD is memoized; an inline
  // arrow prop would defeat the memo on every GPS-tick re-render.
  const handleToggleVoice = useCallback(() => {
    setVoiceOn(!voiceOnRef.current);
  }, [setVoiceOn]);

  const handleShareETA = useCallback(async () => {
    // Guard: only fire the quip when the share will actually go through (#98).
    // Quip must stay silent when there is no active trip (no destination or
    // remainingSeconds already expired) — same condition that executeEtaShare uses.
    if (!destinationRef.current || remainingSecondsRef.current <= 0) return;
    // Fire a voiced quip as the share sheet opens (#69)
    // Personalise with the driver's name when available (#104)
    speakAiLine(
      'eta_share',
      'The driver is sharing their ETA with someone right now.',
      characterFallback('eta_share', rageLevel),
    );
    // Read destination and remainingSeconds from refs so a mid-trip reroute or
    // destination change is always reflected — avoids a stale closure (#99).
    await executeEtaShare(destinationRef.current, remainingSecondsRef.current, Share);
  }, [speakAiLine, characterFallback, rageLevel]);

  // ── Rename callbacks shared across platforms ──────────────────────────────
  // Trim → blank-guard → persist → refresh saved state → speak quip.
  // Called from both the iOS Alert.prompt handler and the web chip menu.
  const applyFavoriteRename = useCallback(async (shortName: string, newName: string) => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    await renameFavorite(shortName, trimmed);
    const updated = await loadSavedPlaces();
    setSaved(updated);
    const quip =
      companionCharacterRef.current === 'karen'
        ? RENAME_QUIPS[Math.floor(Math.random() * RENAME_QUIPS.length)]!
        : 'Renamed.';
    speakAiLine(
      'favorite_renamed',
      'The driver just gave one of their saved favorite places a new custom name.',
      quip,
    );
  }, [speakAiLine]);

  const applyRememberedRename = useCallback(async (savedAt: string, newName: string) => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    await renameRemembered(savedAt, trimmed);
    const updated = await loadSavedPlaces();
    setSaved(updated);
    const quip =
      companionCharacterRef.current === 'karen'
        ? RENAME_QUIPS[Math.floor(Math.random() * RENAME_QUIPS.length)]!
        : 'Renamed.';
    speakAiLine(
      'remembered_renamed',
      'The driver just gave one of their remembered spots a new custom name.',
      quip,
    );
  }, [speakAiLine]);

  // ── Web long-press menus for saved-place chips ────────────────────────────
  // React Native alerts are no-ops on web, so chips use the in-app action sheet
  // below. The shared rename modals handle the text input on Android and web.
  const webFavoriteMenu = useCallback((place: GeoPlace, currentName: string) => {
    setWebChipMenu({
      kind: 'favorite',
      place: { ...place, savedName: currentName },
      currentName,
    });
  }, []);

  const webRememberedMenu = useCallback((place: GeoPlace, savedAt: string) => {
    setWebChipMenu({
      kind: 'remembered',
      place: { ...place, savedAt },
      currentName: place.shortName,
    });
  }, []);

  const fireEvent = useCallback(
    (
      event: NavigationEvent,
      context?: string,
      opts?: { guaranteed?: boolean; openingLine?: string },
    ) => {
      // Rage-O-Meter: bump score on bad events
      if (event === 'wrong_turn') addRageEvent(WRONG_TURN_EVENT.icon, WRONG_TURN_EVENT.label, WRONG_TURN_EVENT.pts);
      else if (event === 'no_route_found') addRageEvent('❓', 'No route found', 5);
      else if (event === 'destination_fastfood') addRageEvent('🍔', 'Going to fast food', 5);

      const fallback = characterFallback(event, rageLevel);
      // The old immediate path pre-spoke a canned line and THEN also spoke the
      // API quip when it arrived — the driver heard two openings back to back
      // ("he repeated himself"). Streamed playback starts fast now, so speak
      // exactly one line per event: the API quip, canned fallback only on error.
      const enriched = enrichContextWithName(driverName, context);
      const moodTone = getMoodOfDay().tone;
      const quipBody = buildQuipBody({
        event,
        rageLevel,
        context: enriched,
        badDayMode,
        grudgeLevel: grudgeLevel || undefined,
        moodTone,
        characterHint: companionCharacterRef.current,
      });
      // Generation stamp (#endtrip): if End Trip runs while this event's quip
      // request is in flight, the reply must be dropped, not spoken. Arrival
      // events fire AFTER stopDrive bumps the gen, so they capture the fresh
      // gen and still speak — trip events captured the old one and go silent.
      const genAtFire = navSpeakGenRef.current;
      const speakGuarded = (text: string) => {
        if (genAtFire !== navSpeakGenRef.current) return;
        speak(text);
      };
      const speakResult = (res: { text?: string | null }) => {
        // This callback can run after the driver edits their name. Keep both
        // the AI reply and the canned fallback as raw templates until playback.
        const template = res.text && (!looksCensored(res.text, rageLevel) || badDayMode)
          ? res.text
          : fallback;
        const text = interpolateName(template, driverNameRef.current);
        speakGuarded(text);
      };
      const speakFallback = () => speakGuarded(interpolateName(fallback, driverNameRef.current));
      // Deterministic opening line (#voice-nav): trip-start greetings must be
      // spoken VERBATIM and never depend on the AI quip endpoint — even when a
      // context note exists (e.g. a bad-day mood note, #77). The greeting is
      // required nav speech; the note becomes follow-on AI commentary that is
      // explicitly told NOT to re-greet, so the driver never hears two
      // openings back to back and never loses the greeting to a server hiccup.
      if (opts?.openingLine) {
        speak(opts.openingLine, 'nav');
        if (!context) return;
        const commentaryBody = buildQuipBody({
          event,
          rageLevel,
          context: `${enriched} The trip-start greeting was already spoken — do NOT greet again or restate the destination; just react to this note briefly.`,
          badDayMode,
          grudgeLevel: grudgeLevel || undefined,
          moodTone,
          characterHint: companionCharacterRef.current,
        });
        quipMutation.mutate(
          { data: commentaryBody },
          { onSuccess: speakResult }, // commentary is optional — no retry, no fallback
        );
        return;
      }
      if (opts?.guaranteed) { fireGuaranteed(); return; }
      quipMutation.mutate(
        { data: quipBody },
        {
          onSuccess: speakResult,
          // Retry once after 1.5s before falling back to canned line (#7)
          onError: () => {
            setTimeout(() => {
              quipMutation.mutate(
                { data: quipBody },
                {
                  onSuccess: speakResult,
                  onError: speakFallback,
                },
              );
            }, 1500);
          },
        },
      );
      // #929 guaranteed path: mutateAsync is a per-call promise — a later mutate
      // can't swallow it (mutate-scoped callbacks only fire for the latest call).
      function fireGuaranteed() {
        quipMutation.mutateAsync({ data: quipBody }).then(speakResult).catch(() => {
          setTimeout(() => {
            if (genAtFire !== navSpeakGenRef.current) return; // trip ended — drop the retry
            quipMutation.mutateAsync({ data: quipBody }).then(speakResult).catch(speakFallback);
          }, 1500);
        });
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rageLevel, speak, addRageEvent, driverName, badDayMode, grudgeLevel],
  );

  /**
   * Activate "I'm Having a Bad Day" mode.
   * Plays Rager's grovelling apology intro, then flips all quips to kiss-ass mode.
   */
  const handleBadDay = useCallback(() => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    if (badDayMode) {
      deactivateBadDayMode();
      speakAiLine(
        'bad_day_off',
        'The driver just turned OFF bad-day mode — you can drop the extra gentleness and be fully yourself again.',
        companionCharacterRef.current === 'karen'
          ? BAD_DAY_OFF_LINES[Math.floor(Math.random() * BAD_DAY_OFF_LINES.length)]!
          : 'Okay — back to normal.',
        { badDay: false },
      );
    } else {
      activateBadDayMode();
      // Instant reaction (#instant-rage): the canned line plays immediately
      // (no AI round-trip), then the mic opens so the driver can talk about
      // their day right away.
      openTopicConvoRef.current?.(
        companionCharacterRef.current === 'karen'
          ? BAD_DAY_ON_LINES[Math.floor(Math.random() * BAD_DAY_ON_LINES.length)]!
          : "I've got you. We'll take this trip nice and easy. Want to tell me about it?",
      );
    }
  }, [badDayMode, activateBadDayMode, deactivateBadDayMode, speakAiLine]);

  // ── Friend pokes: deliver pending pokes through the companion (#friends) ────
  // A friend poked this driver; the poke is delivered BY this driver's own
  // companion character, announcing who it's from and riffing in-character.
  // Checked on mount, on app foreground, and every 2 minutes. Each poke is
  // marked delivered BEFORE speaking so a crash/retry can't double-deliver.
  const pokeCheckBusyRef = useRef(false);
  const checkPendingPokes = useCallback(async () => {
    if (pokeCheckBusyRef.current) return;
    pokeCheckBusyRef.current = true;
    try {
      const token = await getToken().catch(() => null);
      if (!token) return;
      const pokes: { id: number; note?: string | null; sender_name: string }[] =
        (await apiGet('/api/pokes/pending', token)) ?? [];
      // Deliver ONE poke per check — back-to-back pokes would talk over each
      // other; the next interval/foreground check picks up the rest.
      const poke = pokes[0];
      if (!poke) return;
      // Atomic claim: only the ONE device that flips delivered speaks it.
      // A second logged-in device (or a foreground/interval race) gets
      // claimed:false and stays silent.
      const claim = await apiPut(`/api/pokes/${poke.id}/delivered`, token);
      if (!claim?.claimed) return;
      // Kid-safe companions never relay free-typed friend notes — the sender
      // could type anything. They still announce the poke itself.
      const kidSafe = ['kid', 'dragon', 'bad_kid', 'catladies'].includes(
        companionCharacterRef.current ?? '',
      );
      const noteBit =
        !kidSafe && poke.note?.trim()
          ? ` They included a note for the driver: "${poke.note.trim().slice(0, 200)}"`
          : '';
      fireEvent(
        'friend_poke',
        `The driver's friend ${poke.sender_name} just poked them through the app.${noteBit}`,
        { guaranteed: true },
      );
    } catch {
      /* offline or server hiccup — next check retries */
    } finally {
      pokeCheckBusyRef.current = false;
    }
  }, [getToken, fireEvent]);

  useEffect(() => {
    checkPendingPokes();
    const interval = setInterval(checkPendingPokes, 120_000);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') checkPendingPokes();
    });
    return () => {
      clearInterval(interval);
      sub.remove();
    };
  }, [checkPendingPokes]);

  /** Open the menu and pre-load the last trip so the card is ready instantly. */
  const handleOpenMenu = useCallback(async () => {
    setShowMenu(true);
    try {
      const history = await loadTripHistory();
      if (history.length > 0) setMenuLastTrip(history[0]);
    } catch { /* ignore */ }
  }, []);

  // re-fetch route when travel mode toggle changes (#138)
  // State-only: the useEffect([travelMode]) below owns the single re-fetch path
  // to prevent a double-fetch when called from RouteBottomSheet.
  const handleTravelModeChange = useCallback(
    (mode: TravelMode) => {
      setTravelMode(mode);
    },
    [],
  );

  // ---------- hazard refresh with one retry (#232) ----------
  /**
   * Refresh the nearby-hazard list. If the first fetch fails, waits 2 s and
   * retries once. Logs a warning on second failure so stale pins are surfaced
   * in development rather than silently ignored.
   */
  const refreshHazards = useCallback(
    (lat: number, lon: number) => {
      const filterSuppressed = (list: Hazard[]) => {
        const now = Date.now();
        const sup = suppressedHazardIdsRef.current;
        const suppressedCells = suppressedHazardCellsRef.current;
        // evict expired entries while we're here
        for (const [id, exp] of sup) { if (now >= exp) sup.delete(id); }
        for (const [cell, exp] of suppressedCells) { if (now >= exp) suppressedCells.delete(cell); }
        return list.filter((h) => !sup.has(h.id) && !suppressedCells.has(cellKeyFor(h.lat, h.lon)));
      };
      fetchNearbyHazards(lat, lon)
        .then((list) => setHazards(filterSuppressed(list)))
        .catch(() => {
          setTimeout(() => {
            fetchNearbyHazards(lat, lon)
              .then((list) => setHazards(filterSuppressed(list)))
              .catch((err: unknown) => {
                console.warn('[hazards] refresh failed after retry — pins may be stale', err);
              });
          }, 2000);
        });
    },
    [setHazards],
  );

  // Re-fetch hazard pins when the app returns to foreground mid-trip so stale
  // pins don't persist after the app has been backgrounded for several minutes.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') return;
      if (driveModeRef.current === 'none') return;
      const pos = carPosRef.current ?? originRef.current;
      if (!pos) return;
      refreshHazards(pos.latitude, pos.longitude);
    });
    return () => sub.remove();
  }, [refreshHazards]);

  // Retry any companion-memory updates that failed at a previous trip end
  // (network drop, 5xx) whenever the app returns to foreground. Also fires
  // once on mount to flush anything cached from a previous session.
  useEffect(() => {
    retryPendingCompanionMemory().catch(() => {});
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') return;
      retryPendingCompanionMemory().catch(() => {});
    });
    return () => sub.remove();
  }, []);

  // ---------- jerk report (#48) ----------
  const handleJerkReport = useCallback(
    async (kind: JerkType, note: string) => {
      setShowJerkModal(false);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
      const pos = carPos ?? origin;
      if (!pos) {
        speakDeferredFeedback("Can't place the report — no GPS fix yet. Try again once I know where you are.");
        return;
      }
      const result = await reportHazard('jerk', pos.latitude, pos.longitude, note);
      if (!result) {
        speakDeferredFeedback("Report failed to send. Try again in a moment.");
        return;
      }
      // refresh nearby hazards (with retry on failure)
      if (origin) {
        refreshHazards(origin.latitude, origin.longitude);
      }
      fireEvent('jerk_reported', `Driver just reported a jerk: "${note}". Fire a satisfying cathartic insult about the offending driver.`);
    },
    [carPos, origin, fireEvent, refreshHazards, speakDeferredFeedback],
  );

  // jerk cluster proximity warning (#48) — check whenever car position or
  // hazards change during a drive; warn exactly once per geospatial cluster
  // per drive.
  //
  // Stable cluster identity: snap each hazard to a ~110m grid cell
  // (round lat/lon to 3 decimal places). Group hazards by cell; warn when the
  // car is within 400m of a cell that has 2+ reports. The cell key never
  // changes as the car moves, so the same hotspot can only fire once per drive
  // even as the "nearby" subset shifts.
  useEffect(() => {
    if (driveMode === 'none' || !carPos) return;
    // Pedestrians don't need jerk-cluster warnings — suppress entirely in walking mode (#173)
    if (travelMode === 'walking') return;
    const jerkHazards = hazards.filter((h) => h.kind === 'jerk');
    if (jerkHazards.length === 0) return;

    const warning = checkJerkClusterProximity(
      jerkHazards,
      carPos,
      jerkClusterWarnedRef.current,
    );
    if (warning) {
      fireEvent(
        'jerk_cluster',
        `${warning.count} jerk driver reports within 400 meters ahead. Warn the driver sarcastically.`,
      );
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [carPos, hazards, driveMode]);

  // Adaptive hazard-scan radius, lifted out of the proximity effect so the
  // HUD can display how far ahead Rager is watching (#593). Recomputes as
  // currentSpeedMph state changes, so the HUD label tracks speed live.
  // Capped at MAX_HAZARD_WARN_METERS (1500 m / ~0.93 mi) so extreme speeds
  // (real or simulated) never warn — or claim to scan — a mile-plus ahead (#592).
  const hazardWarnRadiusMeters = useMemo(
    () => Math.min(MAX_HAZARD_WARN_METERS, Math.max(HAZARD_WARN_METERS, currentSpeedMph * 0.44704 * 30)),
    [currentSpeedMph],
  );

  // Hazard proximity warning (#72) — fire a Rager line when the car is within
  // the adaptive warning radius of any non-jerk community hazard.
  // The radius uses a 30-second lookahead (1 mph = 0.44704 m/s) floored at
  // HAZARD_WARN_METERS (804 m / 0.5 mi).  The floor dominates on city streets
  // (≤~60 mph); above ~60 mph the adaptive component grows beyond the floor,
  // giving highway drivers meaningfully earlier notice without spamming city roads.
  // hazardWarnedRef ensures the warning fires at most once per hazard per trip.
  useEffect(() => {
    if (driveMode === 'none' || !carPos) return;
    // Driving-specific hazards (potholes, speed cameras, road closures) are
    // irrelevant to pedestrians — suppress entirely in walking mode (#f638)
    if (travelMode === 'walking') return;
    // Suppress warnings when the driver is stopped (e.g. red light near a speed camera).
    if (currentSpeedMph < MIN_SPEED_MPH) return;
    // Speed-adaptive lookahead: 1 mph = 0.44704 m/s; × 30 s = metres of lookahead.
    // Floor 804 m (~0.5 mi).  Adaptive exceeds floor above ~60 mph (highway speeds).
    //   30 mph → max(804, 402) = 804 m (floor)
    //   60 mph → max(804, 805) = 805 m (just above floor)
    //   70 mph → max(804, 939) = 939 m
    //   80 mph → max(804, 1073) = 1073 m
    const warnRadius = hazardWarnRadiusMeters;
    // Per-tick rate limit (#591): entering a highway can put several hazard
    // pins inside the enlarged adaptive radius at once — announcing them all
    // on the same GPS tick fires back-to-back voice lines that interrupt each
    // other. Collect every un-warned crossing hazard, then speak ONLY the
    // closest one this tick. The others stay OUT of hazardWarnedRef, so each
    // subsequent tick announces the next-closest until all have fired —
    // spread out instead of stacked (keeps #587's all-hazards guarantee).
    const crossing: { hazard: Hazard; dist: number }[] = [];
    for (const hazard of hazards) {
      if (hazard.kind === 'jerk') continue; // jerk clusters handled by their own effect
      if (hazardWarnedRef.current.has(hazard.id)) continue;
      const dist = haversineMeters(carPos, { latitude: hazard.lat, longitude: hazard.lon });
      if (dist <= warnRadius) crossing.push({ hazard, dist });
    }
    if (crossing.length > 0) {
      // Closest hazard is the most urgent — warn it first; the rest wait a tick.
      crossing.sort((a, b) => a.dist - b.dist);
      const { hazard, dist } = crossing[0];
      hazardWarnedRef.current.add(hazard.id);
      const meta = HAZARD_META[hazard.kind];
      fireEvent(
        'hazard_proximity',
        `${meta.emoji} ${meta.label} reported ${Math.round(dist)}m ahead. Warn the driver sarcastically.`,
      );
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [carPos, hazards, driveMode, travelMode, currentSpeedMph]);

  // greeting once on mount; also pre-fetch bad-day note for the first drive start (#77)
  const greetedRef = useRef<boolean>(false);
  // buddy intro visible cue — shown instead of audio when voice is muted (#918)
  const [introCue, setIntroCue] = useState<{ name: string; emoji: string; line: string } | null>(null);
  const introCueTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!greetedRef.current) {
      greetedRef.current = true;
      // Store the mood note so drive-start can reference it — do NOT consume it here.
      // Rager delivers the bad-day callback at the start of the next drive, not on app open.
      loadMoodNoteInto(lastMoodNoteRef).catch(() => {});

      // Check for first-time wizard completion — set by step7 doSave on first approval.
      // When pending, speak a short character-appropriate welcome instead of the normal greeting.
      let alive = true;
      let introTimerId: ReturnType<typeof setTimeout> | null = null;
      // Atomic claim: reads AND clears the flag before the profile fetch, so a
      // crash after this point never replays the intro, and a double mount
      // can't read the flag twice (single-flight lock in claimBuddyIntro).
      claimBuddyIntro(AsyncStorage)
        .then((raw) => {
          if (!alive) {
            // Unmounted before we could use the claim — re-queue for next mount.
            if (raw) restoreBuddyIntro(AsyncStorage, raw);
            return;
          }
          if (!raw) {
            // No spoken greeting on app open — the driver asked for silence
            // until the companion is genuinely live (drive events / voice
            // chat). The old auto-greeting could double-play with static.
            return;
          }

          getCompanionProfile()
            .then((profile) => {
              if (!alive) { restoreBuddyIntro(AsyncStorage, raw); return; } // unmounted — retry next mount
              const name = profile?.companion_name ?? 'your buddy';
              const charType = profile?.character_type ?? '';
              const line =
                BUDDY_INTRO_LINES[charType]?.(name) ??
                `Hey there! I'm ${name}, your Shotgun Buddy. Let's do this.`;
              // Ask the AI for a fresh in-character intro; the per-character
              // canned line above is only the offline fallback.
              const aiIntro = quipMutation
                .mutateAsync({
                  data: buildQuipBody({
                    event: 'buddy_intro',
                    rageLevel: 1,
                    context: `You are meeting the driver for the very first time. Introduce yourself by name — you are "${name}" — and set the tone for the rides ahead. 1–2 sentences.`,
                    badDayMode: false,
                  }),
                })
                .then((r) => r.text || null)
                .catch(() => null);
              // Brief delay so the map finishes mounting before audio starts.
              // Flag was already consumed by claimBuddyIntro — recoverable
              // failures restore it explicitly so the next mount retries.
              introTimerId = setTimeout(async () => {
                if (!alive) { restoreBuddyIntro(AsyncStorage, raw); return; } // unmounted — retry next mount
                // First-time intro is a VISIBLE cue only — never spoken audio.
                // The driver asked for silence at startup; the companion only
                // speaks once genuinely live (#918/#991/#1006 kept the cue
                // in-character and race-proof). The AI line is raced against a
                // short timeout so a stalled request can never suppress the
                // cue. The moment lands once; flag stays consumed.
                const cueLine = await resolveIntroLine(aiIntro, line);
                if (!alive) { restoreBuddyIntro(AsyncStorage, raw); return; }
                setIntroCue({ name, emoji: CHARACTER_EMOJI[charType] ?? '🚗', line: cueLine });
                introCueTimerRef.current = setTimeout(() => setIntroCue(null), introCueDurationMs(cueLine));
              }, 800);
            })
            .catch(() => {
              // Profile unavailable — restore the flag so a later mount retries
              // the visible intro cue. No spoken greeting fallback.
              restoreBuddyIntro(AsyncStorage, raw);
            });
        })
        .catch(() => {
          // Claim failed — stay silent; no startup greeting.
        });
      return () => {
        alive = false;
        if (introTimerId !== null) clearTimeout(introTimerId);
        if (introCueTimerRef.current !== null) clearTimeout(introCueTimerRef.current);
      };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // track bad day activation during the current trip (#77)
  useEffect(() => {
    if (driveMode !== 'none' && badDayMode) {
      badDayActivatedRef.current = true;
    }
  }, [badDayMode, driveMode]);

  // load saved places on mount
  useEffect(() => {
    loadSavedPlaces().then(setSaved).catch(() => {});
    // Route preferences (#power-features): hydrate the module snapshot BEFORE
    // any route fetch so preview/Go/reroute all carry avoid/eco choices.
    hydrateRoutePrefs().then(setRoutePrefs).catch(() => {});
    // restore last departure point so the Return chip is ready immediately
    AsyncStorage.getItem('road_rage_last_departure_v1')
      .then((raw) => { if (raw) setLastDeparture(JSON.parse(raw) as GeoPlace); })
      .catch(() => {});
  }, []);


  // Live ETAs to favorites (#power-features): ONE computeRouteMatrix call for
  // Home/Work/favorites on a gated interval — idle map only (mid-drive the
  // sheet is hidden), and only when we have a position. Keyed by rounded
  // coords; a stale-response guard drops results after re-fire or unmount.
  const [savedEtas, setSavedEtas] = useState<Record<string, number>>({});
  const savedEtaGenRef = useRef(0);
  const etaKeyFor = (p: { lat: number; lon: number }) => `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`;
  useEffect(() => {
    if (driveMode !== 'none' || !origin) return;
    const places = [saved.home, saved.work, ...saved.favorites].filter(
      (p): p is NonNullable<typeof p> => p != null,
    ).slice(0, 10);
    if (places.length === 0) { setSavedEtas({}); return; }
    let cancelled = false;
    const refresh = () => {
      const gen = ++savedEtaGenRef.current;
      const from = { lat: originRef.current?.latitude ?? origin.latitude, lon: originRef.current?.longitude ?? origin.longitude };
      fetchEtaMatrix(from, places.map((p) => ({ lat: p.lat, lon: p.lon })))
        .then((etas) => {
          if (cancelled || gen !== savedEtaGenRef.current) return;
          const next: Record<string, number> = {};
          etas.forEach((eta, i) => {
            if (eta) next[etaKeyFor(places[i]!)] = eta.durationSeconds;
          });
          setSavedEtas(next);
        })
        .catch(() => {}); // decorative — a failed refresh keeps the old values
    };
    refresh();
    const t = setInterval(refresh, 150_000); // 2.5 min — matrix is cheap but not free
    return () => { cancelled = true; clearInterval(t); };
  // origin identity changes on every GPS nudge; gate on coarse position instead.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [driveMode, origin == null, saved]);

  // Destination weather fetch (#power-features): keyed to the picked
  // destination; a stale response for a previous destination is discarded.
  const destWeatherGenRef = useRef(0);
  useEffect(() => {
    const gen = ++destWeatherGenRef.current;
    setDestWeather(null);
    setDestPreviewFailed(false); // new destination — Street View gets a fresh try
    if (!destination) return;
    fetchWeather(destination.lat, destination.lon)
      .then((w) => { if (destWeatherGenRef.current === gen) setDestWeather(w); })
      .catch(() => {}); // decorative — hidden, never broken
  }, [destination]);

  /** Deterministic rain/snow sentence for the trip-start greeting, or undefined. */
  const weatherGreetingLine = (): string | undefined => {
    const w = destWeatherRef.current;
    if (!w) return undefined;
    if (w.isSnowing) return "heads up — it's snowing at your destination, so take it easy out there";
    if (w.isRaining) return "heads up — it's raining at your destination, pack patience";
    return undefined;
  };

  // rager remembers (#46) — load worst past mistakes on mount
  useEffect(() => {
    getWorstMistakes(3).then((mistakes) => {
      if (mistakes.length > 0) {
        setPastMistakes(mistakes);
        // Show after a short delay so the app fully loads first
        const t = setTimeout(() => setShowRagerRemembers(true), 4000);
        return () => clearTimeout(t);
      }
    }).catch(() => {});
  }, []);

  // trip report verbal delivery (#45/#49) — speak the verdict when the card slides up
  const speakRef = useRef(speak);
  speakRef.current = speak;
  const fireEventRef = useRef(fireEvent);
  fireEventRef.current = fireEvent;

  /**
   * Geocode a voice-spoken destination query, set it on the map, and fetch the route.
   * Pass silent=true when Karen already spoke a reply (startManualTurn path) so we
   * don't double-speak; the map just updates silently.
   */
  const navigateVoiceDest = useCallback(
    async (query: string, silent?: boolean): Promise<boolean> => {
      if (!origin) {
        if (!silent) speak("I can't route you — no GPS fix yet.");
        return false;
      }
      try {
        const places = await geocode(query, { lat: origin.latitude, lon: origin.longitude }, 3);
        if (!places.length) {
          if (!silent) speak(`Couldn't find "${query}". Try being more specific.`);
          return false;
        }
        const place = places[0]!;
        setDestination(place);
        setStops([]); // new destination = fresh trip, no leftover stops
        setQuery(place.shortName);
        setRoute(null);
        setRouting(true);
        const routeAbortCtrl = new AbortController();
        const routeAbortTimer = setTimeout(() => routeAbortCtrl.abort(), 10_000);
        try {
          const r = await fetchRoute(
            { lat: origin.latitude, lon: origin.longitude },
            { lat: place.lat, lon: place.lon },
            rageLevel,
            travelMode,
            routeAbortCtrl.signal,
          );
          // Preview may have been dismissed while routing (#route-preview-back)
          if (destinationRef.current !== place) return false;
          setRoute(r);
          setSelectedRouteIdx(0);
          setRouteAlternatives([r]);
          setRemainingSeconds(r.durationSeconds);
          setRemainingMeters(r.distanceMeters);
          setLoadingAlternatives(true);
          const _voiceAltGen = ++altsFetchGenRef.current;
          const _voiceAltAbort = new AbortController();
          const _voiceAltTimeout = setTimeout(() => _voiceAltAbort.abort(), 10_000);
          fetchRouteAlternatives(
            { lat: origin.latitude, lon: origin.longitude },
            { lat: place.lat, lon: place.lon },
            rageLevel,
            travelMode,
            _voiceAltAbort.signal,
          ).then((alts) => { if (alts.length > 1 && _voiceAltGen === altsFetchGenRef.current) { setRouteAlternatives(alts); setSelectedRouteIdx((i) => clampRouteIdx(i, alts.length)); } }).catch(() => { if (_voiceAltGen === altsFetchGenRef.current) setLoadingAlternatives(false); }).finally(() => { clearTimeout(_voiceAltTimeout); if (_voiceAltGen === altsFetchGenRef.current) setLoadingAlternatives(false); });
          addRecent(place).catch(() => {});
          if (!silent) {
            const ctx = `Voice destination: ${place.shortName}. ${formatDistance(r.distanceMeters)}, about ${formatDuration(r.durationSeconds)}.${r.tollText ? ` This route has tolls — about ${r.tollText}. Mention the real toll price.` : ''}`;
            fireEventRef.current(isFastFood(place) ? 'destination_fastfood' : 'route_found', ctx);
          }
          setTimeout(() => {
            interruptIntroForRouteFitRef.current();
            markProgrammaticCameraMove();
            mapRef.current?.fitToCoordinates(r.coords, {
              edgePadding: { top: 120, bottom: 260, left: 60, right: 60 },
              animated: true,
            });
          }, 300);
          return true;
        } catch {
          setRouting(false);
          if (!silent) speak(`Couldn't route to ${place.shortName}. Try again.`);
          return false;
        } finally {
          clearTimeout(routeAbortTimer);
          setRouting(false);
        }
      } catch {
        if (!silent) speak('Place search failed. Try again later.');
        return false;
      }
    },
    [origin, rageLevel, travelMode, speak],
  );
  navigateVoiceDestRef.current = navigateVoiceDest;

  /**
   * Google-style POI tap-to-route: tapping a business/POI icon on the basemap
   * (Android/Google provider fires onPoiClick) starts routing there — the map
   * is a navigator, not a poster. Browse mode only; ignored mid-drive.
   */
  const handlePoiClick = useCallback(
    (e: { nativeEvent: { placeId?: string; name?: string; coordinate?: { latitude: number; longitude: number } } }) => {
      const { name, coordinate } = e.nativeEvent ?? {};
      if (!coordinate || driveModeRef.current !== 'none' || !origin) return;
      const cleanName = (name ?? 'Dropped pin').replace(/\n/g, ' ').trim();
      const place: GeoPlace = {
        displayName: cleanName,
        shortName: cleanName,
        lat: coordinate.latitude,
        lon: coordinate.longitude,
      };
      setDestination(place);
      setStops([]);
      setQuery(place.shortName);
      setRoute(null);
      setRouting(true);
      const routeAbortCtrl = new AbortController();
      const routeAbortTimer = setTimeout(() => routeAbortCtrl.abort(), 10_000);
      // Staleness guard: by the time the route resolves the user may have
      // tapped another POI, picked a search result, changed travel mode, or
      // started driving. Only write state if this POI is still the intent.
      const requestMode = travelMode;
      const stillCurrent = () =>
        destinationRef.current === place &&
        driveModeRef.current === 'none' &&
        travelModeRef.current === requestMode;
      (async () => {
        try {
          const r = await fetchRoute(
            { lat: origin.latitude, lon: origin.longitude },
            { lat: place.lat, lon: place.lon },
            rageLevel,
            requestMode,
            routeAbortCtrl.signal,
          );
          if (!stillCurrent()) return;
          setRoute(r);
          setSelectedRouteIdx(0);
          setRouteAlternatives([r]);
          setRemainingSeconds(r.durationSeconds);
          setRemainingMeters(r.distanceMeters);
          setLoadingAlternatives(true);
          const _poiAltGen = ++altsFetchGenRef.current;
          const _poiAltAbort = new AbortController();
          const _poiAltTimeout = setTimeout(() => _poiAltAbort.abort(), 10_000);
          fetchRouteAlternatives(
            { lat: origin.latitude, lon: origin.longitude },
            { lat: place.lat, lon: place.lon },
            rageLevel,
            requestMode,
            _poiAltAbort.signal,
          ).then((alts) => { if (alts.length > 1 && stillCurrent()) { setRouteAlternatives(alts); setSelectedRouteIdx((i) => clampRouteIdx(i, alts.length)); } }).catch(() => { if (_poiAltGen === altsFetchGenRef.current) setLoadingAlternatives(false); }).finally(() => { clearTimeout(_poiAltTimeout); if (_poiAltGen === altsFetchGenRef.current) setLoadingAlternatives(false); });
          addRecent(place).catch(() => {});
          setTimeout(() => {
            if (!stillCurrent()) return;
            interruptIntroForRouteFitRef.current();
            markProgrammaticCameraMove();
            mapRef.current?.fitToCoordinates(r.coords, {
              edgePadding: { top: 120, bottom: 260, left: 60, right: 60 },
              animated: true,
            });
          }, 300);
        } catch {
          // POI routing is best-effort; the search bar still works.
          setRouting(false);
        } finally {
          clearTimeout(routeAbortTimer);
          setRouting(false);
        }
      })();
    },
    [origin, rageLevel, travelMode],
  );

  // DEV-ONLY (web): ?demo_dest=<place> auto-routes on load so marketing
  // screenshots can capture an active route. No-op in production builds.
  const demoDestFiredRef = useRef(false);
  useEffect(() => {
    if (!__DEV__ || Platform.OS !== 'web' || !origin) return;
    try {
      const demoDest = new URLSearchParams(window.location.search).get('demo_dest');
      if (!demoDest) return;
      let navTimer: ReturnType<typeof setTimeout> | undefined;
      if (!demoDestFiredRef.current) {
        demoDestFiredRef.current = true;
        navTimer = setTimeout(() => { navigateVoiceDestRef.current?.(demoDest, true); }, 300);
      }
      // Re-fit without animation every 1.5s so a static capture always lands
      // on the settled, fully-fitted route view (tiles load while stationary).
      const refit = setInterval(() => {
        const coords = routeRef.current?.coords;
        if (coords?.length) {
          interruptIntroForRouteFitRef.current();
          markProgrammaticCameraMove();
          mapRef.current?.fitToCoordinates(coords, {
            edgePadding: { top: 90, right: 45, bottom: 90, left: 45 },
            animated: false,
          });
        }
      }, 400);
      const stopRefit = setTimeout(() => clearInterval(refit), 20000);
      return () => { if (navTimer) clearTimeout(navTimer); clearInterval(refit); clearTimeout(stopRefit); };
    } catch { /* URL parsing unavailable — ignore */ }
  }, [origin]);

  useEffect(() => {
    if (!showTripReport || !tripReport) return;

    // The shared scheduler owns the 800 ms slide-in delay and clean-run context
    // construction so tests cover the exact path used by this effect.
    const cleanupVerdict = scheduleTripReportVerdict(
      tripReport,
      (verdict, priority) => {
        if (!verdict) return;
        if (voiceOnRef.current) {
          speakRef.current(verdict, priority);
        } else {
          // Muted at timer fire — store for replay when voice re-enables (#228)
          pendingVerdictRef.current = verdict;
        }
      },
      (event, context) => fireEventRef.current(event, context),
    );

    return () => {
      cleanupVerdict();
      // Card dismissed — drop any stored verdict so a stale one never
      // plays if the user re-enables voice after the card has closed (#228)
      pendingVerdictRef.current = '';
    };
  }, [showTripReport, tripReport]);

  // Verdict recovery — replay the stored verdict as soon as the user re-enables
  // voice after it fired silently while they were muted (#228)
  useEffect(() => {
    if (voiceOn && pendingVerdictRef.current) {
      const verdict = pendingVerdictRef.current;
      pendingVerdictRef.current = '';
      speak(verdict, 'verdict');
    }
  }, [voiceOn, speak]);

  // Voice-command reply recovery — replay a stored speakAndWait reply when the
  // user re-enables voice after muting mid-conversation (mirrors verdict recovery)
  useEffect(() => {
    if (voiceOn && pendingVoiceTurnReplyRef.current) {
      const reply = pendingVoiceTurnReplyRef.current;
      pendingVoiceTurnReplyRef.current = '';
      speak(reply);
    }
  }, [voiceOn, speak]);

  // Rage-O-Meter threshold rants (#44) — fire at 25/50/75/100
  useEffect(() => {
    if (driveMode === 'none') return;
    const thresholds = [25, 50, 75, 100];
    for (const t of thresholds) {
      if (rageScore >= t && !rageThresholdsFiredRef.current.has(t)) {
        rageThresholdsFiredRef.current.add(t);
        const ctx = `Driver's Rage-O-Meter just hit ${t} out of 100. They have been making terrible driving decisions this whole trip.`;
        fireEvent('rage_threshold', ctx);
        break; // only fire one threshold per render cycle
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rageScore, driveMode]);

  // Re-fetch route when travelMode changes (#138)
  // Handles the case where origin may arrive after the mode toggle.
  useEffect(() => {
    // walkToCar fetches its route explicitly — consume the skip flag so this
    // effect doesn't issue a second (possibly stale-destination) fetch.
    if (skipModeRefetchRef.current) { skipModeRefetchRef.current = false; return; }
    if (driveMode !== 'none') return; // never re-route mid-drive
    if (!destination) return;        // no destination yet — pickDestination will use current mode
    if (!origin) {
      // Origin not yet available; mark for deferred re-fetch once it arrives.
      pendingModeRefetchRef.current = true;
      return;
    }
    pendingModeRefetchRef.current = false;
    setRouting(true);
    setRoute(null);
    fireEvent(
      'travel_mode_switch',
      `Driver switched to ${travelMode} mode. Acknowledge the switch with a snarky comment.`,
    );
    const routeAbortCtrl = new AbortController();
    const routeAbortTimer = setTimeout(() => routeAbortCtrl.abort(), 10_000);
    fetchRoute(
      { lat: origin.latitude, lon: origin.longitude },
      { lat: destination.lat, lon: destination.lon },
      rageLevel,
      travelMode,
      routeAbortCtrl.signal,
      // Multi-stop trips keep their stops across a DRIVE/WALK switch
      stops.map((s) => ({ lat: s.lat, lon: s.lon })),
    ).then((r) => {
      if (!destinationRef.current) return; // preview dismissed mid-fetch
      setRoute(r);
      setSelectedRouteIdx(0);
      setRouteAlternatives([r]);
      setRemainingSeconds(r.durationSeconds);
      setRemainingMeters(r.distanceMeters);
      // Alternatives are unavailable on multi-stop trips (Google limitation)
      if (stops.length > 0) return;
      setLoadingAlternatives(true);
      const _modeAltGen = ++altsFetchGenRef.current;
      const _modeAltAbort = new AbortController();
      const _modeAltTimeout = setTimeout(() => _modeAltAbort.abort(), 10_000);
      fetchRouteAlternatives(
        { lat: origin.latitude, lon: origin.longitude },
        { lat: destination.lat, lon: destination.lon },
        rageLevel,
        travelMode,
        _modeAltAbort.signal,
      ).then((alts) => {
        if (alts.length > 1 && _modeAltGen === altsFetchGenRef.current) { setRouteAlternatives(alts); setSelectedRouteIdx((i) => clampRouteIdx(i, alts.length)); }
      }).catch(() => { if (_modeAltGen === altsFetchGenRef.current) setLoadingAlternatives(false); }).finally(() => { clearTimeout(_modeAltTimeout); if (_modeAltGen === altsFetchGenRef.current) setLoadingAlternatives(false); });
    }).catch(() => {
      setRouting(false);
      if (travelMode === 'transit') {
        showAlert(
          'No transit routes here',
          'Google has no public transit directions for this area. Try driving or walking instead.',
        );
      } else if (travelMode === 'bicycling') {
        showAlert('No bike route found', 'No cycling directions are available for this trip.');
      }
      fireEvent('no_route_found', `They switched to ${travelMode} mode and routing failed.`, { guaranteed: true });
    }).finally(() => {
      clearTimeout(routeAbortTimer);
      setRouting(false);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [travelMode]);

  /**
   * Route a walking trip back to the parked car. Sets the parking spot as the
   * destination and flips to walking mode; the travelMode effect above fetches
   * the route. If already in walking mode, fetches explicitly.
   */
  const walkToCar = useCallback(() => {
    if (!parkingSpot) return;
    const place: GeoPlace = {
      displayName: 'Your parked car',
      shortName: 'Parked Car',
      lat: parkingSpot.latitude,
      lon: parkingSpot.longitude,
    };
    if (!origin) {
      Alert.alert('No GPS fix', "Can't route you back — location isn't available yet.");
      return;
    }
    setDestination(place);
    setQuery('Parked Car');
    setRoute(null);
    // Straight-line distance quip before the route loads
    const straightLineM = haversineMeters(
      { latitude: origin.latitude, longitude: origin.longitude },
      { latitude: parkingSpot.latitude, longitude: parkingSpot.longitude },
    );
    fireEvent(
      'walking_greeting',
      `Driver is walking back to their parked car. Straight-line distance is ${formatDistance(straightLineM)}. Make a snarky remark about the walk distance.`,
      // guaranteed: an arrival quip (or its 1.5s retry) may still be in-flight
      // right after the drive ended — a plain mutate would let that later retry
      // swallow this quip's callbacks, silently dropping the walk-back line (#929).
      { guaranteed: true },
    );
    if (travelMode !== 'walking') {
      // Suppress the travelMode effect's own fetch — we fetch explicitly below
      // with the parked-car destination, avoiding a stale-destination race.
      skipModeRefetchRef.current = true;
      setTravelMode('walking');
    }
    setRouting(true);
    const routeAbortCtrl = new AbortController();
    const routeAbortTimer = setTimeout(() => routeAbortCtrl.abort(), 10_000);
    fetchRoute(
      { lat: origin.latitude, lon: origin.longitude },
      { lat: place.lat, lon: place.lon },
      rageLevel,
      'walking',
      routeAbortCtrl.signal,
    ).then((r) => {
      if (destinationRef.current !== place) return; // preview dismissed mid-fetch
      setRoute(r);
      setSelectedRouteIdx(0);
      setRouteAlternatives([r]);
      setRemainingSeconds(r.durationSeconds);
      setRemainingMeters(r.distanceMeters);
      setTimeout(() => {
        interruptIntroForRouteFitRef.current();
        markProgrammaticCameraMove();
        mapRef.current?.fitToCoordinates(r.coords, {
          edgePadding: { top: 120, bottom: 260, left: 60, right: 60 },
          animated: true,
        });
      }, 300);
    }).catch(() => {
      setRouting(false);
      fireEvent('no_route_found', 'Walking route back to the parked car failed.', { guaranteed: true });
    }).finally(() => {
      clearTimeout(routeAbortTimer);
      setRouting(false);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parkingSpot, travelMode, origin, rageLevel]);

  // Keep `origin` fresh while a parking spot is saved and no drive is active,
  // so the "Find My Car" chip distance tracks the walker instead of freezing
  // at the app-open GPS fix (#928). The drive watcher only updates carPos, and
  // the mount effect sets origin exactly once — without this, the chip's
  // haversine distance never re-renders as the driver moves.
  useEffect(() => {
    if (!parkingSpot || driveMode !== 'none') return;
    let cancelled = false;
    let sub: Location.LocationSubscription | null = null;
    let webWatchId: number | null = null;
    // Timer arming the stale indicator after a foreground resume — if no
    // fresh fix lands within ~5s the chip switches to "updating…" instead of
    // confidently showing the pre-background distance (#1000).
    let staleTimer: ReturnType<typeof setTimeout> | null = null;
    const clearStaleTimer = () => {
      if (staleTimer != null) {
        clearTimeout(staleTimer);
        staleTimer = null;
      }
    };
    // Any fresh GPS reading (even one filtered by the movement gate) confirms
    // the displayed distance is current again.
    const markFresh = () => {
      clearStaleTimer();
      if (!cancelled) setParkingDistanceStale(false);
    };
    const markStale = () => {
      clearStaleTimer();
      if (!cancelled) setParkingDistanceStale(true);
    };
    // Shared movement gate: only push a state update on meaningful movement —
    // origin feeds several [origin]-keyed effects (hazard polling, deferred
    // refetch), so tiny GPS jitter shouldn't retrigger them.
    const maybeUpdateOrigin = (pos: { latitude: number; longitude: number }) => {
      markFresh();
      const prev = originRef.current;
      if (!prev || haversineMeters(prev, pos) >= 25) setOrigin(pos);
    };
    // Generation token guarding the async native start: watchPositionAsync
    // resolves after awaits, so a background/cleanup that happens mid-start
    // must invalidate the run — otherwise the late-arriving subscription
    // would keep collecting GPS in the background (#960).
    let watchGeneration = 0;
    const startWatch = async () => {
      const gen = ++watchGeneration;
      try {
        if (Platform.OS === 'web') {
          // Web: continuous browser watch so the chip distance stays live too.
          webWatchId = navigator.geolocation?.watchPosition(
            (pos) => {
              if (!cancelled) {
                maybeUpdateOrigin({ latitude: pos.coords.latitude, longitude: pos.coords.longitude });
              }
            },
            () => {/* keep existing origin */},
            { enableHighAccuracy: false, maximumAge: 10_000 },
          ) ?? null;
          return;
        }
        const perm = await Location.getForegroundPermissionsAsync();
        if (cancelled || gen !== watchGeneration) return;
        if (!perm.granted) {
          // Permission revoked (possibly while backgrounded) — no watch will
          // ever deliver, so degrade the chip to "updating…" instead of
          // freezing on a stale distance forever (#1000).
          markStale();
          return;
        }
        const newSub = await Location.watchPositionAsync(
          { accuracy: Location.Accuracy.Balanced, distanceInterval: 25 },
          (loc) => {
            maybeUpdateOrigin({ latitude: loc.coords.latitude, longitude: loc.coords.longitude });
          },
        );
        if (cancelled || gen !== watchGeneration) {
          // Run was stopped (backgrounded/cleaned up) while we awaited —
          // discard the late subscription immediately.
          newSub.remove();
          return;
        }
        sub = newSub;
      } catch {
        /* location unavailable — chip falls back to last known origin */
      }
    };
    const stopWatch = () => {
      watchGeneration += 1; // invalidate any in-flight startWatch
      sub?.remove();
      sub = null;
      if (webWatchId != null) {
        navigator.geolocation?.clearWatch(webWatchId);
        webWatchId = null;
      }
    };
    // Pause the watcher while the app is backgrounded — a pocketed phone with
    // a saved parking spot shouldn't hold a GPS subscription for hours (#960).
    // On foreground resume, grab one immediate fix so the chip distance
    // refreshes promptly, then re-subscribe the continuous watch.
    const appStateSub = AppState.addEventListener('change', (state) => {
      if (cancelled) return;
      if (state === 'active') {
        if (Platform.OS !== 'web') {
          // Tie the one-shot fix to the current generation too, so a fix
          // resolving after another background transition can't touch state.
          const fixGen = watchGeneration + 1; // startWatch below will claim this gen
          // Arm the stale indicator: if neither the one-shot fix nor a watch
          // tick lands within ~5s, stop showing the pre-background distance
          // as if it were current (#1000).
          clearStaleTimer();
          staleTimer = setTimeout(() => {
            staleTimer = null;
            if (!cancelled && fixGen === watchGeneration) setParkingDistanceStale(true);
          }, 5000);
          Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced })
            .then((loc) => {
              if (!cancelled && fixGen === watchGeneration) {
                maybeUpdateOrigin({ latitude: loc.coords.latitude, longitude: loc.coords.longitude });
              }
            })
            .catch(() => {
              // Fix failed (GPS cold start / permission revoked) — flip to the
              // refreshing indicator now; a later watch tick clears it.
              if (!cancelled && fixGen === watchGeneration) markStale();
            });
        }
        startWatch();
      } else {
        // background / inactive — unsubscribe to stop GPS battery drain
        stopWatch();
      }
    });
    // Only start immediately if the app is actually foregrounded — the effect
    // can (re)run while backgrounded (parking spot / drive-mode transitions),
    // and a watch started then would never receive a stop transition. Web has
    // no meaningful AppState, so always start there.
    if (Platform.OS === 'web' || AppState.currentState === 'active') {
      startWatch();
    }
    return () => {
      cancelled = true;
      clearStaleTimer();
      appStateSub.remove();
      stopWatch();
      // Watcher is going away (spot cleared / drive starting) — don't leave a
      // dangling "updating…" on the next chip render.
      setParkingDistanceStale(false);
    };
  }, [parkingSpot, driveMode]);

  /** Manually save the current position as the parking spot, then prompt for an optional note/photo. */
  const markParkingSpot = useCallback(() => {
    const pos = carPosRef.current ?? (origin ? { latitude: origin.latitude, longitude: origin.longitude } : null);
    if (!pos) {
      Alert.alert('No GPS fix', "Can't mark your parking spot — location isn't available yet.");
      return;
    }
    const spot: ParkingSpot = {
      latitude: pos.latitude,
      longitude: pos.longitude,
      savedAt: new Date().toISOString(),
      source: 'manual',
    };
    setParkingSpot(spot);
    saveParkingSpot(spot).catch(() => {});
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    // Open the optional note/photo prompt.
    pendingParkingSpotRef.current = spot;
    setParkingNoteText('');
    setParkingNotePhoto(null);
    setParkingNoteVisible(true);
  }, [origin]);

  // Deferred re-fetch: fires when origin becomes available after a mode toggle (#138)
  useEffect(() => {
    if (!pendingModeRefetchRef.current) return;
    if (!origin || !destination || driveMode !== 'none') return;
    pendingModeRefetchRef.current = false;
    setRouting(true);
    setRoute(null);
    fireEvent(
      'travel_mode_switch',
      `Driver switched to ${travelMode} mode. Acknowledge the switch with a snarky comment.`,
    );
    const routeAbortCtrl = new AbortController();
    const routeAbortTimer = setTimeout(() => routeAbortCtrl.abort(), 10_000);
    fetchRoute(
      { lat: origin.latitude, lon: origin.longitude },
      { lat: destination.lat, lon: destination.lon },
      rageLevel,
      travelMode,
      routeAbortCtrl.signal,
    ).then((r) => {
      if (!destinationRef.current) return; // preview dismissed mid-fetch
      setRoute(r);
      setSelectedRouteIdx(0);
      setRouteAlternatives([r]);
      setRemainingSeconds(r.durationSeconds);
      setRemainingMeters(r.distanceMeters);
      setLoadingAlternatives(true);
      const _deferredAltGen = ++altsFetchGenRef.current;
      const _deferredAltAbort = new AbortController();
      const _deferredAltTimeout = setTimeout(() => _deferredAltAbort.abort(), 10_000);
      fetchRouteAlternatives(
        { lat: origin.latitude, lon: origin.longitude },
        { lat: destination.lat, lon: destination.lon },
        rageLevel,
        travelMode,
        _deferredAltAbort.signal,
      ).then((alts) => {
        if (alts.length > 1 && _deferredAltGen === altsFetchGenRef.current) { setRouteAlternatives(alts); setSelectedRouteIdx((i) => clampRouteIdx(i, alts.length)); }
      }).catch(() => { if (_deferredAltGen === altsFetchGenRef.current) setLoadingAlternatives(false); }).finally(() => { clearTimeout(_deferredAltTimeout); if (_deferredAltGen === altsFetchGenRef.current) setLoadingAlternatives(false); });
    }).catch(() => {
      setRouting(false);
      fireEvent('no_route_found', `They switched to ${travelMode} mode and routing failed.`, { guaranteed: true });
    }).finally(() => {
      clearTimeout(routeAbortTimer);
      setRouting(false);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [origin]);

  // speed limit polling (#40) — poll every 30s while driving
  useEffect(() => {
    if (driveMode === 'none' || !origin) return;
    const pos = carPos ?? origin;
    let cancelled = false;
    fetchSpeedLimit(pos.latitude, pos.longitude).then((mph) => {
      if (!cancelled) setSpeedLimitMph(mph);
    }).catch(() => {});
    const id = setInterval(() => {
      const p = carPos ?? origin;
      fetchSpeedLimit(p.latitude, p.longitude).then((mph) => {
        if (!cancelled) setSpeedLimitMph(mph);
      }).catch(() => {});
    }, 30_000);
    return () => { cancelled = true; clearInterval(id); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [driveMode, origin]);

  // speeding check — shame fires after 5s sustained >5 mph over limit, 60s cooldown (#40)
  // Walking mode is always exempt: pedestrian speed is meaningless against a road limit (#174)
  useEffect(() => {
    updateSpeedingShameTimer(
      {
        timer: speedingTimerRef,
        firedThisRun: speedingFiredRef,
        lastFiredAt: speedingLastFiredRef,
      },
      { currentSpeedMph, speedLimitMph, driveMode, travelMode },
      (speedAtStartMph, speedLimitAtStartMph) => {
        speedingEventsRef.current += 1;
        addRageEvent(SPEEDING_EVENT_ICON, buildSpeedingLabel(speedAtStartMph, speedLimitAtStartMph), SPEEDING_EVENT_PTS);
        fireEvent('speeding', `${driverName ? `Driver's name is ${driverName}. ` : ''}Driver is going ${Math.round(speedAtStartMph)} mph in a ${speedLimitAtStartMph} mph zone. Use their name in the shame if you know it.`);
      },
      SYSTEM_SPEEDING_SHAME_CLOCK,
    );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSpeedMph, speedLimitMph, driveMode, travelMode]);

  // walking pace check — shame fires after 10 s sustained below SLOW_WALK_MPH, 60 s cooldown (#187)
  useEffect(() => {
    if (driveMode === 'none' || travelMode !== 'walking') {
      if (walkingPaceTimerRef.current) { clearTimeout(walkingPaceTimerRef.current); walkingPaceTimerRef.current = null; }
      return;
    }
    if (currentSpeedMph < SLOW_WALK_MPH) {
      if (!walkingPaceTimerRef.current) {
        walkingPaceTimerRef.current = setTimeout(() => {
          walkingPaceTimerRef.current = null;
          const now = Date.now();
          if (now - walkingPaceLastFiredRef.current >= 60_000) {
            walkingPaceLastFiredRef.current = now;
            fireEvent('walking_pace');
          }
        }, 10_000);
      }
    } else {
      if (walkingPaceTimerRef.current) { clearTimeout(walkingPaceTimerRef.current); walkingPaceTimerRef.current = null; }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSpeedMph, driveMode, travelMode]);

  // Wall-clock ETA countdown (#200) — decrements remainingSeconds by 1 every second
  // so the displayed countdown keeps ticking even when the GPS subscription pauses
  // (e.g. app backgrounded). GPS ticks override remainingSeconds with an authoritative
  // value via setRemainingSeconds(...), so the two stay naturally in sync.
  useEffect(() => {
    if (driveMode === 'none') return;
    // Mid-drive timer inventory (#cost-performance): ETA countdown 1s (here),
    // speed-limit poll 30s, hazards refresh 60s, idle-jab check 30s, chevron
    // animation frame loop. Each is behavior-gated and cleared on trip end;
    // they are deliberately NOT consolidated — cadences differ and several
    // have guard tests pinning their structure.
    etaCountdownRef.current = setInterval(() => {
      setRemainingSeconds((s) => tickCountdown(s));
    }, 1_000);
    return () => {
      if (etaCountdownRef.current) {
        clearInterval(etaCountdownRef.current);
        etaCountdownRef.current = null;
      }
    };
  }, [driveMode]);

  // hazard fetch (#43)
  useEffect(() => {
    if (!origin) return;
    let cancelled = false;
    const loadHazards = () => {
      fetchNearbyHazards(origin.latitude, origin.longitude)
        .then((raw) => {
          const now = Date.now();
          const ids = suppressedHazardIdsRef.current;
          const cells = suppressedHazardCellsRef.current;
          for (const [key, exp] of ids) if (now >= exp) ids.delete(key);
          for (const [key, exp] of cells) if (now >= exp) cells.delete(key);
          const h = raw.filter((hz) => !ids.has(hz.id) && !cells.has(cellKeyFor(hz.lat, hz.lon)));
          if (!cancelled) setHazards(h);
        })
        .catch(() => {});
    };
    loadHazards();
    const id = setInterval(loadHazards, 60_000);
    return () => { cancelled = true; clearInterval(id); };
  }, [origin]);

  // Live ETA refresh + faster-route watcher (#google-parity). Every ~2.5 min
  // of GPS driving, re-ask Google for the current position → destination with
  // live traffic: re-anchor the HUD's arrival clock/delay, and (single-stop
  // trips only — alternatives are incompatible with waypoints) surface an
  // alternative that saves ≥2 minutes. Never runs while a reroute is pending,
  // never overlaps itself, and installs NOTHING without driver consent.
  useEffect(() => {
    if (driveMode !== 'gps' || travelMode !== 'driving') {
      setTrafficDelaySeconds(0);
      setFasterOffer(null);
      fasterDeclinedRef.current.clear();
      prevEtaTrafficDelaySecondsRef.current = 0;
      return;
    }
    let cancelled = false;
    const refresh = async () => {
      if (cancelled || etaRefreshBusyRef.current || rerouteLockRef.current) return;
      const pos = carPosRef.current;
      const dest = destinationRef.current;
      if (!pos || !dest) return;
      etaRefreshBusyRef.current = true;
      try {
        const fresh = await fetchRoute(
          { lat: pos.latitude, lon: pos.longitude },
          { lat: dest.lat, lon: dest.lon },
          rageLevelRef.current,
          'driving',
          undefined,
          stopsRef.current.map((s) => ({ lat: s.lat, lon: s.lon })),
        );
        // World may have changed during the await: trip ended, destination
        // swapped, or a reroute took the lock — a stale refresh must not
        // touch the HUD or offer anything.
        if (cancelled || rerouteLockRef.current || destinationRef.current !== dest) return;
        setRemainingSeconds(fresh.durationSeconds);
        const newDelaySeconds = Math.max(
          0,
          fresh.durationSeconds - (fresh.staticDurationSeconds ?? fresh.durationSeconds),
        );
        setTrafficDelaySeconds(newDelaySeconds);
        // Traffic-delay quip: fire when this tick's delay is ≥5 min worse
        // than the delay at the previous tick (or the route seed). Baseline is
        // always advanced after every tick so four consecutive 4-min increases
        // never accumulate into a quip. fireEventRef handles characterHint +
        // kid-safe; speak() silently no-ops when voice is muted.
        const TRAFFIC_QUIP_THRESHOLD_S = 300; // 5 min
        if (newDelaySeconds - prevEtaTrafficDelaySecondsRef.current >= TRAFFIC_QUIP_THRESHOLD_S) {
          const delayMin = Math.round(newDelaySeconds / 60);
          fireEventRef.current(
            'road_rage_traffic',
            `Traffic is adding about ${delayMin} minute${delayMin === 1 ? '' : 's'} to the trip right now.`,
          );
        }
        // Always update the baseline so the next tick compares against the
        // most recently observed delay, not the last quip level.
        prevEtaTrafficDelaySecondsRef.current = newDelaySeconds;
        // Faster-route hunt — skipped when an offer is already showing.
        if (!fasterOfferRef.current && stopsRef.current.length === 0) {
          // Gen captured (not bumped) pre-fetch: any explicit route fetch
          // started meanwhile invalidates this passive refresh, never vice versa.
          const _etaAltGen = altsFetchGenRef.current;
          const _etaAltAbort = new AbortController();
          const _etaAltTimeout = setTimeout(() => _etaAltAbort.abort(), 10_000);
          const alts = await fetchRouteAlternatives(
            { lat: pos.latitude, lon: pos.longitude },
            { lat: dest.lat, lon: dest.lon },
            rageLevelRef.current,
            'driving',
            _etaAltAbort.signal,
          ).finally(() => clearTimeout(_etaAltTimeout));
          if (cancelled || rerouteLockRef.current || destinationRef.current !== dest) return;
          const current = routeRef.current;
          // Install the fresh, traffic-sorted alternatives so the route tabs
          // (FASTEST time badge included) re-render with current ETAs instead
          // of the ones fetched at trip start (#607). Selection follows the
          // driver's current route by identity so replacing the array never
          // silently switches what they're driving — auto-switching stays a
          // separate, consented flow (faster-route offer).
          if (alts.length > 1 && _etaAltGen === altsFetchGenRef.current) {
            // Clamp first so a shrunk alternatives array can never leave the
            // selection on a tab that no longer exists, then follow the
            // driver's current route by identity when it's still present.
            setRouteAlternatives(alts); setSelectedRouteIdx((i) => clampRouteIdx(i, alts.length));
            const curIdx = alts.findIndex((a) => a.summary && a.summary === current?.summary);
            // Follow the current route by identity when present; otherwise
            // clamp the previous index so it can never point past the end of
            // (or at a different route in) the replacement array.
            setSelectedRouteIdx((i) => (curIdx >= 0 ? curIdx : clampRouteIdx(i, alts.length)));
            if (curIdx >= 0) {
              // The single-route refresh is Google's traffic-optimal route,
              // which may not be the route the driver is currently on.
              setRemainingSeconds(alts[curIdx].durationSeconds);
            }
          }
          // Decision logic lives in lib/fasterRoute.ts (unit-tested): offer
          // fires when the re-fetch shows the current route is no longer
          // fastest by a meaningful margin. Eligibility is decided from the
          // selection as it stood BEFORE this tick touched it — the ref still
          // holds the pre-render index, and the setSelectedRouteIdx calls
          // above haven't rendered yet.
          const preRefreshIdx = selectedRouteIdxRef.current;
          const offer = evaluateFasterRoute(
            alts,
            current?.summary,
            fresh.durationSeconds,
            fasterDeclinedRef.current,
          );
          if (offer) {
            if (shouldAutoSwitchFasterRoute(preRefreshIdx)) {
              // Driver is on the FASTEST tab — their one stated preference is
              // speed, so install the new fastest route automatically (#608)
              // and tell them why. Same full reset as a reroute.
              fasterDeclinedRef.current.add(offer.route.summary ?? '');
              installFasterRouteRef.current(offer, fasterRouteAutoSwitchPrompt(offer));
              // Reconcile the tab selection with the route we just installed —
              // otherwise the HUD highlights the demoted route while the
              // driver is actually navigating the new fastest one.
              const installedIdx = alts.findIndex((a) => a.summary && a.summary === offer.route.summary);
              if (installedIdx >= 0) setSelectedRouteIdx(installedIdx);
            } else {
              // Driver deliberately picked NO TOLLS / HWY FREE — never
              // override that silently; surface the consent banner instead.
              setFasterOffer(offer);
              // Deterministic nav voice — never the AI quip endpoint.
              speak(fasterRoutePrompt(offer), 'nav');
            }
          }
        }
      } catch {
        // Network hiccup — keep the locally decremented ETA until next tick.
      } finally {
        etaRefreshBusyRef.current = false;
      }
    };
    const id = setInterval(refresh, 150_000);
    return () => { cancelled = true; clearInterval(id); setFasterOffer(null); };
  }, [driveMode, travelMode]);

  // Seed the HUD traffic-delay badge from the active route the moment a
  // driving trip starts or a reroute installs a new route — otherwise the
  // "+N min" delay stays hidden until the first 2.5-min ETA refresh tick.
  // Also seeds prevEtaTrafficDelaySecondsRef so the first ETA refresh compares
  // against the route's built-in delay, not zero (#heavy-traffic).
  useEffect(() => {
    if (driveMode !== 'gps' || travelMode !== 'driving' || !route) return;
    const seeded = Math.max(0, route.durationSeconds - (route.staticDurationSeconds ?? route.durationSeconds));
    setTrafficDelaySeconds(seeded);
    prevEtaTrafficDelaySecondsRef.current = seeded;
  }, [route, driveMode, travelMode]);

  // Install a faster route mid-drive — shared by the automatic switch (driver
  // on FASTEST, #608) and the consent SWITCH button. Installs like a reroute:
  // full callout-state reset, deterministic spoken line.
  const installFasterRoute = useCallback((offer: FasterRouteOffer, spokenLine: string) => {
    if (rerouteLockRef.current || driveModeRef.current !== 'gps') return; // reroute won the race — its route is fresher
    setRoute(offer.route);
    // Keep the route tabs in lockstep with the installed route: without this,
    // the earlier identity-follow setSelectedRouteIdx(curIdx) from the same
    // refresh tick would leave the OLD route highlighted while nav/ETA/speech
    // are for the new one — and would flip later refreshes into non-FASTEST
    // consent behavior for a FASTEST-tab driver. Ref synced in the same tick
    // (#render-lagged-refs) so the rest of this refresh reads the new index.
    const newIdx = fasterRouteSelectedIdx(routeAlternativesRef.current, offer.route);
    setSelectedRouteIdx(newIdx);
    selectedRouteIdxRef.current = newIdx;
    const switchState = fasterRouteSwitchState(offer.route);
    setNextStepIdx(switchState.nextStepIdx);
    setRemainingSeconds(switchState.remainingSeconds);
    setRemainingMeters(switchState.remainingMeters);
    stepPreviewFiredRef.current = new Set();
    stepMinDistRef.current.clear();
    laneGuidanceFiredRef.current.clear();
    laneWarnedStepRef.current = -1;
    offRouteCountRef.current = 0;
    prevOffMetersRef.current = null;
    speak(spokenLine, 'nav');
  }, [speak]);
  installFasterRouteRef.current = installFasterRoute;

  // Driver accepted the faster route (#google-parity).
  const acceptFasterRoute = useCallback(() => {
    const offer = fasterOfferRef.current;
    if (!offer) return;
    setFasterOffer(null);
    fasterDeclinedRef.current.add(offer.route.summary ?? '');
    installFasterRoute(offer, `Switching to ${offer.route.summary}. Nice choice.`);
  }, [installFasterRoute]);

  const declineFasterRoute = useCallback(() => {
    const offer = fasterOfferRef.current;
    if (offer) fasterDeclinedRef.current.add(offer.route.summary ?? '');
    setFasterOffer(null);
  }, []);

  // locate user on mount
  useEffect(() => {
    (async () => {
      try {
        if (Platform.OS === 'web') {
          // Set NYC midtown immediately so routing works without waiting for GPS
          setOrigin({ latitude: 40.7589, longitude: -73.9851 });
          // Then override with real GPS position if available
          navigator.geolocation?.getCurrentPosition(
            (pos) =>
              setOrigin({
                latitude: pos.coords.latitude,
                longitude: pos.coords.longitude,
              }),
            () => {/* keep the fallback */},
            { timeout: 5000 },
          );
          return;
        }
        const perm = await Location.requestForegroundPermissionsAsync();
        if (!perm.granted) {
          fireEvent('geolocation_denied', undefined, { guaranteed: true });
          return;
        }
        const loc = await Location.getCurrentPositionAsync({});
        setOrigin({ latitude: loc.coords.latitude, longitude: loc.coords.longitude });
      } catch {
        fireEvent('geolocation_denied', undefined, { guaranteed: true });
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Intro timers, held in refs so any interrupt source can cancel them. */
  const introDiveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const introDiveCompleteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /**
   * Settle the intro after an interrupt: hide the overlay, cancel the pending
   * dive, and — if the camera already jumped to the high-altitude start —
   * bring it straight to the ordinary final framing. Shared by tap-skip and
   * the async reduce-motion check (which can resolve AFTER GPS has already
   * started the intro; without this the driver would be stranded at the
   * high-altitude view, since the auto-zoom effect never re-runs).
   */
  const settleIntro = useCallback((durationMs: number) => {
    introSkippedRef.current = true;
    introActiveRef.current = false;
    setIntroActive(false);
    interruptIntro(
      {
        clearDiveTimer: () => {
          if (introDiveTimerRef.current) {
            clearTimeout(introDiveTimerRef.current);
            introDiveTimerRef.current = null;
          }
          if (introDiveCompleteTimerRef.current) {
            clearTimeout(introDiveCompleteTimerRef.current);
            introDiveCompleteTimerRef.current = null;
          }
          introCameraControllingRef.current = false;
        },
        hasZoomed: hasZoomedToLocationRef.current,
        origin: originRef.current,
        animateCamera: (cfg, opts) => mapRef.current?.animateCamera(cfg, opts),
      },
      durationMs,
    );
  }, []);
  settleIntroRef.current = settleIntro;

  // A route preview always wins over the decorative cold-start dive. Every
  // fit call invokes this synchronously before issuing fitToCoordinates.
  interruptIntroForRouteFitRef.current = () => {
    interruptIntroForRouteFit({
      isIntroControllingCamera: () =>
        introActiveRef.current || introCameraControllingRef.current,
      interruptIntro: () => settleIntroRef.current(0),
    });
  };

  // Respect the OS reduce-motion setting: kill the cinematic intro. The
  // overlay may flash for a frame or two — it matches the OS splash
  // background exactly, so it reads as the splash lingering briefly.
  useEffect(() => {
    if (!introActiveRef.current) return;
    let cancelled = false;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((reduce) => {
        if (!cancelled && reduce) settleIntro(0);
      })
      .catch(() => {});
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * Overlay done. 'finished': fade completed in sync with the dive (which may
   * still be gliding to street level — that IS the reveal); just unmount.
   * 'skipped' / 'timeout': interrupt — cancel any pending dive and, if the
   * camera already jumped to altitude, bring it straight to normal framing.
   */
  const handleIntroDone = useCallback((reason: IntroDoneReason) => {
    if (reason === 'finished') {
      introActiveRef.current = false;
      setIntroActive(false);
    } else {
      settleIntro(300);
    }
  }, [settleIntro]);

  // Auto-zoom to user's current location the first time GPS resolves (#zoom).
  // On the first cold start this becomes the cinematic reveal: jump instantly
  // to a high-altitude view over the driver (hidden behind the opaque splash
  // overlay), then dive down to street level as the overlay fades out. The
  // reveal never delays time-to-interactive — if GPS resolves after the
  // overlay is already gone, the ordinary auto-zoom path runs instead.
  useEffect(() => {
    if (!origin || hasZoomedToLocationRef.current) return;
    hasZoomedToLocationRef.current = true;
    if (introZoomMode(introActiveRef.current, introSkippedRef.current) === 'cinematic') {
      // Camera jump happens while the overlay is still FULLY OPAQUE — the
      // overlay only starts fading when the dive begins (introDiveStarted).
      introCameraControllingRef.current = true;
      mapRef.current?.animateCamera({ center: origin, ...INTRO_START_CAMERA }, { duration: 0 });
      introDiveTimerRef.current = setTimeout(() => {
        introDiveTimerRef.current = null;
        if (introSkippedRef.current) return;
        setIntroDiveStarted(true);
        mapRef.current?.animateCamera({ center: origin, ...INTRO_END_CAMERA }, { duration: INTRO_DIVE_MS });
        introDiveCompleteTimerRef.current = setTimeout(() => {
          introDiveCompleteTimerRef.current = null;
          introCameraControllingRef.current = false;
        }, INTRO_DIVE_MS);
      }, INTRO_DIVE_DELAY_MS);
      return () => {
        if (introDiveTimerRef.current) {
          clearTimeout(introDiveTimerRef.current);
          introDiveTimerRef.current = null;
        }
        if (introDiveCompleteTimerRef.current) {
          clearTimeout(introDiveCompleteTimerRef.current);
          introDiveCompleteTimerRef.current = null;
        }
        introCameraControllingRef.current = false;
      };
    }
    const t = setTimeout(() => {
      mapRef.current?.animateCamera({ center: origin, zoom: 15, altitude: 1600 }, { duration: 1200 });
    }, 400);
    return () => clearTimeout(t);
  }, [origin]);

  /**
   * Fire Foursquare venue-detail enrichment for a batch of places.
   * Results are written back into the `results` state as they resolve.
   * Stale batches (from a previous search) are silently discarded.
   */
  const enrichWithVenueDetails = useCallback((places: GeoPlace[], searchId: number) => {
    places.forEach((place) => {
      fetchVenueDetails(place.shortName, place.lat, place.lon)
        .then((details) => {
          if (venueSearchIdRef.current !== searchId) return; // stale batch
          if (details.rating === null && details.priceLevel === null && details.openNow === null && details.tel === null && details.website === null && details.photoUrl === null) return;
          const enrich = <T extends { lat: number; lon: number }>(p: T): T =>
            p.lat === place.lat && p.lon === place.lon
              ? { ...p, rating: details.rating, priceLevel: details.priceLevel, openNow: details.openNow, tel: details.tel, website: details.website, photoUrl: details.photoUrl }
              : p;
          setResults((prev) => prev.map(enrich));
          // Keep the profile card in sync if this venue is currently selected
          setProfilePlace((prev) => (prev ? enrich(prev) : prev));
        })
        .catch(() => {});
    });
  }, []);

  // Destination preview (Google-style step 1) — when the driver taps a result,
  // fly the camera to the place and fetch a quick drive-time estimate so the
  // profile card can show "X min drive" before they commit to Directions.
  useEffect(() => {
    if (!profilePlace || driveMode !== 'none') {
      setPreviewEtaSeconds(undefined);
      return;
    }
    mapRef.current?.animateCamera(
      { center: { latitude: profilePlace.lat, longitude: profilePlace.lon }, zoom: 16, altitude: 800 },
      { duration: 600 },
    );
    if (!origin) { setPreviewEtaSeconds(undefined); return; }
    let cancelled = false;
    setPreviewEtaSeconds(null); // loading
    fetchRoute(
      { lat: origin.latitude, lon: origin.longitude },
      { lat: profilePlace.lat, lon: profilePlace.lon },
      rageLevel,
      travelMode,
    )
      .then((r) => { if (!cancelled) setPreviewEtaSeconds(r.durationSeconds); })
      .catch(() => { if (!cancelled) setPreviewEtaSeconds(undefined); });
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profilePlace?.lat, profilePlace?.lon, origin, driveMode, travelMode]);

  // Per-mode ETAs (Google-style route overview) — when a destination is set,
  // fetch the OTHER travel mode's duration in the background so the DRIVE/WALK
  // toggle can show both times side by side. Skipped mid-drive and for
  // multi-stop trips (stops make the other-mode time meaningless).
  useEffect(() => {
    if (route && stops.length === 0) {
      setModeEtas((prev) => ({ ...prev, [travelMode]: route.durationSeconds }));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route, travelMode, stops.length]);
  useEffect(() => {
    setModeEtas({});
    if (!destination || !origin || driveMode !== 'none' || stops.length > 0) return;
    // Fetch every OTHER mode's ETA in the background so all four toggle
    // buttons show times side by side (transit may 502 — silently skipped).
    const others = (['driving', 'walking', 'bicycling', 'transit'] as const)
      .filter((m) => m !== travelMode);
    let cancelled = false;
    for (const other of others) {
      fetchRoute(
        { lat: origin.latitude, lon: origin.longitude },
        { lat: destination.lat, lon: destination.lon },
        rageLevel,
        other,
      )
        .then((r) => { if (!cancelled) setModeEtas((prev) => ({ ...prev, [other]: r.durationSeconds })); })
        .catch(() => {});
    }
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [destination?.lat, destination?.lon, stops.length]);

  // Generation token guarding refetchRouteWithStops — a stale response (from a
  // rapid add/remove sequence, a destination change, or a trip start while the
  // request was in flight) must never overwrite the newest route.
  const stopsRouteGenRef = useRef(0);

  /**
   * Re-fetch the route for the current trip with a given set of intermediate
   * stops. Alternatives are unavailable on multi-stop trips (Google API
   * limitation), so the tabs collapse to the single stop-routed option.
   */
  const refetchRouteWithStops = useCallback(async (newStops: GeoPlace[]) => {
    if (!origin || !destination) return;
    const gen = ++stopsRouteGenRef.current;
    const forDestination = destination;
    setRouting(true);
    const routeAbortCtrl = new AbortController();
    const routeAbortTimer = setTimeout(() => routeAbortCtrl.abort(), 10_000);
    try {
      const r = await fetchRoute(
        { lat: origin.latitude, lon: origin.longitude },
        { lat: destination.lat, lon: destination.lon },
        rageLevel,
        travelMode,
        routeAbortCtrl.signal,
        newStops.map((s) => ({ lat: s.lat, lon: s.lon })),
      );
      // Stale guard: a newer stop edit superseded us, the destination changed,
      // or the driver already started (or ended) a trip while we were fetching.
      if (
        gen !== stopsRouteGenRef.current ||
        destinationRef.current !== forDestination ||
        driveModeRef.current !== 'none'
      ) return;
      setRoute(r);
      setSelectedRouteIdx(0);
      setRouteAlternatives([r]);
      setRemainingSeconds(r.durationSeconds);
      setRemainingMeters(r.distanceMeters);
      setNextStepIdx(0);
      if (newStops.length === 0) {
        // Back to a simple A→B trip — restore the alternatives tabs.
        setLoadingAlternatives(true);
        const _stopAltGen = ++altsFetchGenRef.current;
        const _stopAltAbort = new AbortController();
        const _stopAltTimeout = setTimeout(() => _stopAltAbort.abort(), 10_000);
        fetchRouteAlternatives(
          { lat: origin.latitude, lon: origin.longitude },
          { lat: destination.lat, lon: destination.lon },
          rageLevel,
          travelMode,
          _stopAltAbort.signal,
        ).then((alts) => { if (alts.length > 1) { setRouteAlternatives(alts); setSelectedRouteIdx((i) => clampRouteIdx(i, alts.length)); } }).catch(() => { if (_stopAltGen === altsFetchGenRef.current) setLoadingAlternatives(false); }).finally(() => { clearTimeout(_stopAltTimeout); if (_stopAltGen === altsFetchGenRef.current) setLoadingAlternatives(false); });
      }
      setTimeout(() => {
        if (gen !== stopsRouteGenRef.current) return;
        interruptIntroForRouteFitRef.current();
        markProgrammaticCameraMove();
        mapRef.current?.fitToCoordinates(r.coords, {
          edgePadding: { top: 120, bottom: 260, left: 60, right: 60 },
          animated: true,
        });
      }, 200);
    } catch {
      setRouting(false);
      if (gen === stopsRouteGenRef.current && destinationRef.current === forDestination) {
        fireEvent('no_route_found', 'Adding a stop broke the route. Routing failed.', { guaranteed: true });
      }
    } finally {
      clearTimeout(routeAbortTimer);
      setRouting(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [origin, destination, rageLevel, travelMode]);

  /** Driver picked a place in the Add Stop modal — append it and re-route. */
  const handleAddStop = useCallback((place: GeoPlace) => {
    setShowAddStop(false);
    const newStops = [...stops, place];
    setStops(newStops);
    speakAiLine(
      'stop_added',
      `The driver just added a stop at ${place.shortName} on the way to ${destination?.shortName ?? 'their destination'}. React briefly.`,
      `Fine, we're stopping at ${place.shortName}.`,
    );
    refetchRouteWithStops(newStops);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stops, destination, refetchRouteWithStops, speakAiLine]);

  // ── Search along route (#power-features): "gas / coffee / food / EV on the
  // way" mid-drive. Results come from Places searchAlongRoute with the active
  // route as the corridor; each shows the true added detour versus the current
  // route. Picking one inserts it through the existing stops flow (which
  // already handles the reroute lock and no-alternatives-with-stops).
  const [showAlongRoute, setShowAlongRoute] = useState(false);
  const [alongResults, setAlongResults] = useState<AlongRouteResult[] | null>(null);
  const [alongLoading, setAlongLoading] = useState(false);
  const [alongLabel, setAlongLabel] = useState('');
  const alongGenRef = useRef(0);

  const runAlongSearch = useCallback((label: string, searchQuery: string) => {
    const pos = carPosRef.current ?? originRef.current;
    const r = routeRef.current;
    if (!pos || !r) return;
    const gen = ++alongGenRef.current;
    setAlongLabel(label);
    setAlongLoading(true);
    setAlongResults(null);
    // Search only the REMAINING corridor: drop everything behind the driver so
    // results are never "3 miles back the way you came" (#power-features).
    let nearestIdx = 0;
    let nearestDist = Infinity;
    for (let i = 0; i < r.coords.length; i++) {
      const d = haversineMeters(pos, r.coords[i]!);
      if (d < nearestDist) { nearestDist = d; nearestIdx = i; }
    }
    const remaining = r.coords.slice(nearestIdx);
    const corridor = remaining.length >= 2 ? remaining : r.coords;
    searchAlongRoute(searchQuery, { lat: pos.latitude, lon: pos.longitude }, corridor)
      .then((results) => {
        // Reroute / added stop / new destination swaps the route object — a
        // response searched against the old corridor must not be adopted.
        if (alongGenRef.current !== gen || driveModeRef.current === 'none' || routeRef.current !== r) return;
        setAlongResults(results);
      })
      .catch(() => {
        if (alongGenRef.current !== gen) return;
        setAlongResults([]); // explicit empty — the overlay says "nothing found"
      })
      .finally(() => {
        if (alongGenRef.current === gen) setAlongLoading(false);
      });
  }, []);

  const closeAlongRoute = useCallback(() => {
    alongGenRef.current++; // in-flight responses land in the void
    setShowAlongRoute(false);
    setAlongResults(null);
    setAlongLoading(false);
    setAlongLabel('');
  }, []);

  // Trip over → panel gone (a ghost overlay after arrival is worse than useless).
  useEffect(() => {
    if (driveMode === 'none') closeAlongRoute();
  }, [driveMode, closeAlongRoute]);

  const handlePickAlongResult = useCallback((res: AlongRouteResult) => {
    closeAlongRoute();
    handleAddStop({
      shortName: res.displayName,
      displayName: res.address || res.displayName,
      lat: res.lat,
      lon: res.lon,
    } as GeoPlace);
  }, [closeAlongRoute, handleAddStop]);

  /** Remove a stop chip — re-routes without it. */
  const handleRemoveStop = useCallback((idx: number) => {
    const newStops = stops.filter((_, i) => i !== idx);
    setStops(newStops);
    refetchRouteWithStops(newStops);
  }, [stops, refetchRouteWithStops]);

  // search debounce — Places Autocomplete (New) with session tokens
  // (#google-parity): one token per typing session, consumed by the Place
  // Details call when the driver picks a suggestion. Falls back to legacy
  // text search when autocomplete is unavailable.
  const onQueryChange = (text: string) => {
    setQuery(text);
    setProfilePlace(null); // dismiss card when the driver types a new search
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (text.trim().length < 2) {
      setResults([]);
      // Typing session cancelled — discard the token so an unrelated later
      // search doesn't bill against (or corrupt) this session.
      placesSessionTokenRef.current = null;
      return;
    }
    setSearchRadiusDeg(1.5); // reset radius on new search
    const searchId = ++venueSearchIdRef.current;
    debounceRef.current = setTimeout(async () => {
      setSearching(true);
      try {
        // Reuse the session token across keystrokes — re-issuing per keystroke
        // is exactly what makes autocomplete expensive.
        if (!placesSessionTokenRef.current) placesSessionTokenRef.current = newPlacesSessionToken();
        const suggestions = await autocompletePlaces(
          text.trim(),
          origin ? { lat: origin.latitude, lon: origin.longitude } : undefined,
          placesSessionTokenRef.current,
        );
        if (searchId !== venueSearchIdRef.current) return; // stale keystroke
        if (suggestions.length > 0) {
          // Coordinates arrive at pick time via placeDetails — lat/lon 0 marks
          // an unresolved suggestion (guarded everywhere a position is used).
          setResults(suggestions.map((s) => ({
            displayName: s.secondaryText ? `${s.mainText} — ${s.secondaryText}` : s.mainText,
            shortName: s.mainText,
            address: s.secondaryText,
            lat: 0,
            lon: 0,
            placeId: s.placeId,
            type: s.types.includes('fast_food_restaurant') ? 'fast_food' : s.types[0],
          })));
          return;
        }
        // No suggestions — legacy text search still catches odd queries.
        const places = await geocode(
          text.trim(),
          origin ? { lat: origin.latitude, lon: origin.longitude } : undefined,
          15,
        );
        if (searchId !== venueSearchIdRef.current) return;
        setResults(places);
        enrichWithVenueDetails(places, searchId);
      } catch {
        // Autocomplete down — legacy path keeps search alive.
        try {
          const places = await geocode(
            text.trim(),
            origin ? { lat: origin.latitude, lon: origin.longitude } : undefined,
            15,
          );
          if (searchId !== venueSearchIdRef.current) return;
          setResults(places);
          enrichWithVenueDetails(places, searchId);
        } catch {
          if (searchId === venueSearchIdRef.current) setResults([]);
        }
      } finally {
        setSearching(false);
      }
    }, 250);
  };

  /** Resolve an autocomplete suggestion to exact coordinates before use
   *  (#google-parity). Consumes the session token; no-op for already-resolved
   *  places. Returns null when details fail (caller shows nothing worse than
   *  a silent miss — the row stays tappable to retry). */
  const resolveSuggestion = useCallback(async (r: GeoPlace): Promise<GeoPlace | null> => {
    if (!r.placeId || r.lat !== 0 || r.lon !== 0) return r;
    try {
      const token = placesSessionTokenRef.current ?? undefined;
      placesSessionTokenRef.current = null; // details consumes the session
      const resolved = await placeDetails(r.placeId, token);
      // Keep the suggestion's richer type when details returns a generic one.
      return { ...resolved, type: resolved.type === 'place' && r.type ? r.type : resolved.type };
    } catch {
      return null;
    }
  }, []);

  /** Load more results by widening the bbox radius. */
  const handleLoadMore = async () => {
    if (!query || loadingMore) return;
    setLoadingMore(true);
    const nextRadius = searchRadiusDeg >= 3.0 ? 6.0 : 3.0;
    const searchId = ++venueSearchIdRef.current;
    try {
      const more = await geocode(
        query.trim(),
        origin ? { lat: origin.latitude, lon: origin.longitude } : undefined,
        15,
        nextRadius,
      );
      // Deduplicate by rounded lat/lon
      const seen = new Set(results.map((r) => `${r.lat.toFixed(3)},${r.lon.toFixed(3)}`));
      const fresh = more.filter((r) => !seen.has(`${r.lat.toFixed(3)},${r.lon.toFixed(3)}`));
      setResults((prev) => [...prev, ...fresh]);
      enrichWithVenueDetails(fresh, searchId);
      setSearchRadiusDeg(nextRadius);
    } catch { /* silent */ }
    finally { setLoadingMore(false); }
  };

  const pickDestination = async (place: GeoPlace, modeOverride?: TravelMode) => {
    Keyboard.dismiss(); // destination chosen — the keyboard's job is done (#keyboard-tap)
    // Explicit mode from the place card wins over (possibly stale) state.
    const routeMode = modeOverride ?? travelMode;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    setResults([]);

    // If we were waiting to set home/work, save it instead of routing
    if (pendingSaveSlot) {
      const slot = pendingSaveSlot;
      setPendingSaveSlot(null);
      setQuery('');
      if (slot === 'home') {
        await saveHome(place);
        setSaved((s) => ({ ...s, home: place }));
        speakAiLine(
          'home_saved',
          `The driver just saved "${place.shortName}" as their Home location.`,
          `Home set to ${place.shortName}.`,
        );
      } else {
        await saveWork(place);
        setSaved((s) => ({ ...s, work: place }));
        speakAiLine(
          'work_saved',
          `The driver just saved "${place.shortName}" as their Work location.`,
          'Work location saved.',
        );
      }
      return;
    }

    setQuery(place.shortName);
    setDestination(place);
    setStops([]); // new destination = fresh trip, no leftover stops
    if (!origin) {
      fireEvent('geolocation_denied', undefined, { guaranteed: true });
      return;
    }
    setRouting(true);
    setRoute(null);
    const routeAbortCtrl = new AbortController();
    const routeAbortTimer = setTimeout(() => routeAbortCtrl.abort(), 10_000);
    try {
      const r = await fetchRoute(
        { lat: origin.latitude, lon: origin.longitude },
        { lat: place.lat, lon: place.lon },
        rageLevel,
        routeMode,
        routeAbortCtrl.signal,
      );
      // Preview may have been dismissed while routing (#route-preview-back)
      if (destinationRef.current !== place) return;
      setRoute(r);
      setSelectedRouteIdx(0);
      setRouteAlternatives([r]);
      setRemainingSeconds(r.durationSeconds);
      setRemainingMeters(r.distanceMeters);
      // load alternatives in background (#39)
      setLoadingAlternatives(true);
      const _pickAltGen = ++altsFetchGenRef.current;
      const _pickAltAbort = new AbortController();
      const _pickAltTimeout = setTimeout(() => _pickAltAbort.abort(), 10_000);
      fetchRouteAlternatives(
        { lat: origin.latitude, lon: origin.longitude },
        { lat: place.lat, lon: place.lon },
        rageLevel,
        routeMode,
        _pickAltAbort.signal,
      ).then((alts) => {
        if (alts.length > 1 && _pickAltGen === altsFetchGenRef.current) { setRouteAlternatives(alts); setSelectedRouteIdx((i) => clampRouteIdx(i, alts.length)); }
      }).catch(() => { if (_pickAltGen === altsFetchGenRef.current) setLoadingAlternatives(false); }).finally(() => { clearTimeout(_pickAltTimeout); if (_pickAltGen === altsFetchGenRef.current) setLoadingAlternatives(false); });
      // Storage-fresh snapshot for the "back again?" check (#559): the React
      // `saved` state refreshes asynchronously after each addRecent, so a
      // same-session re-pick could still see the pre-trip snapshot. Read it
      // BEFORE addRecent stamps visitedAt=today, or a genuine yesterday visit
      // would be overwritten and the callout could never fire.
      const freshSaved = await loadSavedPlaces().catch(() => saved);
      // Destination may have changed while the snapshot loaded (#route-preview-back)
      if (destinationRef.current !== place) return;
      // save to recents (fire and forget)
      addRecent(place).then(() =>
        loadSavedPlaces().then(setSaved).catch(() => {}),
      ).catch(() => {});
      // Cancel any stale revisit timer and bump the generation counter unconditionally
      // so that a pending retry for the previous destination (A) cannot fire after the
      // driver picks a new destination (B) — even when B takes the visitedYesterday path.
      if (revisitTimerRef.current) { clearTimeout(revisitTimerRef.current); revisitTimerRef.current = null; }
      const revisitGen = ++revisitGenRef.current;

      // "back again?" — if savedPlaces shows they were here yesterday, call it out immediately.
      // Otherwise fall through to Rager Remembers for the broader 7-day tripHistory check.
      if (visitedYesterday(place, freshSaved)) {
        // #604: this fast path must go through the same delayed + busy-guarded
        // scheduler as the 7-day path — a direct fireEvent here raced the
        // route-found announcement on slow connections and talked over it.
        revisitTimerRef.current = scheduleGuardedRevisitQuip(
          `Back again? The driver was just at ${place.shortName} yesterday. Greet them with sarcastic recognition.`,
          (ctx) => fireEvent('destination_revisit', ctx),
          {
            isBusy: () => navSpeakBusyRef.current || voiceTurnBusyRef.current || avatarActiveRef.current,
            shouldAbort: () => revisitGenRef.current !== revisitGen,
          },
        );
      } else {
        // Rager remembers (#46): check if driver visited this place in last 7 days.
        // The generation was already bumped above; pass shouldAbort so the retry loop
        // aborts if the driver picks yet another destination while retrying.
        scheduleRevisitInsult(place.shortName, (ctx) => fireEvent('destination_revisit', ctx), {
          driverName: driverName || undefined,
          isBusy: () => navSpeakBusyRef.current || voiceTurnBusyRef.current || avatarActiveRef.current,
          shouldAbort: () => revisitGenRef.current !== revisitGen,
        })
          .then((id) => {
            if (revisitGenRef.current !== revisitGen) {
              // Destination changed or trip was cancelled while the lookup was in flight — discard.
              if (id !== null) clearTimeout(id);
              return;
            }
            revisitTimerRef.current = id;
          })
          .catch(() => {});
      }
      const ctx = `Destination: ${place.shortName}. Distance ${formatDistance(r.distanceMeters)}, about ${formatDuration(r.durationSeconds)}.${r.tollText ? ` This route has tolls — about ${r.tollText}. Mention the real toll price.` : ''}`;
      // special callouts for home/work
      const goingHome = saved.home?.shortName === place.shortName;
      const goingWork = saved.work?.shortName === place.shortName;
      if (goingHome) {
        fireEvent('route_found', `Going home. Distance ${formatDistance(r.distanceMeters)}, ${formatDuration(r.durationSeconds)}.`);
      } else if (goingWork) {
        fireEvent('route_found', `Going to work. ${formatDuration(r.durationSeconds)} of suffering ahead.`);
      } else {
        fireEvent(isFastFood(place) ? 'destination_fastfood' : 'route_found', ctx);
      }
      setTimeout(() => {
        interruptIntroForRouteFitRef.current();
        markProgrammaticCameraMove();
        mapRef.current?.fitToCoordinates(r.coords, {
          edgePadding: { top: 120, bottom: 260, left: 60, right: 60 },
          animated: true,
        });
      }, 300);
    } catch (err) {
      // Be explicit about WHY — transit simply doesn't exist in many areas,
      // and silently keeping the old driving route reads as "transit is
      // broken / just shows driving directions" (#no-transit-here).
      setRouting(false);
      if (routeMode === 'transit') {
        showAlert(
          'No transit routes here',
          'Google has no public transit directions for this area. Try driving or walking instead.',
        );
      } else if (routeMode === 'bicycling') {
        showAlert('No bike route found', 'No cycling directions are available for this trip.');
      }
      fireEvent(
        'no_route_found',
        `They tried to route to ${place.shortName} and it failed.`,
        { guaranteed: true },
      );
    } finally {
      clearTimeout(routeAbortTimer);
      setRouting(false);
    }
  };

  // ---------- drive modes ----------

  const gpsStartTokenRef = useRef<number>(0);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stopDrive = useCallback((arrivedAt?: string) => {
    gpsStartTokenRef.current += 1; // invalidate any in-flight watch start
    // Trip over — the resume snapshot must never outlive the trip (#bulletproofing).
    clearActiveTrip().catch(() => {});
    // Read via ref up-front so stopDrive always sees the live rage level,
    // not a value captured when this useCallback was last rebuilt.
    const currentRageLevel = rageLevelRef.current;
    // Auto-save parking spot: where the car sits when a DRIVING trip ends.
    // Captured before carPos is reset. Walking trips never overwrite the spot
    // (you can't park a car you walked away from).
    if (carPosRef.current && travelModeRef.current === 'driving' && driveStartTimeRef.current) {
      const spot: ParkingSpot = {
        latitude: carPosRef.current.latitude,
        longitude: carPosRef.current.longitude,
        savedAt: new Date().toISOString(),
        source: 'auto',
      };
      setParkingSpot(spot);
      saveParkingSpot(spot).catch(() => {});
    }
    // Capture the final position up-front (before carPos is reset below) for
    // the one-shot camera-layer refresh at the bottom of stopDrive (#1037).
    const finalPosForCameras = carPosRef.current;
    // Clear any visible poke toast so it never overlaps the Trip Report Card.
    if (pokeToastTimerRef.current) { clearTimeout(pokeToastTimerRef.current); pokeToastTimerRef.current = null; }
    setPokeToast(null);
    // GPS arrival and unmount cleanup bypass the END button's jerk-modal lock.
    // Always dismiss an in-progress report with the trip so it cannot outlive
    // navigation and leave a modal stuck over the idle map.
    setShowJerkModal(false);
    setDriveMode('none');
    // (#endtrip) quiet the lagged mirror now.
    driveModeRef.current = 'none';
    setCarPos(null);
    // reset cut-off detector so it starts fresh on the next trip
    prevSpeedMphRef.current = 0;
    lastCutOffRef.current = 0;
    prevEtaTrafficDelaySecondsRef.current = 0;

    // build trip report before resetting state (#45/#51)
    const elapsed = driveStartTimeRef.current
      ? Math.round((Date.now() - driveStartTimeRef.current) / 1000)
      : 0;
    driveStartTimeRef.current = 0;
    setRageScore((currentScore) => {
      setRemainingMeters((meters) => {
        setRemainingSeconds((secs) => {
          // Only show a report on actual arrival AND trip was at least 60s (#51)
          // Use refs so stopDrive always sees the current destination/route/rageLevel
          // regardless of when this useCallback was last re-created.
          const dest = destinationRef.current;
          const currentRoute = routeRef.current;
          if (arrivedAt && dest && elapsed >= 60) {
            const avgWalkingSpeedMph =
              travelModeRef.current === 'walking' && walkingSpeedCountRef.current > 0
                ? walkingSpeedSumRef.current / walkingSpeedCountRef.current
                : undefined;
            const isCleanRun_ = isCleanRun(
              currentScore,
              wrongTurnsRef.current,
              speedingEventsRef.current,
              travelModeRef.current,
              avgWalkingSpeedMph,
              badDayActivatedRef.current,
            );
            const trip: TripSummary = {
              id: `${Date.now()}`,
              date: new Date().toISOString(),
              destinationName: arrivedAt,
              distanceMeters: currentRoute?.distanceMeters ?? meters,
              durationSeconds: elapsed,
              rageScore: currentScore,
              rageLevel: currentRageLevel,
              wrongTurns: wrongTurnsRef.current,
              speedingEvents: speedingEventsRef.current,
              finalVerdict: getFinalVerdict(currentScore, currentRageLevel),
              cleanRun: isCleanRun_,
              lastRagerQuote: lastRagerQuoteRef.current || undefined,
              quotes: tripQuotesRef.current.length
                ? [...tripQuotesRef.current]
                : undefined,
              hadBadDay: badDayActivatedRef.current,
              travelMode: travelModeRef.current,
            };
            badDayActivatedRef.current = false;

            // Reset voice history so next trip starts clean, and flush any
            // turns not yet folded into long-term memory (#memory). Memory
            // update is fire-and-forget — swallowed errors must never
            // interrupt the trip-report display.
            voiceHistoryRef.current = [];
            flushCompanionMemory();

            // Road trip complete — the offline snapshot is no longer needed.
            clearOfflineRoute();

            saveTripSummary(trip)
              .then(() => {
                // Grudge level update (#46): clean trip decays by 1, bad trip recomputes
                if (currentScore < 20) {
                  // Read current grudge from ref to avoid stale closure
                  AsyncStorage.getItem('roadrage.grudge.v1').then((raw) => {
                    const cur = raw !== null ? Math.max(0, Math.min(5, parseInt(raw, 10) || 0)) : 0;
                    setGrudgeLevelRef.current(Math.max(0, cur - 1));
                  }).catch(() => {});
                } else {
                  computeGrudgeLevel().then(setGrudgeLevelRef.current).catch(() => {});
                }
                // Refresh mood note so next drive start can reference this trip (#77)
                loadMoodNoteInto(lastMoodNoteRef).catch(() => {});
              })
              .catch(() => {});
            setTripReport(trip);
            setShowTripReport(true);
          }
          return 0;
        });
        return 0;
      });
      return 0;
    });

    setNextStepIdx(0);
    setCurrentSpeedMph(0);
    setIsRecalculating(false);
    setRouteFoundFlash(false);
    if (routeFoundTimerRef.current) { clearTimeout(routeFoundTimerRef.current); routeFoundTimerRef.current = null; }
    setRageEvents([]);
    wrongTurnsRef.current = 0;
    speedingEventsRef.current = 0;
    speedingFiredRef.current = false;
    onRouteCountRef.current = 0;
    rerouteLockRef.current = false;
    rerouteRouteReadyRef.current = false;

    // ─── TRANSIENT-TOAST / DELAYED-QUIP TIMER CHECKLIST ──────────────────────
    // Every setTimeout/setInterval that can fire a toast, quip, or side-effect
    // AFTER the trip ends MUST be cancelled here.  When you add a new transient
    // toast or delayed quip (e.g. a "you just missed a turn" banner, a
    // post-stop shame quip, a hazard-clear notification), follow this pattern:
    //
    //   1. Declare `const myNewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);`
    //      near the other timer refs.
    //   2. Add the cancel block below (same pattern as the lines that follow).
    //   3. Also clear it in the cleanup return of the useEffect where you set it,
    //      so component unmount never leaks the timer either.
    //
    // Timers currently tracked here:
    //   • speedingTimerRef       — delayed speeding-shame quip
    //   • revisitTimerRef        — revisit-insult delay after destination change
    //   • walkingPaceTimerRef    — slow-walk shame quip after sustained low speed
    //   • pokeToastTimerRef      — auto-dismiss timer for the poke reaction toast
     //   • rerouteFailureToastTimerRef — muted reroute-failure warning dismissal
    //   • rerouteSafetyTimerRef  — reroute-safety window that blocks a second reroute
    // ─────────────────────────────────────────────────────────────────────────

    if (speedingTimerRef.current) { clearTimeout(speedingTimerRef.current); speedingTimerRef.current = null; }
    speedingLastFiredRef.current = 0;
    revisitGenRef.current++; // invalidate any in-flight async lookup (#376)
    if (revisitTimerRef.current) { clearTimeout(revisitTimerRef.current); revisitTimerRef.current = null; }
    arriveCountRef.current = 0;
    resetWalkingPaceForNextTrip(walkingPaceTimerRef, walkingPaceLastFiredRef, clearTimeout);
    // Dismiss the poke reaction toast so it never overlaps the Trip Report Card (#1354).
    if (pokeToastTimerRef.current) { clearTimeout(pokeToastTimerRef.current); pokeToastTimerRef.current = null; }
    setPokeToast(null);
    if (rerouteFailureToastTimerRef.current) {
      clearTimeout(rerouteFailureToastTimerRef.current);
      rerouteFailureToastTimerRef.current = null;
    }
    setRerouteFailureToast(false);
    offRouteCountRef.current = 0;
    prevOffMetersRef.current = null;
    // Trip over — a speculative reroute prefetch for it must never be adopted.
    reroutePrefetchGenRef.current++;
    reroutePrefetchRef.current = null;
    if (rerouteSafetyTimerRef.current) { clearTimeout(rerouteSafetyTimerRef.current); rerouteSafetyTimerRef.current = null; }
    if (simTimerRef.current) {
      clearInterval(simTimerRef.current);
      simTimerRef.current = null;
    }
    if (etaCountdownRef.current) {
      clearInterval(etaCountdownRef.current);
      etaCountdownRef.current = null;
    }
    if (idleTimerRef.current) {
      clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
    gpsSubRef.current?.remove();
    setNavOverview(false); navOverviewRef.current = false; // fresh trip starts at street view
    // Cut the nav voice off: stop the line currently playing and flush any
    // queued direction. Arrival/verdict quips fire fresh AFTER stopDrive via
    // their own calls, so they are unaffected by this flush (#endtrip).
    navSpeakGenRef.current += 1; // invalidate deferred device-TTS fallbacks
    activeNavPlayerRef.current?.stop();
    bumpPlaybackEpoch(); // cancel audio still WAITING in the serial queue
    try { Speech.stop(); } catch { /* device TTS not active */ }
    navPendingRef.current = '';
    navVerdictPendingRef.current = '';
    interruptedLineRef.current = '';
    // Drop any route quip deferred behind an active voice turn — the trip it
    // referred to is over, so the turn's finally-drain must find nothing (#623).
    pendingRouteQuipRef.current = '';
    laneWarnedStepRef.current = -1;
    laneIgnoreCountRef.current = 0;
    lastRerouteTimeRef.current = 0;
    prevEtaTrafficDelaySecondsRef.current = 0;
    pendingVoiceFeedbackRef.current = '';
    stepPreviewFiredRef.current.clear();
    stepMinDistRef.current.clear();
    laneGuidanceFiredRef.current.clear();
    rageThresholdsFiredRef.current.clear();
    jerkClusterWarnedRef.current.clear();
    hazardWarnedRef.current.clear();
    suppressedHazardIdsRef.current.clear(); // reset suppress list between trips (#580)
    suppressedHazardCellsRef.current.clear();
    // Cinematic fly-out: lift the chase camera back up to a flat overview as
    // the trip ends (mirror of the fly-down at trip start).
    mapRef.current?.animateCamera(
      {
        ...(finalPosForCameras ? { center: finalPosForCameras } : {}),
        pitch: 0,
        heading: 0,
        zoom: 15,
        altitude: 1600,
      },
      { duration: 900 },
    );
    // Tear down locked-phone navigation (#bg-nav) with the drive.
    gpsFixHandlerRef.current = null;
    setBackgroundLocationHandler(null);
    setBackgroundLocationErrorHandler(null);
    setBackgroundPlaybackAllowed(false);
    stopBackgroundLocation().catch(() => {});
    // Let the screen sleep again — the drive kept it awake (#screen-off-nav).
    keepAwakeWantedRef.current = false;
    deactivateKeepAwake('drive').catch(() => {});
    // Next trip's first idle slot is a conversation starter again (#proactive-convo)
    // and fires on the fast first-slot timer again (#fast-first-checkin).
    idleCheckInNextRef.current = true;
    firstIdleSlotRef.current = true;
    // A map tap just before trip end must not open a mic after it (#map-tap-talk).
    cancelPendingMapTap();
    gpsSubRef.current = null;
    // Clear route/destination so the directions panel collapses after stopping
    setRoute(null);
    setDestination(null);
    setRouteAlternatives([]);
    setStops([]);
    setModeEtas({});
    // Driver ended the trip deliberately — drop the offline road-trip snapshot
    // so it isn't offered again on next launch. (A mid-trip app kill keeps it.)
    clearOfflineRoute();
    // End bad day mode when the trip ends
    deactivateBadDayMode();
    // Refresh the camera layer once around the arrival point (#1037): pan
    // refetches are suppressed during a drive, so a long trip can end far
    // outside the last-fetched bbox and leave stale cameras on screen. One
    // fetch here (only when the final position left that bbox) keeps the
    // layer accurate with zero rate-limit risk.
    if (showCamerasRef.current && finalPosForCameras) {
      const last = lastCameraBboxRef.current;
      const outside =
        !last ||
        finalPosForCameras.latitude < last.minLat || finalPosForCameras.latitude > last.maxLat ||
        finalPosForCameras.longitude < last.minLon || finalPosForCameras.longitude > last.maxLon;
      if (outside) {
        // Same padded box the pan-refetch uses at its minimum span.
        const half = 0.05;
        const bbox = {
          minLat: finalPosForCameras.latitude - half,
          maxLat: finalPosForCameras.latitude + half,
          minLon: finalPosForCameras.longitude - half,
          maxLon: finalPosForCameras.longitude + half,
        };
        const seq = ++cameraFetchSeqRef.current;
        setCamerasLoading(true);
        fetchCameraReports(bbox).then((reports) => {
          if (seq === cameraFetchSeqRef.current) setDriverReports(reports);
        });
        fetchCameras(bbox)
          .then((cams) => {
            if (seq !== cameraFetchSeqRef.current) return;
            setCameras(cams);
            setCamerasLoaded(true);
            lastCameraBboxRef.current = bbox;
          })
          .catch(() => {/* keep cached cameras on transient failure */})
          .finally(() => {
            if (seq === cameraFetchSeqRef.current) setCamerasLoading(false);
          });
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deactivateBadDayMode]);

  // ── Road Trip Mode (#offline): offer to save long routes for offline use ────
  // Turn-by-turn guidance is computed client-side from route.steps, so a saved
  // snapshot keeps navigation working even with zero cell service.
  const roadTripOfferedForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!route || !destination || driveMode !== 'none') return;
    if (!isRoadTrip(route.distanceMeters)) return;
    const destKey = `${destination.lat},${destination.lon}`;
    if (roadTripOfferedForRef.current === destKey) return;
    roadTripOfferedForRef.current = destKey;
    const snapshot = {
      route,
      destinationName: destination.shortName,
      destLat: destination.lat,
      destLon: destination.lon,
      travelMode: travelModeRef.current,
      savedAt: new Date().toISOString(),
    };
    if (Platform.OS === 'web') {
      // Web has no reliable offline story — save silently, no prompt.
      saveOfflineRoute(snapshot).catch(() => {});
      return;
    }
    Alert.alert(
      'Road trip? 🛣️',
      `${destination.shortName} is ${formatDistance(route.distanceMeters)} away. Want me to memorize the route in case we lose cell service out there? Directions will keep working even with no signal.`,
      [
        { text: 'No thanks', style: 'cancel' },
        {
          text: 'Save route offline',
          onPress: () => { saveOfflineRoute(snapshot).catch(() => {}); },
        },
      ],
    );
  }, [route, destination, driveMode]);

  // ── Active-trip resume (#bulletproofing): the app was killed mid-drive ──────
  // A fresh snapshot (≤30 min old) restores the trip and re-enters GPS
  // navigation on driver consent. Takes precedence over the road-trip offer.
  const activeTripResumeCheckedRef = useRef(false);
  // Set while a resume is restoring state; the [route, destination] effect
  // below fires startGpsDrive once both have landed.
  const pendingTripResumeRef = useRef(false);
  const pendingResumeStepRef = useRef<{ route: RageRoute; nextStepIdx: number } | null>(null);
  useEffect(() => {
    if (activeTripResumeCheckedRef.current) return;
    activeTripResumeCheckedRef.current = true;
    loadActiveTrip().then((snap) => {
      if (!snap || Platform.OS === 'web') return;
      // Delay past startup alerts (mic permission etc.) — native alerts
      // cannot present concurrently.
      setTimeout(() => {
        // The driver may have already started something new in the meantime.
        if (driveModeRef.current !== 'none' || destinationRef.current) return;
        Alert.alert(
          'Resume your trip?',
          `Looks like the app closed while you were heading to ${snap.destination.shortName}. Pick up where you left off?`,
          [
            { text: 'No, start fresh', style: 'cancel', onPress: () => { clearActiveTrip().catch(() => {}); } },
            {
              text: 'Resume trip',
              onPress: () => {
                if (driveModeRef.current !== 'none') return;
                if (snap.travelMode === 'walking' || snap.travelMode === 'driving') {
                  setTravelMode(snap.travelMode);
                }
                setDestination(snap.destination);
                setQuery(snap.destination.shortName);
                setStops(snap.stops);
                setRoute(snap.route);
                setSelectedRouteIdx(0);
                setRouteAlternatives([snap.route]);
                setRemainingSeconds(snap.route.durationSeconds);
                setRemainingMeters(snap.route.distanceMeters);
                pendingResumeStepRef.current = { route: snap.route, nextStepIdx: snap.nextStepIdx };
                pendingTripResumeRef.current = true;
              },
            },
          ],
        );
      }, 2500);
    }).catch(() => {});
  }, []);
  // Once the restored route+destination have landed in state, re-enter GPS
  // navigation. startGpsDrive is recreated per render, so this closure sees
  // the freshly restored state.
  useEffect(() => {
    if (!pendingTripResumeRef.current || !route || !destination) return;
    pendingTripResumeRef.current = false;
    startGpsDrive();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route, destination]);
  // Restore trip progress once navigation is live — but ONLY if the resume
  // route survived untouched (startGpsDrive refetches when the driver's real
  // position drifted from the route start; a new route restarts at step 0).
  useEffect(() => {
    const pending = pendingResumeStepRef.current;
    if (!pending || driveMode !== 'gps') return;
    pendingResumeStepRef.current = null;
    if (routeRef.current === pending.route) {
      const maxIdx = Math.max(0, (pending.route.steps?.length ?? 1) - 1);
      setNextStepIdx(Math.min(Math.max(0, pending.nextStepIdx), maxIdx));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [driveMode]);
  // Refresh the snapshot as the driver advances (step index + savedAt) so a
  // resume lands mid-trip, not at the start; also keeps the snapshot "fresh".
  useEffect(() => {
    if (driveMode !== 'gps') return;
    const dest = destinationRef.current;
    const currentRoute = routeRef.current;
    if (!dest || !currentRoute) return;
    saveActiveTrip({
      route: currentRoute,
      destination: dest,
      stops: stopsRef.current ?? [],
      travelMode: travelModeRef.current,
      nextStepIdx,
      savedAt: new Date().toISOString(),
    }).catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [driveMode, nextStepIdx, route]);

  // ── GPS-loss watchdog (#bulletproofing): tunnels, garages, dead zones ───────
  // A fix-age check (every 2 s) detects signal loss; the driver hears/sees
  // "GPS signal lost" ONCE, and the puck coasts briefly along the route at
  // the last known speed (simple along-polyline dead-reckoning — no gyro).
  // Recovery is handled at the top of the GPS fix handler.
  //
  // The pure state machine lives in lib/gpsCoast.ts so it is testable without
  // a React context. coastStateRef holds { isLost, coastStartAt } and is the
  // single source of truth; gpsLostBanner mirrors isLost for the UI.
  const coastStateRef = useRef<CoastState>(INITIAL_COAST_STATE);
  const [gpsLostBanner, setGpsLostBanner] = useState(false);
  useEffect(() => {
    if (driveMode !== 'gps' || Platform.OS === 'web') return;
    coastStateRef.current = INITIAL_COAST_STATE;
    setGpsLostBanner(false);
    const iv = setInterval(() => {
      if (driveModeRef.current !== 'gps') return;
      const r = routeRef.current;
      const progress = r ? progressForRoute(r) : null;
      const result = coastTick(coastStateRef.current, {
        now: Date.now(),
        lastGpsFixAt: lastGpsFixAtRef.current,
        prevSpeedMph: prevSpeedMphRef.current,
        lastAlongMeters: lastAlongRef.current,
        coords: r?.coords ?? [],
        cum: progress?.cum ?? [],
        totalMeters: progress?.totalMeters ?? 0,
        GPS_LOST_AFTER_MS,
        GPS_COAST_MAX_MS,
      });
      coastStateRef.current = result.nextState;
      if (result.announceLost) {
        setGpsLostBanner(true);
        // Deterministic nav speech — never routed through the AI quip path.
        speak('GPS signal lost. Keep following the road — I\'ll keep the directions coming from memory.', 'nav');
      }
      if (result.nextAlongMeters != null && result.nextPosition != null) {
        const previousPos = carPosRef.current;
        if (previousPos && haversineMeters(previousPos, result.nextPosition) >= 0.5) {
          const heading = bearingBetween(previousPos, result.nextPosition);
          carHeadingRef.current = heading;
          setCarHeading(heading);
        }
        lastAlongRef.current = result.nextAlongMeters;
        carPosRef.current = result.nextPosition;
        setCarPos(result.nextPosition);
      }
    }, 2000);
    return () => clearInterval(iv);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [driveMode]);

  // On mount: if a fresh offline road-trip route exists (e.g. app restarted
  // mid-trip in a dead zone), offer to resume it. Works fully offline.
  const roadTripResumeCheckedRef = useRef(false);
  useEffect(() => {
    if (roadTripResumeCheckedRef.current) return;
    roadTripResumeCheckedRef.current = true;
    loadOfflineRoute().then(async (snap) => {
      if (!snap || Platform.OS === 'web') return;
      // The active-trip resume owns the restart story when both exist.
      if (await loadActiveTrip()) return;
      // Delay so the resume prompt never races other startup alerts
      // (e.g. mic permission) — native alerts can't present concurrently.
      setTimeout(() => Alert.alert(
        'Resume your road trip?',
        `I still remember the route to ${snap.destinationName}. Want to pick up where we left off?`,
        [
          { text: 'No, start fresh', style: 'cancel', onPress: () => { clearOfflineRoute(); } },
          {
            text: 'Resume route',
            onPress: () => {
              const place: GeoPlace = {
                displayName: snap.destinationName,
                shortName: snap.destinationName,
                lat: snap.destLat,
                lon: snap.destLon,
              };
              roadTripOfferedForRef.current = `${snap.destLat},${snap.destLon}`;
              // Restore the saved travel mode BEFORE route state so guidance,
              // HUD, and subsequent routing behave correctly for the snapshot.
              if (snap.travelMode === 'walking' || snap.travelMode === 'driving') {
                setTravelMode(snap.travelMode);
              }
              setDestination(place);
              setQuery(snap.destinationName);
              setRoute(snap.route);
              setSelectedRouteIdx(0);
              setRouteAlternatives([snap.route]);
              setRemainingSeconds(snap.route.durationSeconds);
              setRemainingMeters(snap.route.distanceMeters);
            },
          },
        ],
      ), 2500);
    }).catch(() => {});
  }, []);

  // Unmount-only cleanup — use a ref so this effect never re-fires mid-drive
  // if stopDrive's reference changes (e.g. deactivateBadDayMode gets recreated).
  const stopDriveOnUnmountRef = useRef(stopDrive);
  stopDriveOnUnmountRef.current = stopDrive;
  useEffect(() => () => stopDriveOnUnmountRef.current(), []);

  /** Sign out from inside the map — cleanly stops any active drive first. */
  const handleSignOut = useCallback(async () => {
    setShowSettings(false);
    cancelPendingMapTap(); // no mic may open mid sign-out
    stopAllSpeechNow();
    if (driveMode !== 'none') {
      stopDrive();
    }
    resetRageSession();
    await clearSessionStorage();
    // Clear the parking spot so the next user on this device doesn't see a
    // phantom 'P' pin pointing to a stranger's parked car.
    setParkingSpot(null);
    await clearParkingSpot();
    await signOut();
    router.replace('/(auth)/sign-in');
  }, [driveMode, resetRageSession, signOut, stopDrive]);

  /** Permanently delete the account then sign out and go to onboard. */
  const handleDeleteAccount = useCallback(async () => {
    setShowDeleteConfirm(false);
    try {
      const token = await getToken();
      const apiBase = `${process.env.EXPO_PUBLIC_API_SCHEME || 'https'}://${process.env.EXPO_PUBLIC_DOMAIN}`;
      const resp = await fetch(`${apiBase}/api/users/me`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!resp.ok) {
        const body = await resp.json().catch(() => ({}));
        Alert.alert('Error', body.error ?? 'Could not delete account. Please try again.');
        return;
      }
    } catch {
      Alert.alert('Error', 'Network error. Please check your connection and try again.');
      return;
    }
    cancelPendingMapTap(); // no mic may open mid account-deletion
    stopAllSpeechNow();
    if (driveMode !== 'none') stopDrive();
    resetRageSession();
    await clearSessionStorage();
    // Clear the parking spot so a future user on this device doesn't see a
    // phantom 'P' pin from the deleted account.
    setParkingSpot(null);
    await clearParkingSpot();
    await signOut();
    Alert.alert('Account deleted', 'Your account has been permanently deleted.', [
      { text: 'OK', onPress: () => router.replace('/(auth)/onboard') },
    ]);
  }, [driveMode, getToken, resetRageSession, signOut, stopDrive]);

  /**
   * Proactive conversation starter (#proactive-convo): fetch an idle quip that
   * ENDS WITH A QUESTION, speak it, and open the mic — she starts the
   * conversation instead of only tossing one-way quips.
   */
  // Canned check-in questions — persona-neutral and kid-safe, used only when
  // the AI didn't return a usable question (#never-asked-a-question).
  const pickCheckInFallback = (name: string | null): string => {
    const qs = [
      `So${name ? `, ${name}` : ''} — enough about the road. How's your day actually been?`,
      `Talk to me${name ? `, ${name}` : ''} — what's on your mind right now?`,
      `Quick check-in${name ? `, ${name}` : ''}: what's the plan when we get there?`,
      `Alright${name ? `, ${name}` : ''}, I'm curious — what's the best thing that happened to you today?`,
    ];
    return qs[Math.floor(Math.random() * qs.length)];
  };
  const proactiveCheckIn = useCallback(() => {
    const quipBody = buildQuipBody({
      event: 'idle',
      rageLevel,
      context: enrichContextWithName(
        driverName,
        'Start a conversation with the driver like a friend who KNOWS them. ' +
          'You MUST lead with something specific from YOUR MEMORY — an open thread ' +
          '(follow up on it by name), a plan they mentioned, a place they go — not a ' +
          'generic icebreaker. Only if your memory is truly empty may you ask a ' +
          'getting-to-know-you question instead. END with ONE engaging question. ' +
          'You are opening the mic and genuinely waiting for their answer.',
      ),
      badDayMode,
      grudgeLevel: grudgeLevel || undefined,
      moodTone: getMoodOfDay().tone,
      characterHint: companionCharacterRef.current,
    });
    const genAtFire = navSpeakGenRef.current;
    quipMutation
      .mutateAsync({ data: quipBody })
      .then((res) => {
        if (genAtFire !== navSpeakGenRef.current) return; // trip ended mid-flight
        const text =
          res.text && (!looksCensored(res.text, rageLevel) || badDayMode)
            ? interpolateName(res.text, driverNameRef.current)
            : null;
        // No usable question from the AI → still check in, with a canned
        // neutral question. Silently downgrading to a one-way quip meant the
        // driver could go weeks without ever being asked anything
        // (#never-asked-a-question).
        const line = text ?? pickCheckInFallback(driverNameRef.current);
        if (voiceTurnBusyRef.current || navSpeakBusyRef.current) {
          // Channel got busy between the scheduler's check and now —
          // openTopicConvo would silently drop the check-in. Re-arm so the
          // NEXT idle slot tries the question again instead of waiting two.
          idleCheckInNextRef.current = true;
          return;
        }
        // Speaks the line, seeds history, then opens the convo loop.
        openTopicConvoRef.current?.(line);
      })
      .catch(() => {
        // Same gen guard as success — a trip that ended mid-fetch must not
        // trigger a ghost idle quip (#proactive-convo).
        if (genAtFire !== navSpeakGenRef.current) return;
        // Network hiccup — re-arm the question for the next slot and toss a
        // plain jab so she still feels present (#never-asked-a-question).
        idleCheckInNextRef.current = true;
        fireEvent('idle');
      });
  }, [rageLevel, driverName, badDayMode, grudgeLevel, quipMutation, fireEvent]);
  proactiveCheckInRef.current = proactiveCheckIn;

  const scheduleIdleJab = useCallback((afterMs?: number) => {
    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    // Frequency dial 0 = Quiet / navigation only — idle quips are suppressed entirely.
    const freq = companionFreqRef.current;
    if (freq === 0) return;
    // Map frequency dial to gap range (#five-min-silence: drivers read long
    // silences as "she hasn't said a word" — even Medium must feel present):
    //   100 (Never Shuts Up) → 1–2 min
    //    75 (High)           → 1.5–3 min
    //    50 (Medium)         → 2.5–5 min
    //    25 (Low)            → 5–9 min
    //   1–24 (Very Low)      → 8–15 min
    const [baseMins, varianceMins] =
      freq >= 100 ? [1, 1] :
      freq >= 75 ? [1.5, 1.5] :
      freq >= 50 ? [2.5, 2.5] :
      freq >= 25 ? [5, 4] :
                   [8, 7];
    // First slot of the trip: fire fast (1–2 min) whatever the dial says, so
    // her opening question lands early in the drive, not 10 minutes in
    // (#fast-first-checkin). Quiet (0) already returned above.
    const gapMs = afterMs ?? (
      firstIdleSlotRef.current
        ? (1 + Math.random()) * 60_000
        : (baseMins + Math.random() * varianceMins) * 60_000
    );
    // Record when this timer is expected to fire so the AppState foreground
    // listener can detect a locked-screen miss and re-arm immediately.
    lastIdleScheduledAtRef.current = Date.now() + gapMs;
    idleTimerRef.current = setTimeout(() => {
      if (!navSpeakBusyRef.current && !voiceTurnBusyRef.current) {
        // Channel free — fire the jab / check-in and schedule the next slot.
        firstIdleSlotRef.current = false;
        // Every other slot she STARTS a conversation — asks a question and
        // opens the mic — instead of a one-way quip (#proactive-convo).
        const checkIn = idleCheckInNextRef.current;
        idleCheckInNextRef.current = !checkIn;
        if (checkIn && proactiveCheckInRef.current) proactiveCheckInRef.current();
        else fireEvent('idle');
        scheduleIdleJab();
      } else {
        // Channel busy (nav callout or voice turn in progress). Short retry
        // rather than a full-interval reschedule — a run of callouts should
        // not swallow multiple consecutive idle slots (#callout-swallow).
        scheduleIdleJab(30_000 + Math.random() * 30_000);
      }
    }, gapMs);
  }, [fireEvent]);
  scheduleIdleJabRef.current = scheduleIdleJab;

  const startSimulatedDrive = () => {
    if (!route || driveMode !== 'none' || simTimerRef.current) return;
    // Voice off? Tell the driver plainly — "silent navigation" reads as broken (#voice-nav).
    if (!voiceOn) showAlert('Voice is muted', 'Turn the voice back on to hear spoken directions.');
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
    // Starting a new driving trip clears the old parking spot (walking back
    // to the car must not clear it).
    if (travelMode === 'driving') {
      setParkingSpot(null);
      clearParkingSpot().catch(() => {});
    }
    // snapshot where we're departing from so the Return chip can bring us back
    if (origin) {
      const dep: GeoPlace = {
        displayName: 'Your starting point',
        shortName: 'Starting point',
        lat: origin.latitude,
        lon: origin.longitude,
      };
      setLastDeparture(dep);
      AsyncStorage.setItem('road_rage_last_departure_v1', JSON.stringify(dep)).catch(() => {});
    }
    // Clear any lingering poke-reaction toast so it can't float over the nav HUD.
    if (pokeToastTimerRef.current) clearTimeout(pokeToastTimerRef.current);
    setPokeToast(null);
    setDriveMode('simulated');
    setRemainingSeconds(route.durationSeconds);
    setRemainingMeters(route.distanceMeters);
    setNextStepIdx(0);
    setRageScore(0);
    setRageEvents([]);
    wrongTurnsRef.current = 0;
    speedingEventsRef.current = 0;
    rageThresholdsFiredRef.current.clear();
    driveStartTimeRef.current = Date.now();
    badDayActivatedRef.current = badDayMode; // capture current state at drive start (#77)
    walkingSpeedSumRef.current = 0;
    walkingSpeedCountRef.current = 0;
    // Fresh drive → fresh jab vocabulary so no phrase from the last trip repeats.
    resetNavJabHistory();
    const driveStartNote = consumeMoodNote(lastMoodNoteRef);
    fireEvent(selectStartEvent(travelMode), driveStartNote ?? undefined, {
      openingLine: buildStartGreeting({
        name: driverName || undefined,
        destinationName: destination?.shortName,
        durationSeconds: route.durationSeconds,
        firstInstruction: route.steps[0]?.instruction,
        travelMode,
        weatherLine: weatherGreetingLine(),
      }),
    });
    prevEtaTrafficDelaySecondsRef.current = 0;
    stepPreviewFiredRef.current.clear();
    stepMinDistRef.current.clear();
    laneGuidanceFiredRef.current.clear();
    lastRagerQuoteRef.current = ''; // reset quote tracker for new trip (#49)
    tripQuotesRef.current = []; // fresh quote pool for the AI picker
    followPauseUntilRef.current = 0; // fresh trip always starts following
    setFollowPauseUntil(0);
    scheduleIdleJab();
    // Keep the screen awake for the whole drive (#screen-off-nav).
    keepAwakeWantedRef.current = true;
    activateKeepAwakeAsync('drive')
      .then(() => { if (!keepAwakeWantedRef.current) deactivateKeepAwake('drive').catch(() => {}); })
      .catch(() => {});
    let i = 0;
    const coords = route.coords;
    if (coords[0] && coords[1]) {
      const initialHeading = bearingBetween(coords[0], coords[1]);
      carHeadingRef.current = initialHeading;
      setCarHeading(initialHeading);
    }
    simTimerRef.current = setInterval(() => {
      // A tick already executing when End Trip cleared the interval must not
      // keep moving the car or speaking directions (#endtrip).
      if (driveModeRef.current === 'none') return;
      i += Math.max(1, Math.floor(coords.length / 240));
      if (i >= coords.length) {
        const destName = destination?.shortName ?? '';
        const side = routeRef.current?.arrivalSide;
        const arrivalMsg = destName
          ? side
            ? `Arrived at ${destName} — it's on the ${side}. Mention the destination is on their ${side}.`
            : `Arrived at ${destName}`
          : undefined;
        stopDrive(destName);
        fireEvent(selectArrivalEvent(travelMode), arrivalMsg, { guaranteed: true });
        return;
      }
      const pos = coords[i]!;
      // The web puck points along the segment just travelled. Use the previous
      // and current simulated positions so the arrow matches the visible
      // movement, rather than remaining fixed north.
      const previousPos = carPosRef.current;
      if (previousPos && haversineMeters(previousPos, pos) >= 0.5) {
        setCarHeading(bearingBetween(previousPos, pos));
      }
      setCarPos(pos);
      // Sync the ref immediately — the render-time mirror lags this tick, and
      // the region-settle pan detector must compare against the ACTUAL car
      // position or a programmatic follow animation completing >250m from a
      // stale coordinate would be misread as a manual pan (false 10s pause).
      carPosRef.current = pos;
      // update progress metrics
      const frac = Math.max(0, 1 - i / coords.length);
      setRemainingSeconds(Math.round(route.durationSeconds * frac));
      setRemainingMeters(Math.round(route.distanceMeters * frac));
      // Sample once so the HUD and clean-walk average describe the same tick.
      const simulatedSpeedMph = simSpeed(travelModeRef.current);
      setCurrentSpeedMph(simulatedSpeedMph); // simulate speed appropriate to travel mode
      // Accumulate for pace-based clean-walk criterion
      if (travelModeRef.current === 'walking') {
        walkingSpeedSumRef.current += simulatedSpeedMph;
        walkingSpeedCountRef.current += 1;
      }
      // Heading-up follow camera — point toward the next route coordinate.
      const nextPos = coords[Math.min(i + 1, coords.length - 1)]!;
      if (nextPos !== pos) carHeadingRef.current = bearingBetween(pos, nextPos);
      if (!isFollowPaused(Date.now(), followPauseUntilRef.current)) {
        mapRef.current?.animateCamera(
          { center: pos, heading: carHeadingRef.current, ...navCameraFor(travelModeRef.current, navOverviewRef.current) },
          { duration: 450 },
        );
      }
      // Speed-aware turn-warning thresholds (#1192): scale action/near windows by live speed so
      // highway turns are warned well in advance. At city speed (≤ 15 m/s) the thresholds
      // collapse back to the historic 90/250 m values — city driving is unchanged.
      // actionBoundary = clamp(speedMs × 6, 90, 250); near window = [actionBoundary, nearMax].
      // NOTE (#513): the GPS tick uses a steeper highway ramp (speedMs × 8, cap 350)
      // because real driving needs earlier lane-change warnings; that divergence is
      // intentional and applies ONLY above city speed. Both paths share the same
      // 90 m floor, so at city/walking speeds the near-callout lower bound is
      // identical — a change to either floor must update the other (see
      // tests/stepPreviewThresholds.test.ts).
      const isWalking = travelModeRef.current === 'walking';
      const simSpeedMs = simSpeed(travelModeRef.current) / 2.237;
      const actionBoundary = Math.round(Math.max(90, Math.min(simSpeedMs * 6, 250)));
      const nearMax = Math.max(250, Math.min(actionBoundary + 160, 550));
      route.steps.forEach((s, idx) => {
        const distToStep = haversineMeters(pos, { latitude: s.lat, longitude: s.lon });
        if (s.maneuverType === 'depart' || s.maneuverType === 'arrive') return;
        // Advance turn callouts at multiple distance thresholds (#8)
        // Far: ~half mile (600–1000 m) — gives time to lane-change on highways
        if (
          !isWalking &&
          !stepPreviewFiredRef.current.has(`${idx}:far`) &&
          distToStep >= 600 && distToStep <= 1000
        ) {
          // Only mark fired when the line was actually accepted — a callout
          // dropped by a busy voice channel retries on the next tick.
          if (speak(buildAdvanceStepCallout(rageLevelRef.current, 'In about half a mile', s.instruction, companionCharacterRef.current), 'nav')) {
            stepPreviewFiredRef.current.add(`${idx}:far`);
          }
        }
        // Near: walkers only need a short, metre-based heads-up. Driving keeps
        // the speed-aware city/highway window and feet phrasing.
        const walkingNear = isWalking && distToStep >= 90 && distToStep <= 120;
        const drivingNear = !isWalking && distToStep >= actionBoundary && distToStep <= nearMax;
        if (
          !stepPreviewFiredRef.current.has(`${idx}:near`) &&
          (walkingNear || drivingNear)
        ) {
          if (isWalking) {
            const nearMeters = Math.round(distToStep / 10) * 10;
            if (speak(buildAdvanceStepCallout(rageLevelRef.current, `In about ${nearMeters} metres`, s.instruction, companionCharacterRef.current), 'nav')) {
              stepPreviewFiredRef.current.add(`${idx}:near`);
            }
          } else {
            // Phrase reflects the actual distance so highway warnings don't say "500 feet" at 1000 ft.
            // Phrase reflects actual distance (nearMax ≤ 410 m → ≤ 1 300 ft — always a feet phrase).
            const nearFt = Math.round(distToStep * 3.281 / 100) * 100;
            if (speak(buildAdvanceStepCallout(rageLevelRef.current, `In about ${nearFt} feet`, s.instruction, companionCharacterRef.current), 'nav')) {
              stepPreviewFiredRef.current.add(`${idx}:near`);
            }
          }
        }
        // Action call: execute within actionBoundary m — scales with speed so highway turns fire earlier (#1192)
        // Uses the same ${idx}:action compound key as the GPS tick so dedup survives speed changes (#1202).
        if (!stepPreviewFiredRef.current.has(`${idx}:action`) && distToStep < actionBoundary) {
          setNextStepIdx(idx + 1);
          const jab = companionCharacterRef.current && companionCharacterRef.current !== 'karen'
            ? characterNavJab(companionCharacterRef.current)
            : stepJab(rageLevelRef.current);
          const line = `${s.instruction}. ${jab}`;
          // Mark fired only when accepted — a line dropped by a busy voice
          // channel retries on the next sim tick while still within 90 m.
          if (speak(line, 'nav')) stepPreviewFiredRef.current.add(`${idx}:action`);
        }
      });
    }, 500);
  };

  const startGpsDrive = async () => {
    if (!route || !destination || driveMode !== 'none' || gpsSubRef.current) return;
    // ensure cut-off detector has a clean slate for this trip
    prevSpeedMphRef.current = 0;
    lastCutOffRef.current = 0;
    if (Platform.OS === 'web') {
      startSimulatedDrive();
      return;
    }
    let perm: Awaited<ReturnType<typeof Location.requestForegroundPermissionsAsync>>;
    try {
      perm = await Location.requestForegroundPermissionsAsync();
    } catch {
      fireEvent('geolocation_denied', undefined, { guaranteed: true });
      return;
    }
    if (!perm.granted) {
      fireEvent('geolocation_denied', undefined, { guaranteed: true });
      return;
    }
    // Revalidate after the permission await — the driver may have cleared or
    // changed the destination/route while the OS prompt was up. Starting with
    // the stale snapshot would greet/arrive/reroute against the wrong trip.
    if (
      routeRef.current !== route ||
      destinationRef.current !== destination ||
      driveModeRef.current !== 'none' ||
      gpsSubRef.current
    ) return;
    // Fresh, high-accuracy fix at Go (#stale-origin): the preview route was
    // computed from the idle origin, which only refreshes after 25 m of
    // movement — a driver who sat still (or just opened the app) can hold an
    // origin minutes away, producing "complete wrong directions" from a place
    // they aren't. Grab where they ACTUALLY are before committing to the route.
    // Single-flight: a second Go tap while the fix/refetch is pending must not
    // start a concurrent flow.
    if (goStartPendingRef.current) return;
    goStartPendingRef.current = true;
    setGoStartLoading(true);
    let activeRoute = route;
    let freshPos: { latitude: number; longitude: number } | null = null;
    let freshAccuracy = Infinity;
    try {
      // Bounded wait: a cold GPS must not leave the Go button silently dead —
      // after 4s we start on the preview route and let mid-trip reroute correct it.
      const fix = await Promise.race([
        Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 4000)),
      ]);
      if (fix) {
        freshPos = { latitude: fix.coords.latitude, longitude: fix.coords.longitude };
        freshAccuracy = fix.coords.accuracy ?? Infinity;
      }
    } catch { /* no fix — proceed with the existing route as before */ } finally {
      goStartPendingRef.current = false;
      setGoStartLoading(false);
    }
    // Revalidate again after the await (same reasoning as the permission await).
    if (
      routeRef.current !== route ||
      destinationRef.current !== destination ||
      driveModeRef.current !== 'none' ||
      gpsSubRef.current
    ) return;
    if (freshPos) {
      // Already at the destination? Never navigate a driver away from a place
      // they're sitting at (#stale-origin).
      const distToDest = haversineMeters(freshPos, {
        latitude: destination.lat,
        longitude: destination.lon,
      });
      // Driving only, and only when the fix is precise enough to trust —
      // a 100m-accuracy blob must not cancel a legitimate short trip.
      if (distToDest <= 50 && stops.length === 0 && travelMode === 'driving' && freshAccuracy <= 50) {
        // Re-check that the destination is still active — the driver may have
        // cleared it between the stale-state guard above and this speak() call.
        if (destinationRef.current !== destination) return;
        // The GPS await above can span 4+ seconds — if the driver backgrounded the
        // app during that window, don't interrupt whatever they switched to.
        if (AppState.currentState !== 'active') return;
        speak(`You're already at ${destination.shortName}. Trip's over before it started.`, 'nav');
        showAlert('Already here', `You're right at ${destination.shortName} — no navigation needed.`);
        return;
      }
      // Route origin stale? Refetch from the real position before starting.
      const routeStart = activeRoute.coords[0];
      if (routeStart && haversineMeters(freshPos, routeStart) > 75) {
        const stopsGenAtFetch = stopsRouteGenRef.current;
        try {
          const r = await fetchRoute(
            { lat: freshPos.latitude, lon: freshPos.longitude },
            { lat: destination.lat, lon: destination.lon },
            rageLevel,
            travelMode,
            undefined,
            stops.map((s) => ({ lat: s.lat, lon: s.lon })), // multi-stop trips keep their stops (#multi-stop)
          );
          if (
            routeRef.current !== route ||
            destinationRef.current !== destination ||
            driveModeRef.current !== 'none' ||
            gpsSubRef.current ||
            stopsGenAtFetch !== stopsRouteGenRef.current // stop edited mid-fetch
          ) return;
          activeRoute = r;
          setRoute(r);
          setSelectedRouteIdx(0);
          setRouteAlternatives([r]);
          setOrigin(freshPos);
          if (stops.length === 0) {
            // Restore route choice from the REAL origin (best-effort).
            setLoadingAlternatives(true);
            const _goAltGen = ++altsFetchGenRef.current;
            const _goAltAbort = new AbortController();
            const _goAltTimeout = setTimeout(() => _goAltAbort.abort(), 10_000);
            fetchRouteAlternatives(
              { lat: freshPos.latitude, lon: freshPos.longitude },
              { lat: destination.lat, lon: destination.lon },
              rageLevel,
              travelMode,
              _goAltAbort.signal,
            ).then((alts) => {
              if (alts.length > 1 && _goAltGen === altsFetchGenRef.current && routeRef.current === r) { setRouteAlternatives(alts); setSelectedRouteIdx((i) => clampRouteIdx(i, alts.length)); }
            }).catch(() => { if (_goAltGen === altsFetchGenRef.current) setLoadingAlternatives(false); }).finally(() => { clearTimeout(_goAltTimeout); if (_goAltGen === altsFetchGenRef.current) setLoadingAlternatives(false); });
          }
        } catch { /* refetch failed — start on the old route rather than not at all */ }
      }
    }
    // Voice off? Tell the driver plainly — "silent navigation" reads as broken (#voice-nav).
    if (!voiceOn) showAlert('Voice is muted', 'Turn the voice back on to hear spoken directions.');
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
    // snapshot where we're departing from so the Return chip can bring us back —
    // prefer the fresh fix so Return never routes to a stale origin (#stale-origin)
    const depPos = freshPos ?? (origin ? { latitude: origin.latitude, longitude: origin.longitude } : null);
    if (depPos) {
      const dep: GeoPlace = {
        displayName: 'Your starting point',
        shortName: 'Starting point',
        lat: depPos.latitude,
        lon: depPos.longitude,
      };
      setLastDeparture(dep);
      AsyncStorage.setItem('road_rage_last_departure_v1', JSON.stringify(dep)).catch(() => {});
    }
    // Starting a new driving trip clears the old parking spot (walking back
    // to the car must not clear it).
    if (travelMode === 'driving') {
      setParkingSpot(null);
      clearParkingSpot().catch(() => {});
    }
    // Clear any lingering poke-reaction toast so it can't float over the nav HUD.
    if (pokeToastTimerRef.current) clearTimeout(pokeToastTimerRef.current);
    setPokeToast(null);
    setDriveMode('gps');
    // Active-trip snapshot (#bulletproofing): an app killed mid-drive offers
    // "Resume trip?" on reopen. Refreshed on step advance; cleared at stopDrive.
    saveActiveTrip({
      route: activeRoute,
      destination,
      stops,
      travelMode,
      nextStepIdx: 0,
      savedAt: new Date().toISOString(),
    }).catch(() => {});
    setRemainingSeconds(activeRoute.durationSeconds);
    setRemainingMeters(activeRoute.distanceMeters);
    setNextStepIdx(0);
    setRageScore(0);
    setRageEvents([]);
    wrongTurnsRef.current = 0;
    speedingEventsRef.current = 0;
    rageThresholdsFiredRef.current.clear();
    driveStartTimeRef.current = Date.now();
    badDayActivatedRef.current = badDayMode; // capture current state at drive start (#77)
    walkingSpeedSumRef.current = 0;
    walkingSpeedCountRef.current = 0;
    // Fresh drive → fresh jab vocabulary so no phrase from the last trip repeats.
    resetNavJabHistory();
    const gpsStartNote = consumeMoodNote(lastMoodNoteRef);
    // Parking-lot departure guidance (#lot-guidance): the route snaps to the
    // nearest road, so a driver starting deep in a big lot needs "head
    // northeast for about 400 feet to reach the road" BEFORE the first turn.
    let gpsFirstInstruction = activeRoute.steps[0]?.instruction;
    const gpsRouteStart = activeRoute.coords[0];
    if (depPos && gpsRouteStart) {
      const leadIn = buildDepartureLeadIn({
        bearingDeg: bearingBetween(depPos, gpsRouteStart),
        distanceMeters: haversineMeters(depPos, gpsRouteStart),
      });
      if (leadIn) {
        gpsFirstInstruction = gpsFirstInstruction
          ? `${leadIn} — then ${gpsFirstInstruction.charAt(0).toLowerCase()}${gpsFirstInstruction.slice(1)}`
          : leadIn;
      }
    }
    fireEvent(selectStartEvent(travelMode), gpsStartNote ?? undefined, {
      openingLine: buildStartGreeting({
        name: driverName || undefined,
        destinationName: destination.shortName,
        durationSeconds: activeRoute.durationSeconds,
        firstInstruction: gpsFirstInstruction,
        travelMode,
        weatherLine: weatherGreetingLine(),
      }),
    });
    prevEtaTrafficDelaySecondsRef.current = 0;
    stepPreviewFiredRef.current.clear();
    stepMinDistRef.current.clear();
    laneGuidanceFiredRef.current.clear();
    lastRagerQuoteRef.current = ''; // reset quote tracker for new trip (#49)
    tripQuotesRef.current = []; // fresh quote pool for the AI picker
    followPauseUntilRef.current = 0; // fresh trip always starts following
    setFollowPauseUntil(0);
    scheduleIdleJab();
    // Real nav apps keep the screen on — otherwise the phone sleeps mid-drive
    // and navigation goes silent with it (#screen-off-nav).
    keepAwakeWantedRef.current = true;
    activateKeepAwakeAsync('drive')
      .then(() => { if (!keepAwakeWantedRef.current) deactivateKeepAwake('drive').catch(() => {}); })
      .catch(() => {});
    const startToken = ++gpsStartTokenRef.current;
    lastGpsFixAtRef.current = 0; // fresh trip — never suppress its first fix
    // Zoom straight in when navigation starts — don't leave the pulled-back
    // route-overview camera up while the first GPS fix trickles in.
    const camStart = carPosRef.current ?? originRef.current;
    if (camStart) {
      prevCamPosRef.current = camStart;
      mapRef.current?.animateCamera(
        { center: camStart, heading: carHeadingRef.current, ...navCameraFor(travelModeRef.current, navOverviewRef.current) },
        { duration: 600 },
      );
    }
    // Named so the background-location task (#bg-nav) can feed fixes through
    // the exact same nav logic when the phone is locked.
    const onGpsFix = async (loc: Location.LocationObject) => {
      await gpsFixHandlerRef.current?.(loc);
    };
    const sub = await Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.High,
        // Walking: 15m between fixes is ~11 seconds of strolling — the
        // street-level follow camera never engaged and the map sat at
        // whatever zoom it had. 3m keeps the walk camera pinned to the
        // street. Driving keeps 15m (fixes arrive every 1-2s anyway).
        // Driving: Android 5 m / 1 s. The old 15 m / 5 s pairing let Android
        // throttle fixes to one every 5 seconds — at 65 mph that's ~145 m
        // between callout checks, which skipped the near window entirely and
        // made turn instructions arrive late or not at all (#sparse-callouts).
        // iOS is distance-only and already delivered ~1-2 fixes/s at 15 m;
        // 5 m there would triple camera/callout churn for no benefit.
        distanceInterval: travelModeRef.current === 'walking' ? 3 : (Platform.OS === 'ios' ? 15 : 5),
        // Android also honors a time floor so a stationary walker still
        // gets periodic fixes; iOS ignores this (distance-only).
        timeInterval: travelModeRef.current === 'walking' ? 2000 : 1000,
      },
      onGpsFix,
    );
    gpsFixHandlerRef.current = async (loc) => {
        // Drop a fix that arrives <700ms after the last processed one — the
        // foreground watcher and the background task can both deliver the
        // same moment; counting it twice would double-tick arrival/off-route
        // logic (#bg-nav-android).
        const fixArrivedMs = Date.now();
        if (fixArrivedMs - lastGpsFixAtRef.current < 700) return;
        lastGpsFixAtRef.current = fixArrivedMs;
        // GPS recovered after a signal-lost stretch (#bulletproofing): tell the
        // driver once and re-anchor them with the upcoming turn.
        // onGpsFixReceived clears coastStateRef.isLost immediately so a second
        // fix in the same episode never re-announces (one-shot guarantee).
        {
          const { nextState, wasLost } = onGpsFixReceived(coastStateRef.current);
          coastStateRef.current = nextState;
          if (wasLost) {
            setGpsLostBanner(false);
            const recoveredRoute = routeRef.current;
            const upcoming = recoveredRoute?.steps[nextStepIdxRef.current]?.instruction;
            speak(upcoming ? `GPS is back. Next up: ${upcoming}` : 'GPS is back.', 'nav');
          }
        }
        const pos = { latitude: loc.coords.latitude, longitude: loc.coords.longitude };
        setCarPos(pos);
        // Sync the ref immediately (see the simulated tick) so the pan-drift
        // fallback never compares against a render-lagged position.
        carPosRef.current = pos;
        // Road-snapped puck (#google-parity): batch recent fixes through the
        // Roads API so the puck rides ON the road. NEVER blocks — the raw fix
        // above already moved the puck/camera; the snap is an async refinement
        // applied only while it's still fresh and plausible.
        if (travelModeRef.current === 'driving' && driveModeRef.current === 'gps') {
          const buf = snapBufferRef.current;
          buf.push({ lat: pos.latitude, lon: pos.longitude });
          if (buf.length > 5) buf.shift();
          const nowSnap = Date.now();
          if (!snapBusyRef.current && nowSnap - lastSnapAtRef.current >= 3000) {
            snapBusyRef.current = true;
            lastSnapAtRef.current = nowSnap;
            const fixAtLaunch = lastGpsFixAtRef.current;
            snapToRoads([...buf])
              .then(({ snapped, speedLimitMph: snapLimit }) => {
                if (driveModeRef.current !== 'gps') return; // trip ended mid-snap
                if (snapLimit != null) setSpeedLimitMph(snapLimit);
                if (!snapped) return;
                const snappedPos = { latitude: snapped.lat, longitude: snapped.lon };
                // Apply only when fresh (no newer fix processed — a newer raw
                // fix supersedes an old snap) and plausible (<30 m correction;
                // a bigger jump means GPS drift or a parallel road — trust raw).
                if (
                  lastGpsFixAtRef.current === fixAtLaunch &&
                  // Coasting veto (#bulletproofing): while GPS is lost the puck
                  // is dead-reckoned along the route; a stale snap resolving now
                  // would yank it back to the last pre-tunnel fix.
                  !coastStateRef.current.isLost &&
                  haversineMeters(snappedPos, carPosRef.current ?? snappedPos) < 30
                ) {
                  setCarPos(snappedPos);
                  carPosRef.current = snappedPos;
                }
              })
              .catch(() => {})
              .finally(() => { snapBusyRef.current = false; });
          }
        }
        // Follow camera: heading-up, tilted, street-level — like real nav apps.
        // Prefer the GPS course; fall back to the bearing from the last fix.
        // Heading hold (#bulletproofing): below walking speed GPS course is
        // noise — a car at a red light would spin the camera. Hold the last
        // heading until the driver is genuinely moving again (hysteresis:
        // 1.0 m/s to hold, 1.8 m/s to resume updates).
        const headingSpeedMs =
          loc.coords.speed != null && loc.coords.speed >= 0 ? loc.coords.speed : null;
        if (headingSpeedMs != null && headingSpeedMs < 1.0) headingHoldRef.current = true;
        else if (headingSpeedMs != null && headingSpeedMs >= 1.8) headingHoldRef.current = false;
        const gpsHeading = loc.coords.heading;
        if (!headingHoldRef.current) {
          if (gpsHeading != null && gpsHeading >= 0) carHeadingRef.current = gpsHeading;
          else if (
            prevCamPosRef.current &&
            haversineMeters(prevCamPosRef.current, pos) >= 5 // displacement bearing needs real movement
          ) carHeadingRef.current = bearingBetween(prevCamPosRef.current, pos);
          setCarHeading(carHeadingRef.current);
        }
        prevCamPosRef.current = pos;
        if (driveModeRef.current !== 'none' && !isFollowPaused(Date.now(), followPauseUntilRef.current)) {
          // Speed-adaptive follow (#google-parity): highway speed pulls the
          // camera out to see further ahead; city speed keeps the tight view.
          // Driving-only, and never adjusts the overview camera.
          const camBase = navCameraFor(travelModeRef.current, navOverviewRef.current);
          const camSpeedMph =
            loc.coords.speed != null && loc.coords.speed >= 0 ? loc.coords.speed * 2.237 : 0;
          const cam =
            travelModeRef.current === 'driving' && !navOverviewRef.current
              ? speedAdaptiveNavCamera(camBase, camSpeedMph)
              : camBase;
          mapRef.current?.animateCamera(
            { center: pos, heading: carHeadingRef.current, ...cam },
            { duration: 800 },
          );
        }
        // update live speed (m/s → mph)
        const rawSpeedMs = loc.coords.speed;
        // Only treat a reading as valid when the platform explicitly reports a
        // non-negative value.  null / undefined / negative means GPS had no fix.
        const speedValid = rawSpeedMs != null && rawSpeedMs >= 0;
        const speedMs = speedValid ? rawSpeedMs : 0;
        const speedMph = speedMs * 2.237;
        setCurrentSpeedMph(speedMph);
        // Accumulate for pace-based clean-walk criterion (only valid readings)
        if (speedValid && travelModeRef.current === 'walking') {
          walkingSpeedSumRef.current += speedMph;
          walkingSpeedCountRef.current += 1;
        }

        // Sudden-brake / hard-deceleration detection.
        // Only fires when GPS returned a confirmed valid speed on BOTH ticks,
        // the driver was genuinely moving (> 15 mph before), the drop is large
        // (≥ 15 mph), and a 60 s cooldown has passed.
        // We do NOT assert causation in the AI context — Karen reacts to the
        // sudden traffic event and decides what happened.
        const nowMs = Date.now();
        if (speedValid) {
          const prevSpd = prevSpeedMphRef.current;
          // prevSpeedMphRef > 0 means the previous tick was also a valid reading.
          if (
            driveModeRef.current !== 'none' &&
            prevSpd > 15 &&
            prevSpd - speedMph >= 15 &&
            nowMs - lastCutOffRef.current > 60_000
          ) {
            lastCutOffRef.current = nowMs;
            fireEventRef.current(
              'cut_off',
              `Driver was doing ${Math.round(prevSpd)} mph and braked hard to ${Math.round(speedMph)} mph. Sudden traffic incident. React with outward road fury.`,
            );
          }
          prevSpeedMphRef.current = speedMph;
        } else {
          // Invalid reading — reset so the next valid tick doesn't compare against stale data.
          prevSpeedMphRef.current = 0;
        }
        const r = routeRef.current;
        if (!r) return;
        // A GPS callback already delivered when End Trip removed the watcher
        // must not speak turn callouts or fire lane guidance (#endtrip).
        if (driveModeRef.current === 'none') return;
        const dest = r.coords[r.coords.length - 1]!;
        // Along-route projection (#along-route): the driver's position ON the
        // route, measured along the polyline. Crow-flies math lied on city
        // streets the moment the route bent (a turn 400 m down the road can
        // be 120 m through a building), skewing callouts/HUD/remaining-miles.
        const progress = progressForRoute(r);
        const projection = projectAlongRoute(pos, r.coords, progress.cum, lastAlongRef.current);
        lastAlongRef.current = projection.alongMeters;
        const distToDest = haversineMeters(pos, dest);
        // Fix-quality gates (#bulletproofing): unknown accuracy is POOR, not
        // perfect. A bad fix may move the puck, but it must never end the trip,
        // advance callouts, or accuse a wrong turn.
        const fixAccuracyM = loc.coords.accuracy;
        const arrivalFixOk = fixAccuracyM != null && fixAccuracyM > 0 && fixAccuracyM <= 35;
        const calloutFixOk = fixAccuracyM != null && fixAccuracyM > 0 && fixAccuracyM <= 50;
        // Drive-past guard: arriving at speed isn't arriving — require the
        // driver to actually be slowing into the destination.
        const arrivalSpeedOk = !speedValid || speedMph <= 22;
        const arrivalState = advanceArrivalDebounce(
          arriveCountRef,
          distToDest,
          arrivalFixOk,
          arrivalSpeedOk,
        );
        if (arrivalState !== 'outside') {
          if (arrivalState === 'arrived') {
            const destName = destination.shortName?.trim() ?? '';
            const side = routeRef.current?.arrivalSide;
            const arrivalMsg = destName
              ? side
                ? `Arrived at ${destName} — it's on the ${side}. Mention the destination is on their ${side}.`
                : `Arrived at ${destName}`
              : undefined;
            stopDrive(destName);
            fireEvent(selectArrivalEvent(travelMode), arrivalMsg, { guaranteed: true });
          }
          return;
        }
        // A driver can cross the 40 m arrival circle between the three fixes
        // required above. Once a qualifying in-range fix has been seen, moving
        // well beyond the pin is a close-enough arrival rather than a reason to
        // leave the trip running. Both fixes must have trustworthy accuracy:
        // the first also passed the slowdown guard, while the second deliberately
        // does not require low speed because this path exists for pass-throughs.
        // As in the normal arrival path, pin proximity is authoritative even
        // when the destination itself sits off the route polyline.
        // Keep this GPS-only so an inactive/stale callback can never end a trip.
        if (
          driveModeRef.current === 'gps' &&
          arrivalFixOk &&
          arriveCountRef.current >= 1 &&
          distToDest > ARRIVE_NEAR_MISS_METERS
        ) {
          const destName = destination.shortName?.trim() ?? '';
          const side = routeRef.current?.arrivalSide;
          const arrivalMsg = destName
            ? side
              ? `Arrived at ${destName} — it's on the ${side}. Mention the destination is on their ${side}.`
              : `Arrived at ${destName}`
            : undefined;
          stopDrive(destName);
          fireEvent(selectArrivalEvent(travelMode), arrivalMsg, { guaranteed: true });
          return;
        }
        arriveCountRef.current = 0;
        // GPS drift guard input — also gates whether along-route math is
        // trustworthy this fix: off the polyline, the projection snaps to the
        // nearest point and along-route numbers would mislead (#along-route).
        // Null accuracy is treated as POOR (full cap widening), not perfect —
        // the old `?? 0` let an accuracy-less fix judge off-route strictly (#bulletproofing).
        const gpsAccuracyEarly = Math.min(loc.coords.accuracy ?? OFF_ROUTE_ACCURACY_CAP_METERS, OFF_ROUTE_ACCURACY_CAP_METERS);
        const onRoute = projection.offRouteMeters <= OFF_ROUTE_METERS + gpsAccuracyEarly;
        // update remaining distance/time — along the road when on route, not
        // crow-flies (Google-style honest "miles left") (#along-route).
        // Use the route's planned pace as a floor so a red-light stop (speedMs≈0)
        // doesn't spike the estimate to "53 min for 2 miles".
        const remainingAlong = onRoute
          ? Math.max(0, progress.totalMeters - projection.alongMeters)
          : distToDest;
        setRemainingMeters(Math.round(remainingAlong));
        // Use Google's traffic-aware duration proportionally across the remaining
        // distance rather than extrapolating current GPS speed across the whole
        // route. r.durationSeconds already includes traffic, so momentary speed
        // changes do not make the displayed ETA jump unpredictably.
        const remainingFraction = remainingAlong / Math.max(1, r.distanceMeters);
        setRemainingSeconds(Math.round(r.durationSeconds * remainingFraction));
        // advance next step index — by route progression when on route (the
        // maneuver point is behind/at the driver ALONG the road), with the
        // historic 80 m proximity check as fallback (#along-route).
        // Track the advanced index locally: setNextStepIdx's state lands next
        // render, but the callout loop BELOW must gate on the fresh value or
        // it speaks one more instruction for a step just advanced past
        // (#incoherent-callouts, render-lagged-refs lesson).
        let liveNextIdx = nextStepIdx;
        // Poor/unknown-accuracy fixes may move the puck but never advance
        // steps — a 100 m blob "passing" a maneuver point is noise (#bulletproofing).
        if (calloutFixOk) r.steps.forEach((s, idx) => {
          // On route, advance only once the maneuver point is BEHIND the
          // driver along the road — advancing early (e.g. 30 m before the
          // corner) would move the active-step gate past a turn whose action
          // call hasn't spoken yet (#incoherent-callouts). The 80 m proximity
          // fallback is for off-route fixes only, where along-route math is
          // untrustworthy.
          const passed = onRoute
            ? alongDistanceToStep(projection, progress, idx) < 0
            : haversineMeters(pos, { latitude: s.lat, longitude: s.lon }) < 80;
          if (idx > liveNextIdx - 1 && passed && s.maneuverType !== 'depart') {
            setNextStepIdx(idx + 1);
            liveNextIdx = idx + 1;
            // Driver navigated through this step cleanly — dismiss any lane warning for it (#79)
            laneWarnedStepRef.current = advanceLaneWarnedStep(laneWarnedStepRef.current, idx);
          }
        });
        // The step allowed to SPEAK: first actionable step at/after the next
        // index. nextStepIdx starts at 0 = 'depart' (and resets to 0 on
        // reroute); gating on it directly would silence every turn callout
        // for the whole trip (#incoherent-callouts).
        let activeCalloutIdx = liveNextIdx;
        while (
          activeCalloutIdx < r.steps.length &&
          (r.steps[activeCalloutIdx]!.maneuverType === 'depart' ||
            r.steps[activeCalloutIdx]!.maneuverType === 'arrive')
        ) {
          activeCalloutIdx++;
        }
        // GPS drift guard: require OFF_ROUTE_CONSECUTIVE consecutive off-route
        // readings before crying wrong turn (#9 — prevents false accusations).
        // Also widen the threshold by the fix's reported accuracy so a noisy
        // GPS in an urban canyon doesn't trigger a false wrong-turn rant.
        // Cap the accuracy widening — a phone reporting 80 m accuracy must not
        // stretch the corridor so far that a real wrong turn is never seen.
        // offRouteMeters IS the min distance to the polyline (same math as
        // distanceToRoute) — reuse the projection instead of a second scan.
        // A low-quality fix can't testify about leaving the route (#bulletproofing).
        const offNow = !onRoute && calloutFixOk;
        // Divergence fast path (#slow-reroute): pass this fix's off-route
        // distance plus the previous one so a clearly-leaving driver (farther
        // every fix, or already way outside the corridor) confirms in 2
        // readings instead of 3 — the reroute fires a second earlier and tens
        // of metres closer to the missed turn.
        const { newCount, shouldReroute } = advanceOffRouteCounter(
          offNow,
          offRouteCountRef.current,
          { offMeters: projection.offRouteMeters, prevOffMeters: prevOffMetersRef.current },
        );
        offRouteCountRef.current = newCount;
        prevOffMetersRef.current = offNow ? projection.offRouteMeters : null;

        // Speculative reroute prefetch (#city-precision): on the FIRST
        // off-route reading (streak just started, confirmation still 1-2
        // fixes away) fire the reroute request in the background. If the
        // streak confirms, the response is usually already in hand and the
        // driver hears the new route near-instantly; if the driver snaps
        // back on-route, the prefetch is discarded with zero side effects —
        // no lock, no banner, no speech.
        if (offNow && !shouldReroute && !rerouteLockRef.current) {
          const pf = reroutePrefetchRef.current;
          const pfDest = destinationRef.current ?? destination;
          const pfStale = pf && (pf.dest !== pfDest || Date.now() - pf.startedAt > 8_000);
          if (!pf || pfStale) {
            const gen = ++reroutePrefetchGenRef.current;
            const promise = fetchRouteFast(
              { lat: pos.latitude, lon: pos.longitude },
              { lat: (pfDest as { lat: number }).lat, lon: (pfDest as { lon: number }).lon },
              rageLevelRef.current,
              travelModeRef.current,
              undefined,
              stopsRef.current.map((s) => ({ lat: s.lat, lon: s.lon })),
              carHeadingRef.current >= 0 && carHeadingRef.current < 360 ? carHeadingRef.current : undefined,
            );
            // A discarded prefetch's rejection must never surface as an
            // unhandled promise rejection.
            promise.catch(() => {});
            reroutePrefetchRef.current = { promise, dest: pfDest, startedAt: Date.now(), gen };
          }
        } else if (!offNow && reroutePrefetchRef.current) {
          // Back on route — the wrong-turn scare was GPS drift. Discard.
          reroutePrefetchGenRef.current++;
          reroutePrefetchRef.current = null;
        }

        // Speed-aware turn-warning thresholds (#1192): same formula as sim tick.
        // At city speed the values collapse to the historic 90/250 m baseline.
        // actionBoundary = clamp(speedMs × 6, 90, 250); near window = [actionBoundary, nearMax].
        // Highway scaling (#bulletproofing): at 70 mph (≈31 m/s) the action
        // call must land early enough to change lanes — cap raised to 350 m
        // (~11 s), near/far windows stretch with speed. City speeds collapse
        // to the historic 90/250/600–1000 m baselines.
        // NOTE (#513): the ×8/350 ramp intentionally diverges from the sim
        // tick's ×6/250 above city speed, but BOTH paths clamp to the same
        // 90 m floor — at city/walking speeds the near-callout lower bound is
        // identical, so pedestrian warnings can't be silently muted by a
        // sim/GPS drift (see tests/stepPreviewThresholds.test.ts).
        const actionBoundary = Math.round(Math.max(90, Math.min(speedMs * 8, 350)));
        const nearMax = Math.max(250, Math.min(actionBoundary + Math.round(speedMs * 10), 900));
        const farMinDyn = Math.max(600, nearMax + 50);
        const farMaxDyn = Math.round(Math.max(1000, Math.min(speedMs * 45, 2200)));
        // Old-route callouts go mute the instant a reroute is pending
        // (#city-precision): between off-route confirmation and the new
        // route's arrival, announcing a turn from the route the driver just
        // left is pure misdirection. rerouteRouteReadyRef flips true when the
        // new route is installed, re-enabling callouts for it.
        const reroutePending = rerouteLockRef.current && !rerouteRouteReadyRef.current;
        // advance turn warnings + lane guidance in GPS mode (#8/#41)
        // Tier decision moved to lib/calloutTiers.ts (#city-callouts): ONE
        // honest tier per fix, skipped bands still warn, passed turns retire
        // silently instead of speaking a stale instruction.
        if (!reroutePending && calloutFixOk) r.steps.forEach((s, idx) => {
          if (s.maneuverType === 'depart' || s.maneuverType === 'arrive') return;
          // Along-route distance when on route — crow-flies through a
          // building undercounts a bent approach and mistimes every callout
          // (#along-route). Off route, fall back to straight-line.
          const alongToStep = onRoute ? alongDistanceToStep(projection, progress, idx) : null;
          const distToStep = alongToStep ?? haversineMeters(pos, { latitude: s.lat, longitude: s.lon });
          // Definitively behind the driver along the road: retire unfired
          // tiers silently — never speak a turn that's already been passed.
          if (alongToStep != null && alongToStep < -25) {
            for (const t of ['far', 'near', 'action'] as const) stepPreviewFiredRef.current.add(`${idx}:${t}`);
            return;
          }
          // ONE voice, ONE turn (#incoherent-callouts): only the active step
          // may speak. Without this gate, any step within a distance band
          // could announce — "in half a mile, Park Street" for turn 3
          // followed seconds later by "turn right on Elmer" for turn 2, or a
          // stale "turn onto Main" while already driving down Main.
          if (idx !== activeCalloutIdx) return;
          const minDistSoFar = stepMinDistRef.current.get(idx);
          const decision = decideCalloutTier({
            dist: distToStep,
            minDistSoFar,
            actionBoundary,
            nearMax,
            farFired: stepPreviewFiredRef.current.has(`${idx}:far`),
            nearFired: stepPreviewFiredRef.current.has(`${idx}:near`),
            actionFired: stepPreviewFiredRef.current.has(`${idx}:action`),
            // Passed-turn retirement only for the active/behind step — a
            // folded route brings FUTURE maneuvers close; they must not be
            // muted when the driver later actually reaches them.
            allowPassedRetire: idx <= activeCalloutIdx,
            farMin: farMinDyn,
            farMax: farMaxDyn,
          });
          if (minDistSoFar === undefined || distToStep < minDistSoFar) {
            stepMinDistRef.current.set(idx, distToStep);
          }
          // Skipped/stale/passed tiers retire without speaking.
          for (const tier of decision.retire) stepPreviewFiredRef.current.add(`${idx}:${tier}`);
          if (decision.speak === 'far') {
            // Speed-stretched far window (#bulletproofing): the phrase must
            // match the actual distance — "half a mile" at 1.3 miles is a lie.
            const farMiles = distToStep / 1609.344;
            const farPhrase =
              farMiles >= 0.85
                ? `In about ${(Math.round(farMiles * 4) / 4).toFixed(farMiles >= 2 ? 0 : 2).replace(/\.?0+$/, '')} miles`
                : farMiles >= 0.65
                  ? 'In about three quarters of a mile'
                  : 'In about half a mile';
            // Mark fired only when accepted — dropped callouts retry next fix.
            if (speak(buildAdvanceStepCallout(rageLevelRef.current, farPhrase, s.instruction, companionCharacterRef.current), 'nav')) {
              stepPreviewFiredRef.current.add(`${idx}:far`);
            }
          } else if (decision.speak === 'near') {
            // Phrase reflects the actual distance so highway warnings don't say "500 feet" at 1000 ft.
            const nearFt = Math.max(100, Math.round(distToStep * 3.281 / 100) * 100);
            if (speak(buildAdvanceStepCallout(rageLevelRef.current, `In about ${nearFt} feet`, s.instruction, companionCharacterRef.current), 'nav')) {
              stepPreviewFiredRef.current.add(`${idx}:near`);
            }
          } else if (decision.speak === 'action') {
            // Back-to-back city turns chain into one breath — "turn right on
            // State, then left on Oak" — so the second turn is never a
            // surprise (#city-precision).
            const jab = companionCharacterRef.current && companionCharacterRef.current !== 'karen'
              ? characterNavJab(companionCharacterRef.current)
              : stepJab(rageLevelRef.current);
            const line = `${chainedActionInstruction(r.steps, idx)}. ${jab}`;
            // Mark fired only when accepted — dropped callouts retry next fix.
            if (speak(line, 'nav')) {
              stepPreviewFiredRef.current.add(`${idx}:action`);
            }
          }
          // Lane guidance: fire once per maneuver when within LANE_DIAGRAM_METERS (#41)
          if (tryFireLaneGuidance(idx, !!(s as any).lanes?.length, distToStep, laneGuidanceFiredRef.current)) {
            laneWarnedStepRef.current = idx; // track which step has an active lane warning (#79)
            const laneCount = (s as any).lanes.length;
            fireEvent('lane_guidance', `It's a ${laneCount}-lane road approaching a ${s.maneuverType}. Tell the driver to get in the correct lane and specifically mention it's a ${laneCount}-lane road — e.g. "It's a ${laneCount}-lane road and you're probably in the wrong one."`);
          }
        });
        // Release reroute lock once driver is confirmed back on the new route (#97).
        // Requires ON_ROUTE_CONSECUTIVE consecutive within-corridor readings to prevent
        // a brief GPS flicker from releasing the lock prematurely (#394).
        if (rerouteLockRef.current && rerouteRouteReadyRef.current) {
          const { newCount, shouldRelease } = advanceOnRouteCounter(
            !offNow,
            onRouteCountRef.current,
          );
          onRouteCountRef.current = newCount;
          if (shouldRelease) {
            rerouteLockRef.current = false;
            rerouteRouteReadyRef.current = false;
            offRouteCountRef.current = 0;
            onRouteCountRef.current = 0;
            if (rerouteSafetyTimerRef.current) {
              clearTimeout(rerouteSafetyTimerRef.current);
              rerouteSafetyTimerRef.current = null;
            }
          }
        }

        if (shouldReroute && !rerouteLockRef.current) {
          // Lock is set synchronously before the lane-penalty check and before any
          // await — a second GPS tick arriving in the same event loop sees
          // rerouteLockRef.current=true and skips this block entirely, preventing
          // the laneWarnedStepRef penalty from stacking across rapid off-route ticks (#219).
          rerouteLockRef.current = true;
          onRouteCountRef.current = 0;
          wrongTurnsRef.current += 1;
          // Lane-warning rage (#79/#116): escalating pts when driver ignores a visible lane warning.
          // 1st ignore: +8, 2nd: +10, 3rd+: +12.
          // Only fires if a lane warning is still active for an un-navigated step (laneWarnedStepRef !== -1).
          // Suppressed within 10 s of a previous reroute (rapid double-reroute is navigation noise).
          // Guard: if (laneWarnedStepRef.current !== -1 && Date.now() - lastRerouteTimeRef.current > 10_000)
          if (shouldFireLaneIgnorePenalty(laneWarnedStepRef.current, lastRerouteTimeRef.current)) {
            laneIgnoreCountRef.current += 1;
            const ignoreCount = laneIgnoreCountRef.current;
            const ragePts = laneIgnorePoints(ignoreCount);
            addRageEvent(LANE_IGNORE_EVENT_ICON, buildLaneIgnoreLabel(ignoreCount), ragePts);
            if (ignoreCount >= 2) {
              fireEvent(
                'lane_guidance_repeat',
                `Driver has now ignored ${ignoreCount} lane warning${ignoreCount > 1 ? 's' : ''} this trip. Escalate fury — call out the repeat offence specifically.`,
              );
            }
          }
          lastRerouteTimeRef.current = Date.now();
          laneWarnedStepRef.current = -1;
          // Deterministic acknowledgment FIRST (#late-reroute): the driver must
          // always hear that the wrong turn was noticed. AI events can be
          // silently dropped (mute, busy channel, network), so required nav
          // speech never rides the quip endpoint — same rule as turn callouts.
          // 'verdict' priority: the protected queue slot — a later nav callout
          // can never evict it, so the acknowledgment is guaranteed once the
          // current line finishes (nav-slot lines can be replaced) (#late-reroute).
          speak('Whoops — off route. Recalculating.', 'verdict');
          fireEvent('wrong_turn', `${driverName ? `Driver's name is ${driverName}. ` : ''}Driver went off route near ${(destinationRef.current ?? destination).shortName}. You already announced "recalculating" — now mock the wrong turn itself. Use their name in the insult if you know it.`);
          setIsRecalculating(true);
          // Hard latency budget (#city-precision): from this confirmed fix to
          // the first audible word of the new instruction must be ≤3 s
          // typical / ≤5 s worst case — a city block passes in ~10 s.
          // fetchRouteFast bounds attempts at 3 s + 2 s; the speculative
          // prefetch below usually makes the network cost ~0.
          const rerouteConfirmedAt = Date.now();
          // Overall ceiling on the whole reroute exchange. The abort signal is
          // forwarded to fetchRouteFast, whose rejection reaches the catch
          // below and clears the RECALCULATING banner rather than leaving it
          // visible indefinitely on a slow network.
          const rerouteAbort = createRerouteAbortCycle(10_000);
          // The fix handler is assigned once at drive start, so `destination`
          // in this closure can go stale — always reroute to the CURRENT
          // destination and keep the trip's stops (#reroute-wrong-target).
          const rerouteDest = destinationRef.current ?? destination;
          const rerouteStops = stopsRef.current;
          // Trip-end guard (#city-precision): stopDrive bumps this generation,
          // and no new prefetch generation can start while the reroute lock is
          // held — so a mismatch after the await means the trip ended (or was
          // torn down) mid-fetch and NOTHING may be installed or spoken.
          const rerouteGen = reroutePrefetchGenRef.current;
          try {
            // Adopt the speculative prefetch when it targets the CURRENT
            // destination and is fresh (<8 s — position drifts a block in
            // that time). Otherwise fetch now with the bounded fast path.
            const pf = reroutePrefetchRef.current;
            const usablePrefetch =
              pf && pf.dest === rerouteDest && Date.now() - pf.startedAt < 8_000 &&
              pf.gen === reroutePrefetchGenRef.current;
            reroutePrefetchRef.current = null;
            const newRoute = usablePrefetch
              ? await pf.promise.catch(() =>
                  // Prefetch lost the network race — one live bounded attempt.
                  fetchRouteFast(
                    { lat: pos.latitude, lon: pos.longitude },
                    { lat: rerouteDest.lat, lon: rerouteDest.lon },
                    rageLevel,
                    travelModeRef.current,
                    rerouteAbort.signal,
                    rerouteStops.map((s) => ({ lat: s.lat, lon: s.lon })),
                    carHeadingRef.current >= 0 && carHeadingRef.current < 360 ? carHeadingRef.current : undefined,
                  ),
                )
              : await fetchRouteFast(
                  { lat: pos.latitude, lon: pos.longitude },
                  { lat: rerouteDest.lat, lon: rerouteDest.lon },
                  rageLevel,
                  travelModeRef.current,
                  rerouteAbort.signal,
                  rerouteStops.map((s) => ({ lat: s.lat, lon: s.lon })), // multi-stop trips keep their stops (#multi-stop)
                  // Direction of travel → Google routes FORWARD, not a U-turn
                  // back into the missed street (#city-precision).
                  carHeadingRef.current >= 0 && carHeadingRef.current < 360 ? carHeadingRef.current : undefined,
                );
            rerouteAbort.finish();
            if (rerouteGen !== reroutePrefetchGenRef.current) {
              // Trip ended (stopDrive bumped the generation) while the fetch
              // was in flight — install nothing, speak nothing. The lock and
              // banner were already reset by stopDrive (#city-precision).
              setIsRecalculating(false);
              return;
            }
            if (destinationRef.current !== rerouteDest) {
              // Destination changed while the reroute was in flight — this
              // route targets the OLD place; showing it would navigate the
              // driver somewhere else. Drop it and let the new-destination
              // flow own routing (#reroute-wrong-target).
              setIsRecalculating(false);
              rerouteLockRef.current = false;
              offRouteCountRef.current = 0;
              return;
            }
            const reroutingAlternatives = beginRouteAlternativesReload(newRoute);
            setRoute(newRoute);
            routeRef.current = newRoute;
            // The old alternatives describe the route the driver just left.
            // Replace them in the same success transaction so all three tab
            // badges disappear before the matching alternatives reload.
            setRouteAlternatives(reroutingAlternatives);
            routeAlternativesRef.current = reroutingAlternatives;
            setSelectedRouteIdx(0);
            selectedRouteIdxRef.current = 0;
            // Invalidate any alternatives request that started for the old
            // route. Simple A→B trips immediately repopulate their tabs from
            // the rerouted position; multi-stop trips remain single-route.
            const _rerouteAltGen = ++altsFetchGenRef.current;
            if (rerouteStops.length === 0) {
              setLoadingAlternatives(true);
              const _rerouteAltAbort = new AbortController();
              const _rerouteAltTimeout = setTimeout(() => _rerouteAltAbort.abort(), 10_000);
              fetchRouteAlternatives(
                { lat: pos.latitude, lon: pos.longitude },
                { lat: rerouteDest.lat, lon: rerouteDest.lon },
                rageLevelRef.current,
                travelModeRef.current,
                _rerouteAltAbort.signal,
              ).then((alts) => { if (alts.length > 1 && _rerouteAltGen === altsFetchGenRef.current && rerouteGen === reroutePrefetchGenRef.current && destinationRef.current === rerouteDest && routeRef.current === newRoute) { setRouteAlternatives(alts);
                routeAlternativesRef.current = alts;
                const reroutedIdx = alts.findIndex(
                  (alt) => alt.summary && alt.summary === newRoute.summary,
                );
                const nextIdx = reroutedIdx >= 0
                  ? reroutedIdx
                  : clampRouteIdx(selectedRouteIdxRef.current, alts.length);
                setSelectedRouteIdx((i) => (
                  reroutedIdx >= 0 ? reroutedIdx : clampRouteIdx(i, alts.length)
                ));
                selectedRouteIdxRef.current = nextIdx;
              } }).catch(() => {
                if (_rerouteAltGen === altsFetchGenRef.current) setLoadingAlternatives(false);
              }).finally(() => {
                clearTimeout(_rerouteAltTimeout);
                if (_rerouteAltGen === altsFetchGenRef.current) setLoadingAlternatives(false);
              });
            } else {
              setLoadingAlternatives(false);
            }
            // The rerouted route has fresh step indices — stale fired-keys from
            // the OLD route would silently suppress the new route's first turn
            // callouts, leaving the driver guessing (#silent-after-reroute).
            // Carry over keys for maneuvers the driver ALREADY heard (same
            // physical intersection) so a drift-reroute onto an identical
            // road doesn't re-announce them.
            stepPreviewFiredRef.current = carryFiredKeysAcrossReroute(
              r.steps, newRoute.steps, stepPreviewFiredRef.current,
            );
            // Closest-approach map is keyed by step index — stale after a
            // reroute's re-indexing (#city-callouts).
            stepMinDistRef.current.clear();
            laneGuidanceFiredRef.current.clear();
            laneWarnedStepRef.current = -1;
            // Speak the new route's next turn IMMEDIATELY (#slow-reroute):
            // without this the driver sits in silence until a later GPS tick
            // happens to enter a callout window — right after a wrong turn,
            // when guidance matters most. Skip steps the driver already heard
            // (carried fired keys) so a drift-reroute stays quiet.
            {
              const firstIdx = newRoute.steps.findIndex((s, i) =>
                s.maneuverType !== 'depart' && s.maneuverType !== 'arrive' &&
                !stepPreviewFiredRef.current.has(`${i}:action`));
              const first = firstIdx >= 0 ? newRoute.steps[firstIdx] : null;
              if (first) {
                const dM = haversineMeters(pos, { latitude: first.lat, longitude: first.lon });
                const dPhrase = dM < 480
                  ? `${Math.max(100, Math.round(dM * 3.281 / 100) * 100)} feet`
                  : `${(dM / 1609.344).toFixed(1)} miles`;
                // 'verdict' priority (#city-precision): the new instruction
                // takes the protected queue slot so no nav line can evict it…
                if (speak(`New route. In about ${dPhrase}, ${first.instruction.toLowerCase()}.`, 'verdict')) {
                  // The immediate preview replaces the far/near callouts for
                  // this step; the action call still fires at the turn itself.
                  stepPreviewFiredRef.current.add(`${firstIdx}:far`);
                  stepPreviewFiredRef.current.add(`${firstIdx}:near`);
                }
                // No hard player-stop here: the ack line is short and the
                // verdict slot plays right behind it. A raw stop() would let
                // release() replay the interrupted old line first — worse
                // than waiting one breath (#city-precision, architect review).
                // Field-test stopwatch (#city-precision): every real missed
                // turn reports its confirmed→instruction-QUEUED latency
                // (playback start adds the tail of whatever short line is
                // finishing — measure both in field tests).
                console.log(`[reroute] confirmed→instruction-queued ${Date.now() - rerouteConfirmedAt}ms${usablePrefetch ? ' (prefetch hit)' : ''}`);
              }
            }
            setNextStepIdx(0);
            setRemainingSeconds(newRoute.durationSeconds);
            setIsRecalculating(false);
            // Show "New route found" confirmation flash for 2 s then auto-dismiss.
            setRouteFoundFlash(true);
            if (routeFoundTimerRef.current) clearTimeout(routeFoundTimerRef.current);
            routeFoundTimerRef.current = setTimeout(() => {
              setRouteFoundFlash(false);
              routeFoundTimerRef.current = null;
            }, 2000);
            // Lock stays held until GPS confirms the driver is back on the new route,
            // or until the 60-second safety net fires (#97).
            rerouteRouteReadyRef.current = true;
            rerouteSafetyTimerRef.current = setTimeout(() => {
              rerouteLockRef.current = false;
              rerouteRouteReadyRef.current = false;
              offRouteCountRef.current = 0;
              onRouteCountRef.current = 0;
              rerouteSafetyTimerRef.current = null;
            }, 60_000);
          } catch {
            // Fetch failed or timed out — keep old route and release lock immediately
            // so the driver can trigger a fresh reroute on the next off-route streak (#97).
            rerouteAbort.finish();
            setIsRecalculating(false);
            rerouteLockRef.current = false;
            offRouteCountRef.current = 0;
            // Deterministic failure line (#city-precision): required nav
            // speech never rides the AI quip endpoint — the driver must hear
            // within the 5 s budget that no new route is coming yet.
            speak('Still recalculating — stay on this road for now.', 'verdict');
            // Notify the driver so they know the reroute failed — not the normal
            // reroute quip, a distinct failure line so they don't think it succeeded.
            fireEvent(
              'reroute_failed',
              `${driverName ? `Driver's name is ${driverName}. ` : ''}Reroute attempt failed due to a network error while navigating to ${rerouteDest.shortName}. Tell the driver the reroute failed and they're on the stale route. Use their name if you know it.`,
            );
            if (!voiceOnRef.current) showMutedRerouteFailure();
          }
        }
      };
    if (startToken !== gpsStartTokenRef.current) {
      // stopped/unmounted while the watcher was starting — discard it
      sub.remove();
      gpsFixHandlerRef.current = null;
      return;
    }
    gpsSubRef.current = sub;
    // Locked-phone navigation (#bg-nav): OS-level fixes keep the drive alive
    // when the phone is locked; only consumed while the app is backgrounded
    // (foreground fixes come from the watcher above — no double-processing).
    setBackgroundPlaybackAllowed(true);
    setBackgroundLocationHandler((fix) => {
      // Platform-aware admission (#bg-nav-android):
      // - iOS: 'background' ONLY — during the lock transition ('inactive')
      //   the foreground watcher still delivers, and feeds offset by >700ms
      //   would double-count arrival/off-route ticks.
      // - Android: unconditional — a locked screen keeps AppState 'active',
      //   so the old 'background' gate silently dropped every locked-phone
      //   fix and nav went mute. The 700ms time-gate dedupes overlap.
      if (Platform.OS === 'ios' && AppState.currentState !== 'background') return;
      return gpsFixHandlerRef.current?.({
        coords: {
          latitude: fix.latitude,
          longitude: fix.longitude,
          speed: fix.speed,
          heading: fix.heading,
          accuracy: fix.accuracy,
          altitude: null,
          altitudeAccuracy: null,
        },
        timestamp: Date.now(),
      } as Location.LocationObject);
    });
    // Mid-drive permission downgrade guard (#bg-perm-revoked): if the user
    // changes "Always" → "While Using" in Settings while driving, the OS
    // background task receives an error.  Speak a one-time warning so the
    // driver knows to unlock their screen; then detach to avoid repetition.
    let bgPermWarnSpoken = false;
    setBackgroundLocationErrorHandler(() => {
      if (bgPermWarnSpoken) return;
      bgPermWarnSpoken = true;
      speak(
        "I've lost GPS in the background — unlock your screen to keep navigation running",
        'nav',
      );
    });
    startBackgroundLocation(travelModeRef.current === 'walking').catch(() => {});
  };

  // ---------- walking direction arrow ("live view" style, #walk-arrow) ----------
  // Compass-driven arrow hovering over the map in walking mode: it points the
  // way to the next turn relative to where the PHONE is facing, so turning on
  // the spot swings the arrow just like Google's Live View arrow.
  const [deviceHeading, setDeviceHeading] = useState<number | null>(null);
  useEffect(() => {
    // Suspend while the full-screen POINT ME view is open — it runs its own
    // heading watcher, and two compass subscriptions is pure battery waste.
    if (Platform.OS === 'web' || driveMode === 'none' || travelMode !== 'walking' || showWalkCompass) {
      setDeviceHeading(null);
      return;
    }
    let sub: Location.LocationSubscription | null = null;
    let dead = false;
    Location.watchHeadingAsync((h) => {
      const deg = h.trueHeading >= 0 ? h.trueHeading : h.magHeading;
      if (deg < 0) return;
      // Circular 3° gate (wrapped at the 0/360 seam) so compass noise doesn't
      // re-render the whole map screen on every tick.
      setDeviceHeading((prev) =>
        prev !== null && Math.abs(((deg - prev + 540) % 360) - 180) < 3 ? prev : deg,
      );
    })
      .then((s) => { if (dead) s.remove(); else sub = s; })
      .catch(() => {});
    return () => { dead = true; sub?.remove(); };
  }, [driveMode, travelMode, showWalkCompass]);

  // ---------- tilt-to-open AR walking view (#1169, #1171) ----------
  // Raise the phone upright during walking navigation → the camera "point me"
  // view opens by itself; lower it → back to the map. Hysteresis + consecutive
  // samples (lib/tiltGate.ts) stop it flapping at the threshold, and a manual
  // close latches shut until a full down-then-up cycle.
  //
  // Ear-position guard (#1171): the same DeviceMotion subscription that
  // delivers pitch (beta) also delivers roll (gamma). When |gamma| >
  // EAR_GAMMA_DEG the phone is tilted sideways — held to the ear during a
  // call. nextTiltState refuses to open the gate in that orientation and forces
  // it closed if it was already open, so an answered call can never pop the
  // AR view. No separate proximity-sensor native module is needed.
  const tiltGateRef = useRef<TiltGateState>(TILT_GATE_INITIAL);
  useEffect(() => {
    if (Platform.OS === 'web' || driveMode === 'none' || travelMode !== 'walking') {
      tiltGateRef.current = TILT_GATE_INITIAL;
      return;
    }
    let dead = false;
    // Platform-split adapter: native uses expo-sensors, web is a no-op —
    // keeps the native module out of the web bundle (Metro follows static
    // requires regardless of runtime Platform guards).
    const tiltSub = subscribeTilt((pitchDeg, gammaDeg) => {
      if (dead) return;
      // A large roll angle means the phone is sideways (ear position).
      const earPositionBlocked = Math.abs(gammaDeg) > EAR_GAMMA_DEG;
      const was = tiltGateRef.current.open;
      const next = nextTiltState(tiltGateRef.current, pitchDeg, earPositionBlocked);
      tiltGateRef.current = next;
      if (next.open !== was) setShowWalkCompass(next.open);
    });
    // sub === null → sensor unavailable; POINT ME button still opens the view
    return () => { dead = true; tiltSub?.remove(); };
  }, [driveMode, travelMode]);

  // AR walk speech is now fully owned by WalkCompassView via onStepAnnounced —
  // it fires once per unique step index and retries on drop (speak() returns
  // false). The old single-shot open effect has been removed; the component
  // callback is the single source of truth for AR maneuver speech.

  const walkArrow = useMemo(() => {
    if (deviceHeading === null || driveMode === 'none' || travelMode !== 'walking') return null;
    const pos = carPos ?? origin;
    if (!pos || !route?.steps?.length) return null;
    const dest = destination ? { latitude: destination.lat, longitude: destination.lon } : null;
    if (!dest) return null;
    const target = pickWalkTarget(route.steps, pos, dest, nextStepIdx);
    if (!target) return null;
    return {
      rotation: arrowRotationDeg(deviceHeading, walkBearing(pos, target.point)),
      label: walkDistanceLabel(target.distanceM),
    };
  }, [deviceHeading, driveMode, travelMode, carPos, origin, route, nextStepIdx, destination]);

  // ---------- derived navigation values ----------
  const nextStep = route?.steps[nextStepIdx] ?? null;
  // HUD distance to the next turn — measured ALONG the route when the driver
  // is on it (#along-route). Crow-flies undercounts every bent approach, so
  // the banner used to count down wrong exactly when city guidance mattered.
  const distanceToNextStep = (() => {
    if (!nextStep) return 0;
    const hudPos = carPos ?? { latitude: origin?.latitude ?? 0, longitude: origin?.longitude ?? 0 };
    const straight = haversineMeters(hudPos, { latitude: nextStep.lat, longitude: nextStep.lon });
    if (!route || driveMode === 'none') return straight;
    const progress = progressForRoute(route);
    const projection = projectAlongRoute(hudPos, route.coords, progress.cum, lastAlongRef.current);
    if (projection.offRouteMeters > OFF_ROUTE_METERS + OFF_ROUTE_ACCURACY_CAP_METERS) return straight;
    const along = alongDistanceToStep(projection, progress, nextStepIdx);
    return along >= 0 ? along : straight;
  })();

  // bottom sheet height + safe area = controls offset above it
  // In idle mode (no route, not driving) the sheet is hidden and a 60px tab bar takes its place
  const isIdle = driveMode === 'none' && !route;
  // Measured height of the idle two-row bottom nav wrapper (GrudgeBar + both
  // rows + safe-area padding). Hard-coding 60 here under-estimated the
  // two-row bar and let map controls slide behind it.
  const [idleNavBarHeight, setIdleNavBarHeight] = useState(0);
  // Whether the last onLayout measurement included a visible GrudgeBar.
  // Bridges the one-frame gap when the bar appears mid-session before
  // onLayout re-fires (see lib/idleNavHeight.ts).
  const navBarMeasuredWithGrudgeRef = useRef(false);

  /** Distance from current GPS origin to a search result, in human-readable miles. */
  const distMiles = (to: { lat: number; lon: number }): string | null => {
    if (!origin) return null;
    const R = 3959;
    const dLat = (to.lat - origin.latitude) * Math.PI / 180;
    const dLon = (to.lon - origin.longitude) * Math.PI / 180;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(origin.latitude * Math.PI / 180) *
      Math.cos(to.lat * Math.PI / 180) *
      Math.sin(dLon / 2) ** 2;
    const mi = R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    if (mi < 0.1) return 'nearby';
    if (mi < 10)  return `${mi.toFixed(1)} mi`;
    return `${Math.round(mi)} mi`;
  };

  /** Map an OSM type string to a human-readable category label. */
  const getTypeName = (type?: string): string => {
    if (!type) return 'Place';
    const t = type.toLowerCase();
    if (t.includes('fast_food')) return 'Fast Food';
    if (t.includes('restaurant') || t.includes('food') || t.includes('eating')) return 'Restaurant';
    if (t.includes('cafe') || t.includes('coffee') || t.includes('bakery')) return 'Café';
    if (t.includes('bar') || t.includes('pub') || t.includes('alcohol')) return 'Bar';
    if (t.includes('gas') || t.includes('fuel') || t.includes('petrol')) return 'Gas Station';
    if (t.includes('parking')) return 'Parking';
    if (t.includes('supermarket') || t.includes('grocery') || t.includes('convenience')) return 'Grocery';
    if (t.includes('hospital') || t.includes('clinic') || t.includes('pharmacy')) return 'Medical';
    if (t.includes('hotel') || t.includes('motel') || t.includes('lodging')) return 'Hotel';
    if (t.includes('school') || t.includes('university') || t.includes('college')) return 'School';
    if (t.includes('park') || t.includes('recreation')) return 'Park';
    if (t.includes('shop') || t.includes('store') || t.includes('mall')) return 'Shop';
    return 'Place';
  };

  /** Map an OSM type string to a result-row emoji. */
  const getTypeEmoji = (type?: string): string => {
    if (!type) return '📍';
    const t = type.toLowerCase();
    if (t.includes('fast_food') || t.includes('burger') || t.includes('pizza') || t.includes('sandwich')) return '🍔';
    if (t.includes('restaurant') || t.includes('food') || t.includes('eating')) return '🍽️';
    if (t.includes('cafe') || t.includes('coffee') || t.includes('bakery') || t.includes('tea')) return '☕';
    if (t.includes('bar') || t.includes('pub') || t.includes('alcohol')) return '🍺';
    if (t.includes('gas') || t.includes('fuel') || t.includes('petrol')) return '⛽';
    if (t.includes('parking')) return '🅿️';
    if (t.includes('supermarket') || t.includes('grocery') || t.includes('convenience')) return '🛒';
    if (t.includes('hospital') || t.includes('clinic') || t.includes('pharmacy')) return '🏥';
    if (t.includes('hotel') || t.includes('motel') || t.includes('lodging')) return '🏨';
    if (t.includes('school') || t.includes('university') || t.includes('college')) return '🏫';
    if (t.includes('park') || t.includes('recreation')) return '🌳';
    if (t.includes('shop') || t.includes('store') || t.includes('mall')) return '🛍️';
    return '📍';
  };
  const sheetHeight = driveMode !== 'none' ? 96 : route ? 290 : 0;
  // Two-row idle nav bar: measured via onLayout (wrapper includes GrudgeBar and
  // the row-2 safe-area padding). Fallback estimate before first layout:
  // ~2 rows of ~58pt + safe-area inset.
  const idleTabBarH = isIdle
    ? computeIdleNavBarHeight(
        idleNavBarHeight,
        navBarMeasuredWithGrudgeRef.current,
        grudgeLevel > 0,
        116 + insets.bottom + webBottom,
      )
    : 0;
  const controlsBottom = isIdle
    ? idleTabBarH + 12 // measured height already includes safe-area padding
    : insets.bottom + webBottom + sheetHeight + 12;
  const followCameraPaused =
    driveMode !== 'none' && isFollowPaused(Date.now(), followPauseUntil);

  // Make the chip disappear even if GPS/simulation is not ticking while the
  // driver browses the map. Keep the ref and UI state in lockstep.
  useEffect(() => {
    if (!followPauseUntil) return;
    const remaining = followPauseUntil - Date.now();
    if (remaining <= 0) {
      followPauseUntilRef.current = 0;
      setFollowPauseUntil(0);
      return;
    }
    const expiryTimer = setTimeout(() => {
      if (followPauseUntilRef.current <= Date.now()) {
        followPauseUntilRef.current = 0;
        setFollowPauseUntil(0);
      }
    }, remaining);
    return () => clearTimeout(expiryTimer);
  }, [followPauseUntil]);

  const resumeFollowCamera = useCallback(() => {
    followPauseUntilRef.current = 0;
    setFollowPauseUntil(0);
    manualZoomCameraRef.current = null;
    const pos = carPos ?? (origin ? { latitude: origin.latitude, longitude: origin.longitude } : null);
    if (!pos) return;
    if (driveMode !== 'none') {
      // Mid-drive: return straight to the nav follow view, not the flat idle zoom.
      mapRef.current?.animateCamera(
        { center: pos, heading: carHeadingRef.current, ...navCameraFor(travelModeRef.current, navOverviewRef.current) },
        { duration: 400 },
      );
    } else {
      // altitude for iOS Apple Maps (zoom is Google-provider-only)
      mapRef.current?.animateCamera({ center: pos, zoom: 15, altitude: 1600 }, { duration: 400 });
    }
  }, [carPos, driveMode, origin]);

  // Small circular portrait for the "My Buddy" bottom-nav tab. Resolves only
  // when the profile has loaded and the character/appearance are valid; the tab
  // falls back to a generic user icon otherwise (dragon needs no ethnicity).
  const bundledBuddyPortraitThumb: number | null = (() => {
    const ct = buddyProfile?.characterType ?? null;
    if (!isCharacterType(ct)) return null;
    const sex: Sex =
      buddyProfile?.sex === 'male' ? 'male'
      : buddyProfile?.sex === 'nonbinary' ? 'nonbinary'
      : 'female';
    if (ct === 'dragon') return getCompanionPortrait(ct, sex, 'white');
    const eth = buddyProfile?.ethnicity ?? null;
    if (!eth) return null;
    return getCompanionPortrait(ct, sex, eth as Ethnicity);
  })();
  const buddyPortraitRemoteUrl = buddyProfile?.portraitUrl ?? null;
  const buddyPortraitThumb: CompanionPortraitSource | null =
    selectCompanionPortraitSource(
      buddyPortraitRemoteUrl,
      failedBuddyPortraitUrl,
      bundledBuddyPortraitThumb,
    );
  const handleBuddyPortraitError = () => {
    if (buddyPortraitRemoteUrl) {
      setFailedBuddyPortraitUrl(buddyPortraitRemoteUrl);
    }
  };

  // ---------- jerk cluster pins (#102) ----------
  // Connected-component 200m clustering: extracted to lib/jerkClusters.ts
  // so it can be unit-tested in isolation (#130). Bridging is handled via
  // union-find — a middle report within 200m of two otherwise-distant reports
  // pulls all three into one group.
  const { jerkClusters, singleJerks } = useMemo(
    () => buildJerkClusters(hazards),
    [hazards],
  );

  // ---------- ALPR camera layer (DeFlock/OSM) ----------
  // Compute a bounding box for the current view. Prefer route coords (padded)
  // when a route/alternatives exist; otherwise pad the current center/origin.
  // Each side is clamped to <= 2 degrees (the server rejects larger boxes).
  const computeCameraBbox = useCallback(() => {
    const coords: { latitude: number; longitude: number }[] = [];
    if (routeAlternatives.length) {
      for (const alt of routeAlternatives) coords.push(...alt.coords);
    } else if (route) {
      coords.push(...route.coords);
    }

    let minLat: number, minLon: number, maxLat: number, maxLon: number;
    if (coords.length) {
      minLat = Math.min(...coords.map((c) => c.latitude)) - 0.02;
      maxLat = Math.max(...coords.map((c) => c.latitude)) + 0.02;
      minLon = Math.min(...coords.map((c) => c.longitude)) - 0.02;
      maxLon = Math.max(...coords.map((c) => c.longitude)) + 0.02;
    } else {
      const center =
        carPosRef.current ??
        (origin ? { latitude: origin.latitude, longitude: origin.longitude } : null) ??
        (destination ? { latitude: destination.lat, longitude: destination.lon } : null);
      if (!center) return null;
      minLat = center.latitude - 0.05;
      maxLat = center.latitude + 0.05;
      minLon = center.longitude - 0.05;
      maxLon = center.longitude + 0.05;
    }

    // Clamp each side to <= 2 degrees, keeping the box centered.
    const MAX_SPAN = 2;
    if (maxLat - minLat > MAX_SPAN) {
      const mid = (minLat + maxLat) / 2;
      minLat = mid - MAX_SPAN / 2;
      maxLat = mid + MAX_SPAN / 2;
    }
    if (maxLon - minLon > MAX_SPAN) {
      const mid = (minLon + maxLon) / 2;
      minLon = mid - MAX_SPAN / 2;
      maxLon = mid + MAX_SPAN / 2;
    }
    return { minLat, minLon, maxLat, maxLon };
  }, [routeAlternatives, route, origin, destination]);

  const toggleCameras = useCallback(async () => {
    // Ignore taps while a fetch is in flight (guards against double-tap races).
    if (camerasLoading) return;
    if (showCameras) {
      // Turning off — hide but keep the cached cameras.
      setShowCameras(false);
      return;
    }
    const bbox = computeCameraBbox();
    if (!bbox) {
      showAlert('ALPR detector data unavailable right now');
      return;
    }
    const tracker = cameraFetchTrackerRef.current;
    const seq = tracker.begin({ bbox, coversRoute: true });
    setCamerasLoading(true);
    // Driver reports are a secondary layer — fetch alongside, merge failures
    // silently (fetchCameraReports never rejects).
    fetchCameraReports(bbox).then((reports) => {
      if (tracker.isCurrent(seq)) setDriverReports(reports);
    });
    try {
      const cams = await fetchCameras(bbox);
      // Discard a stale response superseded by a newer request.
      if (!tracker.isCurrent(seq)) return;
      setCameras(cams);
      setCamerasLoaded(true);
      lastCameraBboxRef.current = bbox;
      cameraBboxCoversRouteRef.current = true;
      setShowCameras(true);
    } catch {
      if (!tracker.isCurrent(seq)) return;
      showAlert('ALPR detector data unavailable right now');
      setShowCameras(false);
    } finally {
      if (tracker.isCurrent(seq)) setCamerasLoading(false);
      tracker.settle(seq);
    }
  }, [camerasLoading, showCameras, computeCameraBbox]);

  // Refetch cameras for the route bbox whenever the alternatives change while
  // the layer is on (so the fetched region always covers the active route).
  // The seq check (not a per-effect cancelled flag) discards stale responses.
  useEffect(() => {
    if (!showCameras || !routeAlternatives.length) return;
    const bbox = computeCameraBbox();
    if (!bbox) return;
    const tracker = cameraFetchTrackerRef.current;
    const seq = tracker.begin({ bbox, coversRoute: true });
    setCamerasLoading(true);
    // Secondary driver-report layer — fetched alongside; failures swallowed.
    fetchCameraReports(bbox).then((reports) => {
      if (tracker.isCurrent(seq)) setDriverReports(reports);
    });
    fetchCameras(bbox)
      .then((cams) => {
        if (!tracker.isCurrent(seq)) return;
        setCameras(cams);
        setCamerasLoaded(true);
        lastCameraBboxRef.current = bbox;
        cameraBboxCoversRouteRef.current = true;
      })
      .catch(() => {/* keep cached cameras on transient failure */})
      .finally(() => {
        if (tracker.isCurrent(seq)) setCamerasLoading(false);
        tracker.settle(seq);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showCameras, routeAlternatives]);

  // Ref mirror of computeCameraBbox so the stable pan handler can read the
  // route-covering bbox with fresh route state without re-subscribing.
  const computeCameraBboxRef = useRef(computeCameraBbox);
  computeCameraBboxRef.current = computeCameraBbox;

  // Refetch cameras when the driver pans the map far from where the layer was
  // loaded (e.g. browsing another city) — otherwise the layer silently shows
  // nothing there. Debounced so a continuous pan fires one fetch at rest, and
  // gated on the new center actually leaving the last-fetched bbox.
  // Manual pan mid-drive → pause the follow camera so it doesn't yank the
  // view back on the next GPS/sim tick. Auto-resumes after FOLLOW_PAUSE_MS
  // (checked at each tick) or immediately when recenter is tapped.
  const handleMapPanDrag = useCallback(() => {
    // Any drag/pinch stamps the talk-tap guardrail (#map-play-guard) —
    // playing with the map must never open the mic.
    lastMapGestureAtRef.current = Date.now();
    if (driveModeRef.current === 'none') return;
    followPauseUntilRef.current = Date.now() + FOLLOW_PAUSE_MS;
    setFollowPauseUntil(followPauseUntilRef.current);
  }, []);

  const handleCameraRegionChange = useCallback(
    (
      region: { latitude: number; longitude: number; latitudeDelta: number; longitudeDelta: number },
      details?: { isGesture?: boolean },
    ) => {
      // Pinch-zoom can settle without ever firing onPanDrag — stamp the
      // talk-tap guardrail on any USER gesture (#map-play-guard).
      // `isGesture` is Google-Maps-only, so pre-drive we stamp on EVERY
      // settle (programmatic moves there are rare — worst case a tap right
      // after a search-fit is briefly ignored). Mid-drive we require the
      // explicit gesture flag: the follow-cam settles on every GPS tick and
      // stamping those would suppress the talk-tap permanently.
      if (details?.isGesture || driveModeRef.current === 'none') {
        lastMapGestureAtRef.current = Date.now();
      }
      // Fallback manual-pan detection (unit-tested in tests/followPause.test.ts):
      // the follow camera's own animations complete centered on the car, so a
      // region that settles far from it while following must be a manual pan
      // (covers platforms/gestures where onPanDrag doesn't fire). Skipped
      // while already paused so a parked far-away view doesn't extend the
      // pause forever. carPosRef is updated synchronously in the GPS/sim
      // ticks, so this never compares against a render-lagged position.
      if (
        shouldPauseFollowOnRegionSettle({
          driveActive: driveModeRef.current !== 'none',
          now: Date.now(),
          pauseUntil: followPauseUntilRef.current,
          programmaticCameraUntil: programmaticCameraUntilRef.current,
          carPos: carPosRef.current,
          region,
        })
      ) {
        followPauseUntilRef.current = Date.now() + FOLLOW_PAUSE_MS;
        setFollowPauseUntil(followPauseUntilRef.current);
      }
      if (!showCamerasRef.current) return;
      // Skip pan-refetch during an active drive: the follow-cam's programmatic
      // animateCamera calls fire onRegionChangeComplete on every GPS/sim tick,
      // which would otherwise drive camera fetches each time the car exits the
      // last-fetched bbox (server rate limit: 60 req / 5 min per IP). The
      // route-change refetch effect already covers the driven corridor.
      if (driveModeRef.current !== 'none') return;
      if (cameraPanDebounceRef.current) clearTimeout(cameraPanDebounceRef.current);
      cameraPanDebounceRef.current = setTimeout(() => {
        cameraPanDebounceRef.current = null;
        if (!showCamerasRef.current) return;
        if (driveModeRef.current !== 'none') return; // drive started during the debounce
        // Pure decision (unit-tested in tests/cameraPanReturn.test.ts):
        //  - skip when still inside the last fetched bbox, UNLESS the driver
        //    returned onto the route while the loaded set is off-route (an
        //    off-route view bbox can overlap the route);
        //  - back on route → fetch the ROUTE bbox so the route-area cameras
        //    are restored and count badges recompute against a covering set;
        //  - otherwise → padded, clamped box around the new view center.
        // Decide against the IN-FLIGHT fetch's target when one is pending —
        // otherwise a return onto the route while an off-route fetch is still
        // airborne early-exits as "already covered", then the stale off-route
        // response lands with no later region event to trigger a restore.
        const tracker = cameraFetchTrackerRef.current;
        const pending = tracker.getPending();
        const decision = decideCameraPanFetch({
          region,
          lastBbox: pending ? pending.bbox : lastCameraBboxRef.current,
          routeBbox: computeCameraBboxRef.current(),
          coversRoute: pending ? pending.coversRoute : cameraBboxCoversRouteRef.current,
        });
        if (!decision) return; // still inside the fetched area — nothing to do.
        const { bbox } = decision;
        const seq = tracker.begin(decision);
        setCamerasLoading(true);
        fetchCameraReports(bbox).then((reports) => {
          if (tracker.isCurrent(seq)) setDriverReports(reports);
        });
        fetchCameras(bbox)
          .then((cams) => {
            if (!tracker.isCurrent(seq)) return;
            setCameras(cams);
            setCamerasLoaded(true);
            lastCameraBboxRef.current = bbox;
            cameraBboxCoversRouteRef.current = decision.coversRoute;
          })
          .catch(() => {/* keep cached cameras on transient failure */})
          .finally(() => {
            if (tracker.isCurrent(seq)) setCamerasLoading(false);
            tracker.settle(seq);
          });
      }, 600);
    },
    [],
  );

  // Clear any pending pan-refetch when the layer turns off or on unmount.
  useEffect(() => {
    if (!showCameras && cameraPanDebounceRef.current) {
      clearTimeout(cameraPanDebounceRef.current);
      cameraPanDebounceRef.current = null;
    }
    return () => {
      if (cameraPanDebounceRef.current) clearTimeout(cameraPanDebounceRef.current);
    };
  }, [showCameras]);

  // Camera counts belong to one specific alternatives array. Clear them before
  // painting a replacement route: a far-away pan may have left the loaded
  // camera set off-route, in which case the counts effect deliberately waits
  // for the route-bbox refetch rather than calculating against that set.
  // Without this reset, an old array can briefly badge the new route tabs.
  useLayoutEffect(() => {
    setCameraCounts([]);
  }, [routeAlternatives]);

  // Per-route camera counts — recompute when cameras/alternatives change.
  // Compute counts (all zero when no cameras) as long as a successful fetch has
  // settled while the layer is on, so '📷 0 · no cameras' badges can appear.
  useEffect(() => {
    if (!showCameras || !camerasLoaded || routeAlternatives.length < 2) {
      setCameraCounts([]);
      return;
    }
    // A pan-refetch may have replaced `cameras` with a far-away area's set
    // (driver browsing another city). Counting THAT set against the route
    // would flash bogus '📷 0' badges — keep the previous route-derived
    // counts until a route-covering fetch lands again.
    if (!cameraBboxCoversRouteRef.current) return;
    setCameraCounts(
      routeAlternatives.map((alt) => countCamerasNearRoute(cameras, alt.coords)),
    );
  }, [showCameras, camerasLoaded, cameras, routeAlternatives]);

  // Cap the number of camera markers actually rendered — thousands of Leaflet
  // circleMarkers / native pins would tank the frame rate. Keep the 300 nearest
  // to the current map/route center. Recomputed only when cameras or the center
  // inputs change.
  const visibleCameras = useMemo<AlprCamera[]>(() => {
    const MAX_MARKERS = 300;
    if (cameras.length <= MAX_MARKERS) return cameras;
    // Center: prefer the active route midpoint, else selected alternative, else
    // origin, else destination.
    const centerRoute = route ?? routeAlternatives[selectedRouteIdx] ?? routeAlternatives[0];
    let center: { latitude: number; longitude: number } | null = null;
    if (centerRoute && centerRoute.coords.length) {
      center = centerRoute.coords[Math.floor(centerRoute.coords.length / 2)];
    } else if (origin) {
      center = { latitude: origin.latitude, longitude: origin.longitude };
    } else if (destination) {
      center = { latitude: destination.lat, longitude: destination.lon };
    }
    if (!center) return cameras.slice(0, MAX_MARKERS);
    const cLat = center.latitude;
    const cLon = center.longitude;
    // Rank by squared planar delta (cheap; monotonic with true distance here).
    return [...cameras]
      .sort((a, b) => {
        const da = (a.lat - cLat) ** 2 + (a.lon - cLon) ** 2;
        const db = (b.lat - cLat) ** 2 + (b.lon - cLon) ** 2;
        return da - db;
      })
      .slice(0, MAX_MARKERS);
  }, [cameras, route, routeAlternatives, selectedRouteIdx, origin, destination]);

  // Shared route-selection logic — used by the route tabs and the on-demand
  // "camera-free route" suggestion so both take the same code path (quip,
  // timing, step reset, map fit).
  const handleSelectRoute = useCallback((idx: number) => {
    routeTapGuardRef.current = Date.now(); // don't let this tap close the preview
    if (idx === selectedRouteIdx) return;
    setSelectedRouteIdx(idx);
    if (voiceTurnBusyRef.current) {
      pendingRouteQuipRef.current =
        companionCharacterRef.current === 'karen' && travelModeRef.current === 'driving'
          ? getRouteQuip(idx)
          : 'Route updated.';
    } else {
      speakAiLine(
        'route_preview',
        `The driver just switched to route option ${idx + 1} on the route tabs. React to their choice.`,
        companionCharacterRef.current === 'karen' && travelModeRef.current === 'driving'
          ? getRouteQuip(idx)
          : 'Route updated.',
      );
    }
    const alt = routeAlternatives[idx];
    if (alt) {
      setRoute(alt);
      setRemainingSeconds(alt.durationSeconds);
      setRemainingMeters(alt.distanceMeters);
      setNextStepIdx(0);
      setTimeout(() => {
        interruptIntroForRouteFitRef.current();
        markProgrammaticCameraMove();
        mapRef.current?.fitToCoordinates(alt.coords, {
          edgePadding: { top: 120, bottom: 260, left: 60, right: 60 },
          animated: true,
        });
      }, 200);
    }
  }, [selectedRouteIdx, routeAlternatives, speakAiLine]);

  // On-demand "camera-free route" suggestion — NEVER automatic. Uses the
  // already-loaded alternatives + cameraCounts; computes/fetches nothing new.
  const suggestCameraFreeRoute = useCallback(() => {
    if (cameraCounts.length < 2 || cameraCounts.length !== routeAlternatives.length) return;
    // Find the alternative with the fewest cameras.
    let minIdx = 0;
    for (let i = 1; i < cameraCounts.length; i++) {
      if (cameraCounts[i] < cameraCounts[minIdx]) minIdx = i;
    }
    if (minIdx === selectedRouteIdx) {
      showAlert("You're already on the route with the fewest ALPR detectors");
      return;
    }
    const currentCount = cameraCounts[selectedRouteIdx];
    const bestCount = cameraCounts[minIdx];
    const cur = routeAlternatives[selectedRouteIdx];
    const best = routeAlternatives[minIdx];
    // Duration delta relative to the current route (positive = slower).
    const deltaSec = best.durationSeconds - cur.durationSeconds;
    const sign = deltaSec >= 0 ? '+' : '−';
    const deltaLabel = `${sign}${formatDuration(Math.abs(deltaSec))}`;
    const camPhrase = `passes ${bestCount} camera${bestCount === 1 ? '' : 's'} instead of ${currentCount}`;
    showConfirm({
      title: 'Alternate route found',
      message: `This route ${camPhrase} (${deltaLabel}).`,
      confirmText: 'Switch route',
      cancelText: 'Cancel',
      onConfirm: () => handleSelectRoute(minIdx),
    });
  }, [cameraCounts, routeAlternatives, selectedRouteIdx, handleSelectRoute]);

  // Report a camera at the current location — feeds the DeFlock/OSM queue.
  const reportCameraHere = useCallback(() => {
    const pos =
      carPosRef.current ??
      (originRef.current
        ? { latitude: originRef.current.latitude, longitude: originRef.current.longitude }
        : null) ??
      (destinationRef.current
        ? { latitude: destinationRef.current.lat, longitude: destinationRef.current.lon }
        : null);
    if (!pos) {
      showAlert('Could not send the report');
      return;
    }
    // Derive a heading toward the upcoming step when navigating (no dedicated
    // compass source exists); otherwise leave direction undefined.
    let direction: number | undefined;
    if (driveMode !== 'none') {
      const step = nextStep;
      if (step) {
        const dLon = (step.lon - pos.longitude) * (Math.PI / 180);
        const y = Math.sin(dLon) * Math.cos(step.lat * (Math.PI / 180));
        const x =
          Math.cos(pos.latitude * (Math.PI / 180)) * Math.sin(step.lat * (Math.PI / 180)) -
          Math.sin(pos.latitude * (Math.PI / 180)) *
            Math.cos(step.lat * (Math.PI / 180)) *
            Math.cos(dLon);
        const bearing = (Math.atan2(y, x) * 180) / Math.PI;
        direction = (bearing + 360) % 360;
      }
    }
    showConfirm({
      title: 'Report an ALPR detector here?',
      message: 'This marks a license plate reader at your current location and adds it to the community map.',
      confirmText: 'Report',
      cancelText: 'Cancel',
      onConfirm: async () => {
        const res = await reportCamera({
          lat: pos.latitude,
          lon: pos.longitude,
          ...(direction !== undefined ? { direction } : {}),
        });
        if (res.ok) {
          setDriverReports((prev) => {
            if (prev.some((p) => p.id === res.report.id)) {
              return prev.map((p) => (p.id === res.report.id ? res.report : p));
            }
            return [res.report, ...prev];
          });
          showAlert('Reported — thanks for scouting!');
        } else if (res.rateLimited) {
          showAlert('Easy there — too many reports for now');
        } else {
          showAlert('Could not send the report');
        }
      },
    });
  }, [driveMode, nextStep]);

  // Traversed slice of the active route — coords from the start up to the
  // point nearest the car, drawn dimmed so the road "burns down" behind you.
  // Progress is MONOTONIC and searched in a bounded window ahead of the last
  // index (never a full-route scan per GPS tick, and never jumping to a later
  // overlapping/parallel segment). The polyline array is only rebuilt when the
  // progress index actually advances, so bridge traffic stays minimal.
  const traversedProgressRef = useRef({ routeId: null as unknown, idx: 0 });
  const traversedIdx = useMemo(() => {
    if (!route || !carPos || driveMode === 'none') return 0;
    const coords = route.coords;
    if (traversedProgressRef.current.routeId !== coords) {
      traversedProgressRef.current = { routeId: coords, idx: 0 };
    }
    // Prefer the along-route projection (#bulletproofing): the GPS handler
    // already computed the driver's exact along-route meters — deriving the
    // dimmed portion from it can neither lag on dense geometry (60-vertex
    // window exhausted) nor jump to a parallel pass of a folded route.
    const along = lastAlongRef.current;
    const cum = progressForRoute(route).cum;
    if (along != null && cum.length === coords.length && coords.length > 1) {
      let lo = 0;
      let hi = cum.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1; // last vertex at-or-before `along`
        if (cum[mid]! <= along) lo = mid;
        else hi = mid - 1;
      }
      // Monotonic guard: never move the dim boundary backwards on GPS noise.
      const idx = Math.max(lo, traversedProgressRef.current.idx);
      traversedProgressRef.current.idx = idx;
      return idx;
    }
    const start = traversedProgressRef.current.idx;
    const end = Math.min(coords.length, start + 60); // bounded look-ahead window
    let best = start;
    let bestD = Infinity;
    for (let i = start; i < end; i++) {
      const dLat = coords[i].latitude - carPos.latitude;
      const dLon = coords[i].longitude - carPos.longitude;
      const d = dLat * dLat + dLon * dLon;
      if (d < bestD) { bestD = d; best = i; }
    }
    traversedProgressRef.current.idx = best;
    return best;
  }, [route, carPos, driveMode]);
  const traversedCoords = useMemo(() => {
    if (!route || traversedIdx < 1) return [];
    return route.coords.slice(0, traversedIdx + 1);
  }, [route, traversedIdx]);

  // Live traffic bands (#google-parity): coordinate slices for the amber/red
  // congestion overlays. Server pre-clamps indices to the coords range and
  // ships only SLOW/TRAFFIC_JAM; the defensive slice guards a malformed payload.
  const trafficSegments = useMemo(() => {
    if (!route?.trafficIntervals?.length) return [];
    const n = route.coords.length;
    return route.trafficIntervals
      .filter((iv) => iv.start >= 0 && iv.end > iv.start && iv.end < n)
      .map((iv) => ({
        coordinates: route.coords.slice(iv.start, iv.end + 1),
        speed: iv.speed,
      }));
  }, [route]);

  // Animated direction chevrons (#1123) — a handful of chevron Markers slide
  // along the route ahead of the car on a slow phase tick, Waze-style. Config
  // scales down (and disables) by route size; native-only, since Leaflet web
  // markers can't rotate and would just spam pins.
  // Low-end hardware disable — real device capability signal (RAM / year
  // class from expo-device), evaluated once. Pure heuristic lives in
  // routeChevrons.ts so it's unit-tested without native modules.
  const lowEndDevice = useMemo(
    () =>
      isLowEndDevice({
        totalMemory: Device.totalMemory,
        deviceYearClass: Device.deviceYearClass,
      }),
    [],
  );
  const chevronConfig = useMemo(
    () => chevronConfigFor(Platform.OS === 'web' ? 0 : route?.coords.length ?? 0, lowEndDevice),
    [route, lowEndDevice],
  );
  const routeCumDist = useMemo(
    () => (route && chevronConfig.enabled ? buildCumulativeDistances(route.coords) : null),
    [route, chevronConfig.enabled],
  );
  const [chevronPhase, setChevronPhase] = useState(0);
  useEffect(() => {
    if (driveMode === 'none' || !chevronConfig.enabled) return;
    const id = setInterval(
      () => setChevronPhase((p) => (p + 0.25) % 1),
      chevronConfig.tickMs,
    );
    return () => clearInterval(id);
  }, [driveMode, chevronConfig]);
  const chevronPoints = useMemo(() => {
    if (!route || !routeCumDist || driveMode === 'none' || !chevronConfig.enabled) return [];
    return computeChevronPositions(route.coords, routeCumDist, traversedIdx, chevronPhase, chevronConfig);
  }, [route, routeCumDist, driveMode, chevronConfig, traversedIdx, chevronPhase]);

  // The maneuver AFTER the current one — powers the "and then" chip in the HUD.
  const thenStep = useMemo(() => {
    if (!route || !nextStep) return null;
    const idx = route.steps.indexOf(nextStep);
    return idx >= 0 && idx + 1 < route.steps.length ? route.steps[idx + 1] : null;
  }, [route, nextStep]);

  // ---------- render ----------

  return (
    <View style={styles.root}>
      {/* full-bleed map — wrapped in GestureDetector for reliable double-tap
           capture (#double-tap-fix).  The RNGH double-tap gesture intercepts
           the second tap on Android before the native map zoom can consume it.
           Pan, pinch, and single-tap events are unaffected. */}
      <GestureDetector gesture={mapDoubleTapGesture}>
      <MapView
        ref={mapRef}
        style={StyleSheet.absoluteFill}
        // Disable MapKit's built-in double-tap zoom on iOS so both taps
        // reach onPress and the timer-based double-tap detection works.
        // On Android this prop has no effect; the RNGH gesture above
        // handles the second tap there (#double-tap-fix).
        zoomTapEnabled={false}
        // Android (#double-tap-android): the native map's own double-tap
        // recognizer beats the RNGH overlay gesture, so the second tap never
        // reaches onPress OR the RNGH detector — this native event is the
        // only reliable double-tap signal on Android. handleMapDoubleTap
        // dedupes, so iOS firing both paths is harmless.
        onDoublePress={handleMapDoubleTap}
        initialRegion={{
          // Use real location when available; keep tight zoom so the
          // whole-USA view never flashes — auto-zoom corrects within 400ms.
          latitude: origin?.latitude ?? 39.5,
          longitude: origin?.longitude ?? -98.35,
          latitudeDelta: 0.08,
          longitudeDelta: 0.08,
        }}
        userInterfaceStyle="light"
        showsBuildings={mapDetails.buildings}
        pitchEnabled
        mapType={mapType}
        customMapStyle={mapType === 'standard' ? SHOTGUN_MAP_STYLE : undefined}
        showsTraffic={mapDetails.traffic}
        showsUserLocation={driveMode === 'none'}
        onRegionChangeComplete={handleCameraRegionChange}
        onPanDrag={handleMapPanDrag}
        onPoiClick={handlePoiClick}
        onPress={(e: any) => {
          // Street View layer: tapping the map opens Google Street View there.
          if (mapPrefsRef.current.streetView) {
            const ne = e?.nativeEvent?.coordinate as { latitude: number; longitude: number } | undefined;
            const ll = e?.latlng as { lat: number; lng: number } | undefined;
            const coord = ne ?? (ll ? { latitude: ll.lat, longitude: ll.lng } : undefined);
            if (coord) {
              Linking.openURL(
                `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${coord.latitude},${coord.longitude}`,
              ).catch(() => {});
              return;
            }
          }
          // Keyboard open? First tap ONLY retracts it — it must never eat the
          // route preview along with it (#keyboard-tap): drivers tap the map
          // to dismiss the keyboard and were losing their whole route.
          if (keyboardVisibleRef.current) {
            Keyboard.dismiss();
            return;
          }
          // Pre-drive route preview showing? A map tap still means "close the
          // preview" (#route-preview-back) — never "open the mic".
          if (driveModeRef.current === 'none' && destinationRef.current) {
            dismissRoutePreview();
            return;
          }
          // Search results dropdown open? Tap dismisses it — never the mic.
          if (resultsOpenRef.current) {
            setResults([]);
            return;
          }
          // Whole-map talk toggle — ALWAYS on, not just while navigating
          // (#map-tap-talk): single tap = your turn (hushes her if needed,
          // mic opens green); double tap = end the conversation when she's
          // live, or invite HER to talk when all is quiet. Guarded against
          // map play: pan/pinch/zoom gestures suppress taps briefly. Buttons,
          // pills, sheets and menus sit on top of the map and capture their
          // own touches; POI taps arrive via onPoiClick, markers via their
          // own onPress — both keep their existing behavior.
          onMapTalkTap();
        }}
      >
        {/* Map details tile overlays: transit map / cycling routes. */}
        {mapDetails.transit && (
          <UrlTile
            urlTemplate="https://tileserver.memomaps.de/tilegen/{z}/{x}/{y}.png"
            maximumZ={18}
            // Below every route polyline (alt routes start at zIndex 1) — an
            // opaque tile layer at the same z can cover the route on Android.
            // NOTE: never pass `opacity` here — setting it flips react-native-maps
            // Android onto a buggy canvas tile path and the layer never renders.
            zIndex={-1}
          />
        )}
        {mapDetails.bicycling && (
          <UrlTile
            urlTemplate="https://tile.waymarkedtrails.org/cycling/{z}/{x}/{y}.png"
            maximumZ={18}
            zIndex={-1}
          />
        )}
        {/* Alternative routes — Google-style: grey lines you tap to switch.
            Drawn before the selected route so the active one sits on top. */}
        {driveMode === 'none' && routeAlternatives.length > 1 &&
          routeAlternatives.map((alt, i) =>
            i === selectedRouteIdx ? null : (
              <Polyline
                key={`alt-route-${i}`}
                coordinates={alt.coords}
                strokeColor={c.routeAlt}
                strokeWidth={6}
                zIndex={1}
                tappable
                onPress={() => handleSelectRoute(i)}
              />
            ),
          )}
        {/* Signature route "tube" — darker outline stroke under a bright core
            (Waze-style), with the traversed portion dimmed behind the car. */}
        {route && travelMode === 'walking' && (
          <>
            {/* Walking: classic dotted-blue pedestrian line — no car "tube". */}
            <Polyline
              coordinates={route.coords}
              strokeColor={c.routeWalk}
              strokeWidth={7}
              lineCap="round"
              lineJoin="round"
              lineDashPattern={[1, 14]}
              zIndex={3}
            />
            {traversedCoords.length > 1 && (
              <Polyline
                coordinates={traversedCoords}
                strokeColor={c.routeWalkTraversed}
                strokeWidth={7}
                lineCap="round"
                lineJoin="round"
                lineDashPattern={[1, 14]}
                zIndex={4}
              />
            )}
          </>
        )}
        {route && travelMode !== 'walking' && (
          <>
            {/* Equal-z overlay order is arbitrary on Google renderers, so the
                tube layers carry explicit ascending zIndex values. */}
            <Polyline
              coordinates={route.coords}
              strokeColor={c.routeOutline}
              strokeWidth={11}
              lineCap="round"
              lineJoin="round"
              zIndex={2}
            />
            <Polyline
              coordinates={route.coords}
              strokeColor={c.route}
              strokeWidth={6}
              lineCap="round"
              lineJoin="round"
              zIndex={3}
            />
            {/* Live traffic bands (#google-parity): amber = slow, red = jam,
                drawn over the bright core so congestion is visible at a
                glance; NORMAL stretches stay the base route color. */}
            {trafficSegments.map((seg, i) => (
              <Polyline
                key={`traffic-${i}-${seg.speed}`}
                coordinates={seg.coordinates}
                strokeColor={seg.speed === 'TRAFFIC_JAM' ? c.trafficJam : c.trafficSlow}
                strokeWidth={6}
                lineCap="round"
                lineJoin="round"
                zIndex={4}
              />
            ))}
            {traversedCoords.length > 1 && (
              <Polyline
                coordinates={traversedCoords}
                strokeColor={c.routeTraversed}
                strokeWidth={6}
                lineCap="round"
                lineJoin="round"
                zIndex={5}
              />
            )}
            {/* Animated direction chevrons flowing along the route ahead of
                the car (#1123). Keyed by slot so the same Marker instance
                slides forward instead of re-mounting each tick. */}
            {chevronPoints.map((p) => (
              <Marker
                key={`route-chevron-${p.slot}`}
                coordinate={{ latitude: p.latitude, longitude: p.longitude }}
                anchor={{ x: 0.5, y: 0.5 }}
                flat
                rotation={p.bearing}
                tracksViewChanges={false}
              >
                <View style={styles.routeChevron}>
                  <Feather name="chevron-up" size={13} color="#ffffff" />
                </View>
              </Marker>
            ))}
            {/* Glow dot marking the upcoming maneuver point — the route's
                "direction indicator" the eye travels toward. */}
            {driveMode !== 'none' && nextStep && (
              <Marker
                coordinate={{ latitude: nextStep.lat, longitude: nextStep.lon }}
                anchor={{ x: 0.5, y: 0.5 }}
                tracksViewChanges={false}
              >
                <View style={styles.maneuverGlowOuter}>
                  <View style={styles.maneuverGlowInner} />
                </View>
              </Marker>
            )}
          </>
        )}
        {/* Destination preview pin — dropped while the profile card is open,
            before the driver commits to Directions. */}
        {driveMode === 'none' && !destination && profilePlace && (
          <Marker
            coordinate={{ latitude: profilePlace.lat, longitude: profilePlace.lon }}
            pinColor={c.primary}
            webVariant="destination"
            color={c.primary}
            title={profilePlace.shortName}
          />
        )}
        {/* Intermediate stop pins on a multi-stop trip */}
        {stops.map((s, i) => (
          <Marker
            key={`stop-${i}-${s.lat}-${s.lon}`}
            coordinate={{ latitude: s.lat, longitude: s.lon }}
            title={`Stop ${i + 1}: ${s.shortName}`}
            webVariant="parking"
            tracksViewChanges={false} // static badge — never re-rasterize (#nav-flicker)
          >
            <View style={styles.stopPin}>
              <Text style={styles.stopPinText}>{i + 1}</Text>
            </View>
          </Marker>
        ))}
        {destination && (
          <Marker
            coordinate={{ latitude: destination.lat, longitude: destination.lon }}
            pinColor={c.primary}
            webVariant="destination"
            color={c.primary}
            title={destination.shortName}
          />
        )}
        {carPos && driveMode !== 'none' && (
          <AnimatedPuckMarker
            coordinate={carPos}
            title="You, allegedly driving"
            webVariant="car"
            anchor={{ x: 0.5, y: 0.5 }}
            flat
            rotation={carHeading}
            // Always draw above route polylines/other markers — the driver
            // must never lose their own position under map decorations.
            zIndex={9999}
            // Custom-view markers default to re-rasterizing every frame on
            // Android — with per-second GPS updates that redraw makes the
            // whole map surface flicker/lighten briefly (#nav-flicker). The
            // puck's look is static; only position/rotation change (native).
            // Kept true for a short warm-up after drive start so the icon is
            // never snapshotted blank (#puck-visible), then frozen.
            tracksViewChanges={puckTracksViews}
          >
            {/* Elevated car puck — soft halo ring + shadowed core, reads as a
                vehicle hovering over the road instead of a flat dot. */}
            <View style={styles.puckHalo}>
              <View style={styles.puckCore}>
                <Feather name="navigation-2" size={26} color="#1A73E8" />
              </View>
            </View>
          </AnimatedPuckMarker>
        )}
        {/* parked-car pin — where the car was left.
            Android note (#959): native callout bubbles don't re-render while open,
            so the "X mi away" line freezes at tap-time. Keying the Marker by the
            formatted distance label remounts it whenever the displayed value
            actually changes (0.1 mi / ft granularity), forcing a fresh callout.
            iOS re-renders open callouts on prop change, so a stable key avoids
            needlessly closing the bubble there. */}
        {parkingSpot && (
          <Marker
            key={
              Platform.OS === 'android'
                ? `parked-${parkingDistanceStale ? 'updating' : parkingDistanceLabel ?? 'unknown'}`
                : 'parked'
            }
            coordinate={{ latitude: parkingSpot.latitude, longitude: parkingSpot.longitude }}
            // Web-only: render a blue "P" divIcon instead of the default red dot
            // (native ignores this prop and uses the <View> child below).
            webVariant="parking"
            // When a photo exists, tapping the pin opens the same info sheet as
            // the Find My Car chip (#954) — so omit the text callout entirely
            // (title/description would pop a callout bubble over the sheet).
            // With no photo, keep the plain text callout as before.
            {...(parkingSpot.photoUri
              ? { onPress: () => setParkingInfoVisible(true) }
              : {
                  title: 'Your parked car',
                  description: [
                    `Parked ${new Date(parkingSpot.savedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`,
                    parkingDistanceStale
                      ? 'Location updating…'
                      : parkingDistanceLabel ? `${parkingDistanceLabel} away` : undefined,
                    parkingSpot.note,
                  ].filter(Boolean).join(' · '),
                })}
          >
            <View style={styles.parkingPin}>
              <Text style={styles.parkingPinText}>P</Text>
            </View>
          </Marker>
        )}
        {/* hazard pins — non-jerk (#43) */}
        {hazards.filter((h) => h.kind !== 'jerk').map((h) => (
          <Marker
            key={h.id}
            coordinate={{ latitude: h.lat, longitude: h.lon }}
            title={HAZARD_META[h.kind].label}
            description={h.note ?? `${h.reports} report${h.reports !== 1 ? 's' : ''}`}
            pinColor={HAZARD_META[h.kind].color}
            onPress={() => setConfirmedHazard(h)}
          />
        ))}
        {/* single jerk pins — truly lone reports (#102) */}
        {singleJerks.map((h) => (
          <Marker
            key={h.id}
            coordinate={{ latitude: h.lat, longitude: h.lon }}
            title={HAZARD_META.jerk.label}
            description={h.note ?? `${h.reports} report${h.reports !== 1 ? 's' : ''}`}
            pinColor={HAZARD_META.jerk.color}
          />
        ))}
        {/* jerk cluster pins — total reports > 1 within 200m (#102) */}
        {jerkClusters.map((cl) => (
          <Marker
            key={cl.id}
            coordinate={{ latitude: cl.lat, longitude: cl.lon }}
            title={`🤬 Jerk Hotspot (${cl.totalReports} reports)`}
            description={
              cl.notes.length > 0
                ? cl.notes.join(' • ')
                : `${cl.totalReports} jerk driver reports nearby`
            }
          >
            <JerkClusterBadge cl={cl} />
          </Marker>
        ))}
        {/* ALPR camera pins — known license-plate readers (DeFlock/OSM).
            Capped to the 300 nearest to center via `visibleCameras`. */}
        {showCameras && visibleCameras.length > 0 && visibleCameras.map((cam) => (
          <Marker
            key={`cam-${cam.id}`}
            coordinate={{ latitude: cam.lat, longitude: cam.lon }}
            title="License plate reader"
            description={cam.operator ? `Operator: ${cam.operator}` : undefined}
            color="#7c3aed"
          >
            <View style={styles.cameraDot}>
              <Feather name="video" size={12} color="#fff" />
            </View>
          </Marker>
        ))}
        {/* Driver-reported (unverified) camera pins — lighter purple, rendered
            uncapped since they're few. */}
        {showCameras && driverReports.length > 0 && driverReports.map((rep) => (
          <Marker
            key={`camrep-${rep.id}`}
            coordinate={{ latitude: rep.lat, longitude: rep.lon }}
            title="Driver-reported camera"
            description={rep.note ? `Pending verification · ${rep.note}` : 'Pending verification'}
            color="#a78bfa"
          >
            <View style={styles.cameraReportDot}>
              <Feather name="video" size={12} color="#fff" />
            </View>
          </Marker>
        ))}
      </MapView>
      </GestureDetector>

      {/* Shotgun Buddy discovery banner — shown once to pre-wizard users */}
      {showWizardBanner && driveMode === 'none' && (
        <View style={[styles.wizardBanner, { top: insets.top + webTop + 8 }]}>
          <Pressable
            style={styles.wizardBannerBody}
            onPress={() => {
              AsyncStorage.setItem(SHOTGUN_BUDDY_PROMPTED_KEY, '1').catch(() => {});
              setShowWizardBanner(false);
              router.push('/(wizard)/step1' as any);
            }}
          >
            <Text style={styles.wizardBannerEmoji}>🚗</Text>
            <View style={styles.wizardBannerText}>
              <Text style={styles.wizardBannerTitle}>Meet your Shotgun Buddy!</Text>
              <Text style={styles.wizardBannerSub}>Tap to customize your companion →</Text>
            </View>
          </Pressable>
          <Pressable
            testID="wizard-banner-dismiss"
            hitSlop={12}
            onPress={() => {
              AsyncStorage.setItem(SHOTGUN_BUDDY_PROMPTED_KEY, '1').catch(() => {});
              setShowWizardBanner(false);
            }}
            style={styles.wizardBannerClose}
          >
            <Feather name="x" size={16} color="#fff" />
          </Pressable>
        </View>
      )}

      {/* rager remembers card (#46) — shown on mount if past mistakes exist */}
      {showRagerRemembers && pastMistakes.length > 0 && driveMode === 'none' && (
        <View style={[styles.savedBar, { top: insets.top + webTop + (query ? 64 : 56) + 8 }]}>
          <RagerRemembersCard
            mistakes={pastMistakes}
            onDismiss={() => setShowRagerRemembers(false)}
          />
        </View>
      )}

      {/* trip report card (#45) */}
      <TripReportCard
        visible={showTripReport}
        trip={tripReport}
        onDismiss={() => { setShowTripReport(false); setTripReport(null); }}
        onDriveAgain={() => {
          // Dismiss the report card but keep destination, route, query, and
          // routeAlternatives so the route sheet reappears for the same place.
          // rageScore / wrongTurns / speedingEvents were already reset to 0 by
          // stopDrive, so the next drive starts clean.
          setShowTripReport(false);
          setTripReport(null);
          setResults([]);
        }}
        onGoSomewhereNew={() => {
          // Clear destination, route, and search query so the user lands on
          // the idle search state ready to pick a new place.
          // rageScore / wrongTurns / speedingEvents were already reset to 0 by
          // stopDrive, so the next drive starts clean.
          setShowTripReport(false);
          setTripReport(null);
          setDestination(null);
          setRoute(null);
          setRouteAlternatives([]);
          setStops([]);
          setModeEtas({});
          setQuery('');
          setResults([]);
        }}
      />

      {/* hazard confirm callout (#73) — "Still there?" */}
      {confirmedHazard && (
        <Pressable
          style={styles.hazardCalloutOverlay}
          onPress={() => setConfirmedHazard(null)}
        >
          <Pressable style={styles.hazardCallout} onPress={(e) => e.stopPropagation()}>
            <Text style={styles.hazardCalloutEmoji}>
              {HAZARD_META[confirmedHazard.kind].emoji}
            </Text>
            <Text style={styles.hazardCalloutTitle}>
              {HAZARD_META[confirmedHazard.kind].label}
            </Text>
            <Text style={styles.hazardCalloutSub}>Still there?</Text>
            <View style={styles.hazardCalloutRow}>
              <Pressable
                testID="hazard-confirm-btn"
                style={styles.hazardConfirmBtn}
                onPress={async () => {
                  const h = confirmedHazard;
                  setConfirmedHazard(null);
                  await confirmHazard(h.id);
                  // Refresh hazards list so the reset createdAt is reflected (with retry)
                  if (origin) {
                    refreshHazards(origin.latitude, origin.longitude);
                  }
                  speakAiLine(
                    'hazard_confirmed',
                    'The driver just confirmed a reported road hazard is still there, helping other drivers.',
                    'Thanks — hazard confirmed.',
                  );
                }}
              >
                <Text style={styles.hazardConfirmBtnText}>👍 Still there</Text>
              </Pressable>
              <Pressable
                testID="hazard-gone-btn"
                style={styles.hazardDismissBtn}
                onPress={async () => {
                  const h = confirmedHazard;
                  setConfirmedHazard(null);
                  const expiresAt = Date.now() + 5 * 60 * 1000;
                  suppressedHazardIdsRef.current.set(h.id, expiresAt);
                  setHazards((prev) => prev.filter((hz) => hz.id !== h.id));
                  suppressedHazardCellsRef.current.set(cellKeyFor(h.lat, h.lon), expiresAt);
                  await deleteHazard(h.id);
                  speakAiLine(
                    'hazard_gone',
                    'The driver just reported that a road hazard is gone, so you are removing it from the map.',
                    "Got it — removing it from the map.",
                  );
                }}
              >
                <Text style={styles.hazardDismissBtnText}>Gone</Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      )}

      {/* ── Parking note / photo modal ── */}
      <Modal
        visible={parkingNoteVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setParkingNoteVisible(false)}
      >
        <Pressable
          style={styles.parkingNoteBackdrop}
          onPress={() => setParkingNoteVisible(false)}
        />
        <View style={styles.parkingNoteSheet}>
          <Text style={styles.parkingNoteTitle}>Add a parking note</Text>
          <Text style={styles.parkingNoteSubtitle}>
            Level, row, or anything that'll help you find your car later
          </Text>
          <TextInput
            style={styles.parkingNoteInput}
            placeholder="e.g. Level 3, Row B"
            placeholderTextColor="#9ca3af"
            value={parkingNoteText}
            onChangeText={setParkingNoteText}
            maxLength={120}
            returnKeyType="done"
            autoFocus
          />
          {parkingNotePhoto ? (
            <View style={styles.parkingNotePhotoRow}>
              <Image
                source={{ uri: parkingNotePhoto }}
                style={styles.parkingNotePhotoThumb}
              />
              <Pressable
                onPress={() => setParkingNotePhoto(null)}
                style={styles.parkingNotePhotoRemove}
              >
                <Text style={styles.parkingNotePhotoRemoveText}>Remove photo</Text>
              </Pressable>
            </View>
          ) : (
            <Pressable
              style={styles.parkingNotePhotoBtn}
              onPress={async () => {
                const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
                if (status !== 'granted') {
                  const cam = await ImagePicker.requestCameraPermissionsAsync();
                  if (cam.status !== 'granted') {
                    Alert.alert('Permission needed', 'Allow camera or photo library access to attach a photo.');
                    return;
                  }
                  const result = await ImagePicker.launchCameraAsync({ quality: 0.7, allowsEditing: false });
                  if (!result.canceled && result.assets[0]) {
                    setParkingNotePhoto(result.assets[0].uri);
                  }
                  return;
                }
                Alert.alert(
                  'Add a photo',
                  '',
                  [
                    {
                      text: 'Take photo',
                      onPress: async () => {
                        const cam = await ImagePicker.requestCameraPermissionsAsync();
                        if (cam.status !== 'granted') {
                          Alert.alert('Permission needed', 'Allow camera access to take a photo.');
                          return;
                        }
                        const result = await ImagePicker.launchCameraAsync({ quality: 0.7, allowsEditing: false });
                        if (!result.canceled && result.assets[0]) {
                          setParkingNotePhoto(result.assets[0].uri);
                        }
                      },
                    },
                    {
                      text: 'Choose from library',
                      onPress: async () => {
                        const result = await ImagePicker.launchImageLibraryAsync({ quality: 0.7, allowsEditing: false, mediaTypes: ImagePicker.MediaTypeOptions.Images });
                        if (!result.canceled && result.assets[0]) {
                          setParkingNotePhoto(result.assets[0].uri);
                        }
                      },
                    },
                    { text: 'Cancel', style: 'cancel' },
                  ],
                );
              }}
            >
              <Text style={styles.parkingNotePhotoBtnText}>📷  Add a photo</Text>
            </Pressable>
          )}
          <View style={styles.parkingNoteActions}>
            <Pressable
              style={[styles.parkingNoteBtn, styles.parkingNoteBtnSecondary]}
              onPress={() => setParkingNoteVisible(false)}
            >
              <Text style={styles.parkingNoteBtnSecondaryText}>Skip</Text>
            </Pressable>
            <Pressable
              style={[styles.parkingNoteBtn, styles.parkingNoteBtnPrimary]}
              onPress={async () => {
                const base = pendingParkingSpotRef.current;
                if (!base) { setParkingNoteVisible(false); return; }
                // The picker writes to the app *cache* dir, which the OS may
                // purge — copy to the durable document dir before persisting
                // so the photo survives days later (#952).
                const durablePhotoUri = parkingNotePhoto
                  ? await persistParkingPhoto(parkingNotePhoto)
                  : undefined;
                // If the copy to durable storage failed, the photo still
                // works this session but may vanish if the OS purges the
                // cache — warn the driver non-blockingly (#1005).
                if (durablePhotoUri && !isDurableParkingPhotoUri(durablePhotoUri)) {
                  setParkingPhotoAtRisk(true);
                  if (parkingPhotoAtRiskTimerRef.current) clearTimeout(parkingPhotoAtRiskTimerRef.current);
                  const timer = setTimeout(() => {
                    if (parkingPhotoAtRiskTimerRef.current !== timer) return;
                    parkingPhotoAtRiskTimerRef.current = null;
                    setParkingPhotoAtRisk(false);
                  }, 6000);
                  parkingPhotoAtRiskTimerRef.current = timer;
                }
                const updated: ParkingSpot = {
                  ...base,
                  note: parkingNoteText.trim() || undefined,
                  photoUri: durablePhotoUri,
                };
                setParkingSpot(updated);
                saveParkingSpot(updated).catch(() => {});
                pendingParkingSpotRef.current = null;
                setParkingNoteVisible(false);
              }}
            >
              <Text style={styles.parkingNoteBtnPrimaryText}>Save</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {/* ── "Your parked car" info sheet (shown when a photo is saved, #926) ── */}
      <Modal
        visible={parkingInfoVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setParkingInfoVisible(false)}
      >
        <Pressable
          style={styles.parkingNoteBackdrop}
          onPress={() => setParkingInfoVisible(false)}
        />
        {parkingSpot && (
          <View style={styles.parkingNoteSheet}>
            <Text style={styles.parkingNoteTitle}>Your parked car</Text>
            <Text style={styles.parkingNoteSubtitle}>
              {`Saved ${new Date(parkingSpot.savedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}${parkingSpot.source === 'auto' ? ' (auto at trip end)' : ''}${parkingDistanceStale ? ' · Location updating…' : parkingDistanceLabel ? ` · ${parkingDistanceLabel} away` : ''}`}
            </Text>
            {parkingSpot.photoUri && (
              <Pressable
                testID="parking-info-photo"
                onPress={() => setParkingPhotoViewerVisible(true)}
              >
                <Image
                  source={{ uri: parkingSpot.photoUri }}
                  style={styles.parkingInfoPhoto}
                  resizeMode="cover"
                />
              </Pressable>
            )}
            {!!parkingSpot.note && (
              <Text style={styles.parkingInfoNote}>{parkingSpot.note}</Text>
            )}
            <View style={styles.parkingNoteActions}>
              <Pressable
                style={[styles.parkingNoteBtn, styles.parkingNoteBtnPrimary]}
                onPress={() => {
                  setParkingInfoVisible(false);
                  walkToCar();
                }}
              >
                <Text style={styles.parkingNoteBtnPrimaryText}>🚶 Walk to my car</Text>
              </Pressable>
            </View>
            <View style={styles.parkingNoteActions}>
              <Pressable
                style={[styles.parkingNoteBtn, styles.parkingNoteBtnSecondary]}
                onPress={() => {
                  setParkingInfoVisible(false);
                  markParkingSpot();
                }}
              >
                <Text style={styles.parkingNoteBtnSecondaryText}>Update spot to here</Text>
              </Pressable>
              <Pressable
                style={[styles.parkingNoteBtn, styles.parkingNoteBtnSecondary]}
                onPress={() => {
                  setParkingInfoVisible(false);
                  setParkingSpot(null);
                  clearParkingSpot().catch(() => {});
                }}
              >
                <Text style={[styles.parkingNoteBtnSecondaryText, { color: '#ef4444' }]}>Clear spot</Text>
              </Pressable>
            </View>
          </View>
        )}
      </Modal>

      {/* fullscreen zoomable parking photo viewer (#953) */}
      <ParkingPhotoViewer
        visible={parkingPhotoViewerVisible}
        uri={parkingSpot?.photoUri ?? null}
        onClose={() => setParkingPhotoViewerVisible(false)}
      />

      {/* See My Buddy — companion portrait card */}
      <BuddyPortraitModal
        visible={showBuddyModal}
        profile={buddyProfile}
        portraitSource={buddyPortraitThumb}
        onPortraitError={handleBuddyPortraitError}
        onClose={() => setShowBuddyModal(false)}
      />

      {/* hazard report modal */}
      <HazardReportModal
        visible={showHazardModal}
        onDismiss={() => setShowHazardModal(false)}
        onReport={async (kind: HazardKind) => {
          setShowHazardModal(false);
          const pos = carPos ?? origin;
          if (!pos) return;
          const reported = await reportHazard(kind, pos.latitude, pos.longitude);
          // POST failed — skip refresh so no ghost pin appears on the map
          if (!reported) return void speak("Report failed to send. Try again in a moment.");
          // refresh hazards (with retry on failure)
          if (origin) {
            refreshHazards(origin.latitude, origin.longitude);
          }
          speakAiLine(
            'hazard_reported',
            `The driver just reported a road hazard (${HAZARD_META[kind].label}) to warn other drivers.`,
            `${HAZARD_META[kind].label} reported.`,
          );
        }}
      />

      {/* jerk report modal (#48) */}
      <JerkReportModal
        visible={showJerkModal}
        onDismiss={() => setShowJerkModal(false)}
        onReport={handleJerkReport}
      />

      {/* Walking "point me" mode — camera passthrough + compass arrow.
          visible is ANDed with an active walking drive so the modal can never
          outlive the trip (arriving/stopping closes it automatically). */}
      {Platform.OS !== 'web' && (
        <WalkCompassView
          visible={showWalkCompass && driveMode !== 'none' && travelMode === 'walking'}
          onClose={() => {
            // Manual close while the phone may still be raised — latch the
            // tilt gate shut so it can't pop right back open (#1169).
            tiltGateRef.current = suppressTiltGate(tiltGateRef.current);
            // Clear announced-step set so re-opening re-speaks the current step.
            arWalkSpokenStepRef.current = new Set<number>();
            setShowWalkCompass(false);
          }}
          pos={carPos}
          steps={route?.steps ?? []}
          nextStepIdx={nextStepIdx}
          destination={destination ? { latitude: destination.lat, longitude: destination.lon } : null}
          destinationName={destination?.shortName}
          onStepAnnounced={(stepIdx, instruction) => {
            // Set-based dedup: once a step is in the set it is never re-spoken,
            // even if GPS jitter flips the target back to a step near a corner.
            // Only commit after speak() accepts so a dropped line retries.
            if (arWalkSpokenStepRef.current.has(stepIdx)) return false;
            const accepted = speak(instruction, 'nav');
            if (accepted) arWalkSpokenStepRef.current.add(stepIdx);
            return accepted;
          }}
        />
      )}

      {/* ── JERK button — big rage-red pill during active navigation (#48) ── */}
      {/* Hidden in walking mode: pedestrians don't need jerk reports (#136) */}
      {driveMode !== 'none' && travelMode !== 'walking' && !inPipMode && !showJerkModal && (
        <Pressable
          testID="jerk-report-btn"
          style={[
            styles.jerkBtn,
            { bottom: controlsBottom + 12 },
          ]}
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
            setShowJerkModal(true);
          }}
        >
          <Text style={styles.jerkBtnText}>🤬 JERK</Text>
        </Pressable>
      )}

      {/* ── Walking "point me" pill — camera + compass arrow (native only).
             Takes the JERK button's spot; JERK is hidden while walking. ── */}
      {driveMode !== 'none' && travelMode === 'walking' && Platform.OS !== 'web' && !inPipMode && (
        <Pressable
          testID="walk-compass-btn"
          style={[styles.jerkBtn, { backgroundColor: '#2563eb', bottom: controlsBottom + 12 }]}
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
            // Sync the tilt gate so a manual open behaves exactly like a
            // tilt open — lowering the phone then closes it (#1169).
            tiltGateRef.current = { open: true, upCount: 0, downCount: 0, suppressed: false };
            setShowWalkCompass(true);
          }}
        >
          <Text style={styles.jerkBtnText}>🧭 POINT ME</Text>
        </Pressable>
      )}

      {/* ── OVERVIEW toggle — Google/Apple-style wide view: ~20 blocks, tilted
             3D buildings, still following the driver (#overview-cam) ── */}
      {driveMode !== 'none' && !inPipMode && (
        <Pressable
          testID="nav-overview-btn"
          style={[
            styles.jerkBtn,
            {
              backgroundColor: navOverview ? '#111827' : '#f9fafb',
              // Left-pill stack: JERK/POINT ME at +12, POKE at +66 — OVERVIEW
              // sits above both so no pill ever overlaps (#overview-cam).
              bottom: controlsBottom + 118,
            },
          ]}
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
            const next = !navOverview;
            setNavOverview(next);
            navOverviewRef.current = next; // tick callbacks read the ref
            const pos = carPosRef.current ?? originRef.current;
            if (pos) {
              mapRef.current?.animateCamera(
                { center: pos, heading: carHeadingRef.current, ...navCameraFor(travelModeRef.current, next) },
                { duration: 500 },
              );
            }
          }}
        >
          <Text style={[styles.jerkBtnText, { color: navOverview ? '#fff' : '#111827' }]}>
            {navOverview ? '🎯 STREET' : '🏙 OVERVIEW'}
          </Text>
        </Pressable>
      )}

      {/* ── Search along route (#power-features): "gas / coffee / food / EV on
             the way" pill during driving navigation; max-stops hides it ── */}
      {driveMode !== 'none' && travelMode === 'driving' && !inPipMode && stops.length < 5 && (
        <Pressable
          testID="along-route-btn"
          style={[styles.jerkBtn, { backgroundColor: '#0e7490', bottom: controlsBottom + 172 }]}
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
            setShowAlongRoute(true);
          }}
        >
          <Text style={styles.jerkBtnText}>⛽ ON THE WAY</Text>
        </Pressable>
      )}

      {driveMode !== 'none' && showAlongRoute && !inPipMode && (
        <View style={[styles.alongPanel, { bottom: controlsBottom + 12 }]} testID="along-route-panel">
          <View style={styles.alongHeader}>
            <Text style={styles.alongTitle}>{alongLabel ? `${alongLabel} on the way` : 'What do you need?'}</Text>
            <Pressable testID="along-route-close" onPress={closeAlongRoute} hitSlop={10}>
              <Feather name="x" size={18} color={c.mutedForeground} />
            </Pressable>
          </View>
          <View style={styles.alongChipRow}>
            {(
              [
                ['⛽ Gas', 'Gas', 'gas station'],
                ['☕ Coffee', 'Coffee', 'coffee shop'],
                ['🍔 Food', 'Food', 'fast food restaurant'],
                ['🔌 EV', 'EV charging', 'ev charging station'],
              ] as const
            ).map(([chip, label, q]) => (
              <Pressable
                key={label}
                testID={`along-chip-${label}`}
                style={[styles.alongChip, alongLabel === label && styles.alongChipActive]}
                onPress={() => runAlongSearch(label, q)}
              >
                <Text style={[styles.alongChipText, alongLabel === label && { color: '#fff' }]}>{chip}</Text>
              </Pressable>
            ))}
          </View>
          {alongLoading && <ActivityIndicator size="small" color={c.primary} style={{ marginVertical: 10 }} />}
          {!alongLoading && alongResults !== null && alongResults.length === 0 && (
            <Text style={styles.alongEmpty}>Nothing found along this route.</Text>
          )}
          {!alongLoading && alongResults !== null && alongResults.length > 0 && (
            <ScrollView style={styles.alongList} keyboardShouldPersistTaps="handled">
              {alongResults.map((res, i) => {
                // True detour: origin→stop→destination minus the live remaining
                // time on the current route. Missing data → no claim shown.
                const detourMin =
                  res.viaSeconds !== null && remainingSeconds > 0
                    ? Math.max(0, Math.round((res.viaSeconds - remainingSeconds) / 60))
                    : null;
                return (
                  <Pressable
                    key={`${res.lat},${res.lon},${i}`}
                    testID={`along-result-${i}`}
                    style={styles.alongRow}
                    onPress={() => handlePickAlongResult(res)}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={styles.alongName} numberOfLines={1}>{res.displayName}</Text>
                      <Text style={styles.alongAddr} numberOfLines={1}>{res.address}</Text>
                    </View>
                    {detourMin !== null && (
                      <Text style={styles.alongDetour}>{detourMin === 0 ? 'on route' : `+${detourMin} min`}</Text>
                    )}
                  </Pressable>
                );
              })}
            </ScrollView>
          )}
        </View>
      )}

      {/* ── Poke stays reachable during navigation — the idle tab bar is hidden
             while driving, so give the companion a compact pill next to JERK ── */}
      {driveMode !== 'none' && !inPipMode && (
        <Pressable
          testID="nav-poke-btn"
          style={[
            styles.navPokeBtn,
            { bottom: controlsBottom + (travelMode !== 'walking' ? 66 : 12) },
          ]}
          onPress={() => {
            if (navSpeakBusyRef.current || voiceTurnBusyRef.current) {
              // Still give visible feedback on web even when audio is busy —
              // silent nothing makes the driver think the button is broken.
              showPokeReaction("Hang on — I'm mid-sentence. Poke me again in a second!");
              return;
            }
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
            // Show the canned reaction line immediately as a visible toast so
            // web drivers see the companion's reply even when audio is silent.
            showPokeReaction(characterFallback('poke_karen_tap', rageLevel));
            fireEvent('poke_karen_tap');
          }}
        >
          <Text style={styles.navPokeBtnText}>👉 POKE</Text>
        </Pressable>
      )}

      {/* ── Google Maps-style top search bar + category chips (idle only) ── */}
      {driveMode === 'none' && (
        <View style={[styles.gmTopContainer, { top: insets.top + webTop + 10 }]}>
          {/* Search pill */}
          <View style={styles.gmSearchPill}>
            {pendingSaveSlot ? (
              /* slot-banner mode: emoji cue + a REAL input — a bare prompt with
                 no field left the driver unable to type an address (#save-slot-input) */
              <>
                <Text style={styles.gmSlotText}>
                  {pendingSaveSlot === 'home' ? '🏠' : '💼'}
                </Text>
                <TextInput
                  testID="slot-address-input"
                  style={styles.gmSearchInput}
                  placeholder={pendingSaveSlot === 'home' ? 'Search Home address' : 'Search Work address'}
                  placeholderTextColor="#9ca3af"
                  value={query}
                  onChangeText={onQueryChange}
                  returnKeyType="search"
                  onSubmitEditing={() => Keyboard.dismiss()}
                  autoFocus
                />
                <Pressable onPress={() => setPendingSaveSlot(null)} hitSlop={8} style={styles.gmIconBtn}>
                  <Feather name="x" size={18} color="#5f6368" />
                </Pressable>
              </>
            ) : (
              <>
                {buddyPortraitThumb != null ? (
                  <Image source={buddyPortraitThumb} onError={handleBuddyPortraitError} style={{ width: 32, height: 32, borderRadius: 16 }} />
                ) : isKarenCompanion ? (
                  <KarenLogo size={32} />
                ) : (
                  // Neutral placeholder until the profile resolves — never Karen's face.
                  <View style={{ width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: '#1f2937' }}>
                    <Feather name="user" size={18} color="#9ca3af" />
                  </View>
                )}
                <TextInput
                  testID="destination-input"
                  style={styles.gmSearchInput}
                  placeholder={isKarenCompanion ? 'Where to, genius?' : 'Where to?'}
                  placeholderTextColor="#9ca3af"
                  value={query}
                  onChangeText={onQueryChange}
                  returnKeyType="search"
                  onSubmitEditing={() => Keyboard.dismiss()}
                />
                {(searching || routing) && (
                  <ActivityIndicator size="small" color={c.primary} style={{ marginRight: 4 }} />
                )}
                <Pressable
                  testID="travel-mode-toggle"
                  onPress={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                    // cycle through all four modes: drive → walk → bike → transit
                    setTravelMode((m) =>
                      m === 'driving' ? 'walking'
                      : m === 'walking' ? 'bicycling'
                      : m === 'bicycling' ? 'transit'
                      : 'driving',
                    );
                  }}
                  style={styles.gmIconBtn}
                  accessibilityLabel={`Travel mode: ${travelMode} — tap to switch`}
                >
                  {travelMode === 'bicycling' ? (
                    <MaterialCommunityIcons name="bike" size={18} color={c.primary} />
                  ) : travelMode === 'transit' ? (
                    <MaterialCommunityIcons name="bus" size={18} color={c.primary} />
                  ) : (
                    <Feather
                      name={travelMode === 'driving' ? 'navigation' : 'user'}
                      size={18}
                      color={travelMode === 'walking' ? c.primary : '#5f6368'}
                    />
                  )}
                </Pressable>
                <View style={styles.gmDivider} />
                <Pressable
                  style={styles.gmProfileCircle}
                  onPress={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                    setShowSettings(true);
                  }}
                >
                  <Text style={styles.gmProfileText}>K</Text>
                </Pressable>
              </>
            )}
          </View>

          {/* Category quick-access chips */}
          {!query && !pendingSaveSlot && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.gmCategoryRow}
              contentContainerStyle={{ gap: 8, paddingHorizontal: 2 }}
            >
              {/* Return chip — one tap back to where you last started */}
              {lastDeparture && (
                <Pressable
                  key="return-shortcut"
                  style={[styles.gmCategoryChip, styles.gmCategoryChipSaved]}
                  onPress={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                    pickDestination(lastDeparture);
                  }}
                >
                  <Text style={styles.gmCategoryEmoji}>↩️</Text>
                  <Text style={[styles.gmCategoryText, styles.gmCategoryTextSaved]}>Return</Text>
                </Pressable>
              )}

              {/* Home shortcut — navigate home in one tap */}
              <Pressable
                key="home-shortcut"
                style={[styles.gmCategoryChip, saved.home && styles.gmCategoryChipSaved]}
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                  if (saved.home) {
                    pickDestination(saved.home);
                  } else {
                    setPendingSaveSlot('home');
                  }
                }}
              >
                <Text style={styles.gmCategoryEmoji}>🏠</Text>
                <Text style={[styles.gmCategoryText, saved.home && styles.gmCategoryTextSaved]}>
                  {saved.home ? 'Home' : 'Set Home'}
                </Text>
              </Pressable>

              {/* Work shortcut — navigate to work in one tap */}
              <Pressable
                key="work-shortcut"
                style={[styles.gmCategoryChip, saved.work && styles.gmCategoryChipSaved]}
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                  if (saved.work) {
                    pickDestination(saved.work);
                  } else {
                    setPendingSaveSlot('work');
                  }
                }}
              >
                <Text style={styles.gmCategoryEmoji}>💼</Text>
                <Text style={[styles.gmCategoryText, saved.work && styles.gmCategoryTextSaved]}>
                  {saved.work ? 'Work' : 'Set Work'}
                </Text>
              </Pressable>

              {/* Layers — dropdown of toggleable map overlays (ALPR detectors, …) */}
              <Pressable
                key="layers-menu"
                testID="layers-chip"
                style={[styles.gmCategoryChip, showLayersMenu && styles.gmCategoryChipSaved]}
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                  setShowLayersMenu((v) => !v);
                }}
              >
                <Feather name="layers" size={13} color={showLayersMenu ? '#fff' : '#5f6368'} />
                <Text style={[styles.gmCategoryText, showLayersMenu && styles.gmCategoryTextSaved]}>
                  {'Layers'}
                </Text>
                <Feather name={showLayersMenu ? 'chevron-up' : 'chevron-down'} size={13} color={showLayersMenu ? '#fff' : '#5f6368'} />
              </Pressable>

              {([
                { emoji: '⛽', label: 'Gas Stations', q: 'gas station' },
                { emoji: '🍕', label: 'Restaurants', q: 'restaurant' },
                { emoji: '☕', label: 'Coffee', q: 'coffee' },
                { emoji: '🅿️', label: 'Parking', q: 'parking' },
                { emoji: '🏪', label: 'Grocery', q: 'grocery store' },
              ] as const).map((chip) => (
                <Pressable
                  key={chip.label}
                  style={styles.gmCategoryChip}
                  onPress={async () => {
                    onQueryChange(chip.q);
                    if (chip.q === 'restaurant' && origin) {
                      setAiPicks([]);
                      setAiPicksLoading(true);
                      const token = await getToken().catch(() => null);
                      getAiRestaurantPicks(origin.latitude, origin.longitude, rageLevel, token)
                        .then(setAiPicks)
                        .catch(() => {})
                        .finally(() => setAiPicksLoading(false));
                    } else {
                      setAiPicks([]);
                    }
                  }}
                >
                  <Text style={styles.gmCategoryEmoji}>{chip.emoji}</Text>
                  <Text style={styles.gmCategoryText}>{chip.label}</Text>
                </Pressable>
              ))}
            </ScrollView>
          )}
        </View>
      )}

      {/* Layers dropdown — select overlays to show on the map */}
      {driveMode === 'none' && showLayersMenu && (
        <>
          {/* Backdrop closes the dropdown */}
          <Pressable
            style={StyleSheet.absoluteFillObject}
            onPress={() => setShowLayersMenu(false)}
          />
          <View
            testID="layers-dropdown"
            style={[styles.layersDropdown, { top: insets.top + webTop + 124 }]}
          >
            <ScrollView style={{ maxHeight: 220 }} keyboardShouldPersistTaps="handled">
              <Pressable
                testID="layer-item-alpr"
                style={styles.layersItem}
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                  toggleCameras();
                }}
              >
                <Text style={styles.layersItemEmoji}>📷</Text>
                <View style={{ flex: 1 }}>
                  <Text style={styles.layersItemText}>ALPR Detectors</Text>
                  <Text style={styles.layersItemSub}>License-plate readers near you</Text>
                </View>
                {camerasLoading
                  ? <ActivityIndicator size="small" color={c.mutedForeground} />
                  : <Feather name={showCameras ? 'check-square' : 'square'} size={18} color={showCameras ? '#7c3aed' : '#9aa0a6'} />}
              </Pressable>
            </ScrollView>
          </View>
        </>
      )}

      {/* Backdrop — tapping outside the results box dismisses the profile card */}
      {driveMode === 'none' && profilePlace !== null && (
        <Pressable
          style={StyleSheet.absoluteFillObject}
          onPress={() => setProfilePlace(null)}
        />
      )}

      {/* search results dropdown — sits below the new top container */}
      {driveMode === 'none' && results.length > 0 && (
        <View style={[styles.resultsBox, { top: insets.top + webTop + (pendingSaveSlot ? 76 : query ? 76 : 124) }]}>
          <ScrollView
            style={{ maxHeight: 520 }}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            showsVerticalScrollIndicator={false}
          >
            {/* Karen's AI Restaurant Picks — shown when Restaurants chip is tapped */}
            {(aiPicksLoading || aiPicks.length > 0) && (
              <View style={styles.karenPicksSection}>
                <View style={styles.karenPicksHeader}>
                  <Text style={styles.karenPicksHeaderEmoji}>🍕</Text>
                  <Text style={styles.karenPicksHeaderText}>{companionDisplayName}'s Picks</Text>
                  {aiPicksLoading && <ActivityIndicator size="small" color={c.primary} style={{ marginLeft: 8 }} />}
                </View>
                {aiPicks.map((pick, i) => {
                  const miles = origin
                    ? (() => {
                        const km = Math.sqrt(
                          Math.pow((pick.place.lat - origin.latitude) * 111, 2) +
                          Math.pow((pick.place.lon - origin.longitude) * 111 * Math.cos(origin.latitude * Math.PI / 180), 2),
                        );
                        const mi = km * 0.621371;
                        return mi < 0.1 ? `${Math.round(km * 1000)} ft` : `${mi.toFixed(1)} mi`;
                      })()
                    : null;
                  const isSelected = profilePlace
                    ? pick.place.lat === profilePlace.lat && pick.place.lon === profilePlace.lon
                    : false;
                  return (
                    <Pressable
                      key={`karenPick-${i}`}
                      onPress={() => {
                        if (pendingSaveSlot) {
                          pickDestination(pick.place);
                        } else {
                          setProfilePlace(pick.place);
                        }
                      }}
                      style={({ pressed }) => [
                        styles.karenPickRow,
                        isSelected && styles.resultRowSelected,
                        pressed && { opacity: 0.7 },
                      ]}
                    >
                      <View style={styles.karenPickRank}>
                        <Text style={styles.karenPickRankText}>{i + 1}</Text>
                      </View>
                      <View style={styles.resultContent}>
                        <Text numberOfLines={1} style={styles.resultName}>{pick.place.shortName}</Text>
                        {!!pick.place.address && (
                          <Text numberOfLines={1} style={styles.resultAddress}>{pick.place.address}</Text>
                        )}
                        <Text numberOfLines={2} style={styles.karenPickReason}>"{pick.reason}"</Text>
                      </View>
                      {miles && <Text style={styles.resultDist}>{miles}</Text>}
                    </Pressable>
                  );
                })}
              </View>
            )}

            {/* Business profile card — shown at top when a result is tapped */}
            {profilePlace && (
              <PlaceProfileCard
                place={profilePlace}
                typeEmoji={getTypeEmoji(profilePlace.type)}
                typeName={getTypeName(profilePlace.type)}
                distanceText={distMiles(profilePlace)}
                etaText={
                  previewEtaSeconds === undefined
                    ? undefined
                    : previewEtaSeconds === null
                    ? '…'
                    : `${formatDuration(previewEtaSeconds)} ${
                        travelMode === 'walking' ? 'walk'
                        : travelMode === 'bicycling' ? 'ride'
                        : travelMode === 'transit' ? 'transit'
                        : 'drive'
                      }`
                }
                travelMode={travelMode}
                onTravelModeChange={(m) => setTravelMode(m)}
                onDirections={(m) => {
                  const p = profilePlace;
                  if (m !== travelMode) {
                    // pickDestination fetches with the explicit mode below —
                    // consume the travelMode-effect refetch to avoid a double
                    // fetch (same pattern as walkToCar).
                    skipModeRefetchRef.current = true;
                    setTravelMode(m);
                  }
                  setProfilePlace(null);
                  pickDestination(p, m);
                }}
                on3DPreview={() => setShow3DPreview(true)}
                onDismiss={() => setProfilePlace(null)}
              />
            )}

            {results.map((r, i) => {
              // Unresolved autocomplete suggestion (#google-parity): no
              // coordinates until placeDetails, so no distance chip.
              const unresolved = !!r.placeId && r.lat === 0 && r.lon === 0;
              const miles = unresolved ? null : distMiles(r);
              const emoji = getTypeEmoji(r.type);
              // Highlight the currently profiled result
              const isSelected = profilePlace
                ? r.lat === profilePlace.lat && r.lon === profilePlace.lon
                : false;
              return (
                <Pressable
                  key={`${r.lat}-${r.lon}-${i}`}
                  testID={`result-${i}`}
                  onPress={async () => {
                    // Autocomplete suggestions resolve to exact coordinates
                    // here (#google-parity) — consuming the session token.
                    const place = await resolveSuggestion(r);
                    if (!place) return; // details failed — row stays tappable
                    if (place !== r) {
                      // Swap the resolved place into the list so re-taps and
                      // the profile-card highlight see real coordinates.
                      setResults((prev) => prev.map((x) => (x === r ? place : x)));
                      enrichWithVenueDetails([place], venueSearchIdRef.current);
                    }
                    if (pendingSaveSlot) {
                      // Home/Work assignment — go direct, no profile card
                      pickDestination(place);
                    } else {
                      setProfilePlace(place);
                    }
                  }}
                  style={({ pressed }) => [
                    styles.resultRow,
                    isSelected && styles.resultRowSelected,
                    pressed && { opacity: 0.7 },
                  ]}
                >
                  <Text style={styles.resultEmoji}>{emoji}</Text>
                  <View style={styles.resultContent}>
                    <Text numberOfLines={1} style={styles.resultName}>{r.shortName}</Text>
                    {!!r.address && (
                      <Text numberOfLines={1} style={styles.resultAddress}>{r.address}</Text>
                    )}
                    {(r.rating != null || r.priceLevel != null) && (
                      <View style={styles.resultMeta}>
                        {r.rating != null && (
                          <Text style={styles.resultRating}>★ {(r.rating / 2).toFixed(1)}</Text>
                        )}
                        {r.priceLevel != null && (
                          <Text style={styles.resultPrice}>{'$'.repeat(r.priceLevel)}</Text>
                        )}
                      </View>
                    )}
                  </View>
                  {miles !== null && (
                    <Text style={styles.resultDist}>{miles}</Text>
                  )}
                </Pressable>
              );
            })}
            {/* Load more — expand the search radius */}
            <Pressable
              onPress={handleLoadMore}
              disabled={loadingMore}
              style={styles.loadMoreBtn}
            >
              {loadingMore
                ? <ActivityIndicator size="small" color={c.mutedForeground} />
                : <Text style={styles.loadMoreText}>Load more results ↓</Text>
              }
            </Pressable>
          </ScrollView>
        </View>
      )}

      {/* ── navigation HUD — shown only while driving ── */}
      {driveMode !== 'none' && (inPipMode ? null : (
        <NavigationHUD
          nextStep={nextStep}
          distanceToStep={distanceToNextStep}
          remainingSeconds={remainingSeconds}
          speedMph={currentSpeedMph}
          speedLimit={travelMode === 'walking' ? undefined : speedLimitMph ?? undefined}
          rageScore={rageScore}
          rageEvents={rageEvents}
          topOffset={insets.top + webTop + 8}
          onShare={handleShareETA}
          lanes={travelMode === 'walking' ? undefined : nextStep?.lanes}
          thenStep={thenStep}
          voiceOn={voiceOn}
          onToggleVoice={handleToggleVoice}
          trafficDelaySeconds={travelMode === 'walking' ? undefined : trafficDelaySeconds}
          hazardRadiusMeters={travelMode === 'walking' ? undefined : hazardWarnRadiusMeters}
        />
      ))}

      {/* Faster-route offer (#google-parity) — a quicker alternative found by
          the live traffic refresh. Purely optional: switch or dismiss; never
          re-offered for the same road after a dismissal. */}
      {fasterOffer && driveMode === 'gps' && (
        <View
          testID="faster-route-banner"
          style={[styles.fasterRouteBanner, { top: insets.top + webTop + 128 }]}
        >
          <Text style={styles.fasterRouteText}>
            {`${fasterOffer.route.summary} is ${fasterOffer.savedMin} min faster`}
          </Text>
          <Pressable testID="faster-route-switch" onPress={acceptFasterRoute} style={styles.fasterRouteSwitchBtn}>
            <Text style={styles.fasterRouteSwitchText}>SWITCH</Text>
          </Pressable>
          <Pressable testID="faster-route-dismiss" onPress={declineFasterRoute} style={styles.fasterRouteDismissBtn} hitSlop={8}>
            <Text style={styles.fasterRouteDismissText}>✕</Text>
          </Pressable>
        </View>
      )}

      {/* Arrival banner (#google-parity) — "Arriving at …" when the driver is
          within the final approach; the debounced arrival logic still owns the
          actual trip end. Driving only — walkers see the finish on foot. */}
      {driveMode !== 'none' && travelMode === 'driving' && destination && carPos &&
        haversineMeters(carPos, { latitude: destination.lat, longitude: destination.lon }) < 150 && (
        <View
          testID="arrival-banner"
          style={[styles.arrivalBanner, { top: insets.top + webTop + 80 }]}
        >
          <Text style={styles.arrivalBannerText} numberOfLines={1}>
            {`Arriving at ${destination.shortName}`}
          </Text>
        </View>
      )}

      {/* Destination preview (#power-features) — Street View thumbnail on the
          final approach so the driver recognizes the building. The proxied
          endpoint 404s when there's no coverage; onError hides it cleanly. */}
      {driveMode !== 'none' && travelMode === 'driving' && destination && carPos && !inPipMode &&
        !destPreviewFailed &&
        haversineMeters(carPos, { latitude: destination.lat, longitude: destination.lon }) < 150 && (
        <View
          testID="destination-preview"
          style={[styles.destPreviewWrap, { top: insets.top + webTop + 120 }]}
          pointerEvents="none"
        >
          <Image
            // Keyed per destination so a slow onError from the PREVIOUS
            // destination's image can never hide the new one's preview.
            key={`${destination.lat},${destination.lon}`}
            source={{ uri: streetViewUrl(destination.lat, destination.lon) }}
            style={styles.destPreviewImg}
            onError={() => {
              const d = destinationRef.current;
              if (d && d.lat === destination.lat && d.lon === destination.lon) setDestPreviewFailed(true);
            }}
          />
        </View>
      )}

      {/* GPS-lost banner (#bulletproofing) — tunnel/garage/dead-zone notice */}
      {gpsLostBanner && driveMode === 'gps' && (
        <View
          testID="gps-lost-banner"
          style={[styles.gpsLostBanner, { top: insets.top + webTop + 80 }]}
        >
          <Text style={styles.gpsLostBannerText} numberOfLines={1}>
            GPS signal lost — following the route from memory
          </Text>
        </View>
      )}

      {/* RECALCULATING / New route found banner */}
      {(isRecalculating || routeFoundFlash) && (
        <View
          testID="recalculating-banner"
          style={[
            styles.recalculatingBanner,
            routeFoundFlash && styles.routeFoundBanner,
            { top: insets.top + webTop + 80 },
          ]}
        >
          {isRecalculating ? (
            <>
              <ActivityIndicator size="small" color={c.primaryForeground} style={{ marginRight: 8 }} />
              <Text style={styles.recalculatingText}>RECALCULATING…</Text>
            </>
          ) : (
            <>
              <Feather name="check-circle" size={16} color={c.primaryForeground} style={{ marginRight: 8 }} />
              <Text style={styles.recalculatingText}>New route found</Text>
            </>
          )}
        </View>
      )}

      {/* Wake-word audio warning toast — shown when consecutive clips fail or are silent */}
      {/* Buddy intro cue — visible greeting when voice is muted on first map entry (#918) */}
      {introCue && (
        <View
          testID="buddy-intro-cue"
          pointerEvents="none"
          style={[styles.introCueToast, { top: insets.top + webTop + 80 }]}
        >
          <View style={styles.introCueHeader}>
            <Text style={styles.introCueEmoji}>{introCue.emoji}</Text>
            <Text style={styles.introCueText}>{introCue.name} is riding shotgun — ready when you are</Text>
          </View>
          <Text style={styles.introCueLine}>{introCue.line}</Text>
        </View>
      )}

      {/* Walking direction arrow — compass-driven "live view" style pointer (#walk-arrow) */}
      {walkArrow && (
        <View testID="walk-arrow" pointerEvents="none" style={[styles.walkArrowWrap, { top: insets.top + webTop + 130 }]}>
          <View style={styles.walkArrowBadge}>
            <Feather
              name="navigation-2"
              size={44}
              color="#fff"
              style={{ transform: [{ rotate: `${Math.round(walkArrow.rotation)}deg` }] }}
            />
          </View>
          <View style={styles.walkArrowLabelPill}>
            <Text style={styles.walkArrowLabelText}>{walkArrow.label}</Text>
          </View>
        </View>
      )}

      {/* Voice debug overlay — live wake/voice pipeline log (Settings → DEBUG) */}
      {voiceDebugOn && (
        <View testID="voice-debug-overlay" pointerEvents="none" style={styles.voiceDebugBox}>
          <Text style={[styles.voiceDebugLine, { fontWeight: 'bold', marginBottom: 2 }]}>
            {nativeWakeAvail === null
              ? 'wake engine: checking…'
              : nativeWakeAvail
              ? '✅ wake engine: ON-DEVICE (sub-second)'
              : '⚠️  wake engine: CLIP-LOOP fallback (~4 s)'}
          </Text>
          {voiceDebugEvents.length === 0 && (
            <Text style={styles.voiceDebugLine}>voice debug on — waiting for events…</Text>
          )}
          {voiceDebugEvents.map((e, i) => (
            <Text key={`${e.at}-${i}`} style={styles.voiceDebugLine} numberOfLines={2}>
              {new Date(e.at).toLocaleTimeString()} {e.line}
            </Text>
          ))}
        </View>
      )}

      {/* Parking photo at-risk warning — the durable copy failed, so the photo
          may vanish if the OS purges the cache (#1005). */}
      {parkingPhotoAtRisk && (
        <View
          testID="parking-photo-risk-toast"
          pointerEvents="none"
          style={[
            styles.wakeWarningToast,
            // Keep this multi-line warning below any existing top notice. Each
            // 70 px step also clears the preceding pill's shadow.
            {
              top: insets.top + webTop + (
                wakeWarning
                  ? (isRecalculating || routeFoundFlash ? 200 : 150)
                  : (isRecalculating || routeFoundFlash || rerouteFailureToast ? 150 : 80)
              ),
            },
          ]}
        >
          <Feather name="alert-triangle" size={14} color="#fff" style={{ marginRight: 6 }} />
          <Text style={styles.wakeWarningText}>
            Photo saved for now, but it couldn't be stored safely — it may disappear later
          </Text>
        </View>
      )}

      {/* Poke reaction toast — always visible, even when audio is muted/silent on web.
           Dismissed automatically after 5 s by showPokeReaction's timer. */}
      {pokeToast && (
        <View
          testID="poke-reaction-toast"
          pointerEvents="none"
          style={[styles.pokeReactionToast, { bottom: 120 }]}
        >
          <Text style={styles.pokeReactionText}>😤 {pokeToast}</Text>
        </View>
      )}

      {rerouteFailureToast && (
        <View
          testID="reroute-failure-toast"
          pointerEvents="none"
          style={[styles.rerouteFailureToast, { top: insets.top + webTop + 80 }]}
        >
          <Feather name="alert-triangle" size={14} color="#fff" style={{ marginRight: 6 }} />
          <Text style={styles.rerouteFailureText}>Reroute failed — following old route</Text>
        </View>
      )}

      {wakeWarning && (
        <View
          testID="wake-warning-toast"
          style={[
            styles.wakeWarningToast,
            { top: insets.top + webTop + (isRecalculating || routeFoundFlash ? 130 : 80) },
          ]}
        >
          <Feather name="mic-off" size={14} color="#fff" style={{ marginRight: 6 }} />
          <Text style={styles.wakeWarningText}>
            {`${companionDisplayName} can't hear you — check mic permission`}
          </Text>
        </View>
      )}


      {/* ── map controls (right column) ── */}
      {!inPipMode && (
      <MapControls
        onRecenter={resumeFollowCamera}
        onSettings={() => setShowSettings((s) => !s)}
        onReport={driveMode !== 'none' ? () => setShowHazardModal(true) : undefined}
        onToggleCameras={toggleCameras}
        camerasOn={showCameras}
        onReportCamera={showCameras ? reportCameraHere : undefined}
        onZoomIn={() => {
          // Mid-drive the follow camera is already tighter than the old
          // 17/400 preset — zoom in RELATIVE to the mode's follow view so
          // this button never zooms out (#zoom-in-zooms-out). Continue from
          // the previous control target so repeated taps keep stepping in.
          const base = manualZoomCameraRef.current ??
            (driveMode !== 'none' ? navCameraFor(travelModeRef.current, navOverviewRef.current) : IDLE_ZOOM_BASE);
          const camera = zoomInCameraFrom(base);
          manualZoomCameraRef.current = camera;
          mapRef.current?.animateCamera(camera, { duration: 300 });
        }}
        onZoomOut={() => {
          // Step OUT relative to the mode's follow camera (or idle view) —
          // never snap to a fixed far-away city preset. A walker at zoom 19
          // goes to 18, keeping navigation context (#1134). Continue from
          // the previous control target so repeated taps reach city view.
          const base = manualZoomCameraRef.current ??
            (driveMode !== 'none' ? navCameraFor(travelModeRef.current, navOverviewRef.current) : IDLE_ZOOM_BASE);
          const camera = zoomOutCameraFrom(base);
          manualZoomCameraRef.current = camera;
          mapRef.current?.animateCamera(camera, { duration: 300 });
        }}
        onChooseMap={() => setShowChooseMap(true)}
        bottomOffset={controlsBottom}
      />
      )}

      {/* Manual map movement temporarily pauses following. This makes that
          state explicit and provides the same one-tap path as the crosshair. */}
      {followCameraPaused && !inPipMode && (
        <Pressable
          testID="follow-camera-recenter-chip"
          accessibilityRole="button"
          accessibilityLabel="Re-center map"
          style={[styles.followCameraRecenterChip, { bottom: controlsBottom + 12 }]}
          onPress={resumeFollowCamera}
        >
          <Feather name="navigation" size={16} color="#ffffff" />
          <Text style={styles.followCameraRecenterText}>Re-center</Text>
        </Pressable>
      )}

      {/* ── Photorealistic 3D destination flyover ── */}
      {show3DPreview && profilePlace && (
        <DestinationPreview3D
          name={profilePlace.shortName}
          lat={profilePlace.lat}
          lon={profilePlace.lon}
          onClose={() => setShow3DPreview(false)}
        />
      )}

      {/* ── Map type sheet (Google-style: types + detail layers) ── */}
      {showChooseMap && (
        <View style={styles.chooseMapOverlay} testID="choose-map-sheet">
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setShowChooseMap(false)} />
          <View style={styles.chooseMapCard}>
            <View style={styles.chooseMapHeader}>
              <Text style={styles.chooseMapTitle}>Map type</Text>
              <Pressable onPress={() => setShowChooseMap(false)} hitSlop={10} testID="choose-map-close">
                <Feather name="x" size={22} color={c.foreground} />
              </Pressable>
            </View>
            <View style={styles.chooseMapRow}>
              {(
                [
                  { key: 'standard', label: 'Default', thumb: styles.mapThumbDefault, icon: 'map', iconColor: '#4a90d9' },
                  { key: 'hybrid', label: 'Satellite', thumb: styles.mapThumbSatellite, icon: 'globe', iconColor: '#dfe8df' },
                  { key: 'terrain', label: 'Terrain', thumb: styles.mapThumbTerrain, icon: 'triangle', iconColor: '#7a8f6d' },
                ] as const
              ).map((opt) => (
                <Pressable key={opt.key} testID={`map-type-${opt.key}`} onPress={() => pickMapType(opt.key)} style={styles.mapTypeItem}>
                  <View style={[styles.mapThumb, opt.thumb, mapType === opt.key && styles.mapThumbActive]}>
                    <Feather name={opt.icon} size={24} color={opt.iconColor} />
                  </View>
                  <Text style={[styles.chooseMapLabel, mapType === opt.key && styles.chooseMapLabelActive]}>
                    {opt.label}
                  </Text>
                </Pressable>
              ))}
            </View>
            <View style={styles.chooseMapDivider} />
            <Text style={styles.chooseMapSection}>Map details</Text>
            {(
              [
                [
                  { key: 'transit', label: 'Public transit', thumb: styles.mapThumbTransit, mci: 'bus', iconColor: '#3d7bd9' },
                  { key: 'traffic', label: 'Traffic', thumb: styles.mapThumbTraffic, mci: undefined, icon: 'git-branch', iconColor: '#e8842c' },
                  { key: 'bicycling', label: 'Bicycling', thumb: styles.mapThumbBike, mci: 'bike', iconColor: '#2e8b57' },
                ],
                [
                  { key: 'buildings', label: '3D buildings', thumb: styles.mapThumbBuildings, mci: undefined, icon: 'box', iconColor: '#8a93a3' },
                  { key: 'streetView', label: 'Street View', thumb: styles.mapThumbStreet, mci: 'google-street-view', iconColor: '#e8a23c' },
                  null, // plate cameras cell rendered below (own toggle state)
                ],
              ] as const
            ).map((row, rowIdx) => (
              <View key={`detail-row-${rowIdx}`} style={styles.chooseMapRow}>
                {row.map((opt) =>
                  opt ? (
                    <Pressable key={opt.key} testID={`map-detail-${opt.key}`} onPress={() => toggleMapDetail(opt.key)} style={styles.mapTypeItem}>
                      <View style={[styles.mapThumb, opt.thumb, mapDetails[opt.key] && styles.mapThumbActive]}>
                        {opt.mci ? (
                          <MaterialCommunityIcons name={opt.mci} size={26} color={opt.iconColor} />
                        ) : (
                          <Feather name={(opt as { icon?: string }).icon as never} size={24} color={opt.iconColor} />
                        )}
                      </View>
                      <Text style={[styles.chooseMapLabel, mapDetails[opt.key] && styles.chooseMapLabelActive]}>
                        {opt.label}
                      </Text>
                    </Pressable>
                  ) : (
                    // License plate cameras — drives the existing camera marker layer.
                    <Pressable key="plateCameras" testID="map-detail-cameras" onPress={toggleCameras} style={styles.mapTypeItem}>
                      <View style={[styles.mapThumb, styles.mapThumbCameras, showCameras && styles.mapThumbActive]}>
                        <MaterialCommunityIcons name="cctv" size={26} color="#8a5fd3" />
                      </View>
                      <Text style={[styles.chooseMapLabel, showCameras && styles.chooseMapLabelActive]}>
                        Plate cameras
                      </Text>
                    </Pressable>
                  ),
                )}
              </View>
            ))}
          </View>
        </View>
      )}

      {/* ── route bottom sheet (hidden in idle via idleMode) ── */}
      {!inPipMode && (
      <RouteBottomSheet
        idleMode={isIdle}
        talkPortrait={buddyPortraitThumb}
        onTalkPortraitError={handleBuddyPortraitError}
        route={route}
        destination={destination?.shortName ?? ''}
        driving={driveMode !== 'none'}
        remainingSeconds={remainingSeconds}
        remainingMeters={remainingMeters}
        arrivalTime={
          driveMode !== 'none' && remainingSeconds > 0
            ? new Date(Date.now() + remainingSeconds * 1000).toISOString()
            : undefined
        }
        routeAlternatives={routeAlternatives}
        loadingAlternatives={loadingAlternatives}
        selectedRouteIdx={selectedRouteIdx}
        cameraCounts={cameraCounts.length ? cameraCounts : undefined}
        weather={destWeather}
        search={{
          query,
          onQueryChange: setQuery,
          results,
          searching,
          saved,
          pendingSaveSlot,
          onPickResult: pickDestination,
          onSetHome: () => setPendingSaveSlot('home'),
          onSetWork: () => setPendingSaveSlot('work'),
          onCancelSlot: () => setPendingSaveSlot(null),
          etaFor: (place) => {
            const secs = savedEtas[etaKeyFor(place)];
            if (secs === undefined) return null;
            const mins = Math.round(secs / 60);
            return mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} hr ${mins % 60} min`;
          },
          onLongPressFavorite: (place) => {
            const favPlace = place as GeoPlace & { savedName: string };
            const currentName = favPlace.savedName ?? place.shortName;
            if (Platform.OS === 'web') { webFavoriteMenu(favPlace, currentName); return; }

            const doRename = () => {
              if (Platform.OS === 'ios') {
                Alert.prompt(
                  'Rename Favorite',
                  'Enter a new name for this place.',
                  async (newName) => {
                    const trimmed = (newName ?? '').trim();
                    if (!trimmed) return;
                    await renameFavorite(place.shortName, trimmed);
                    const updated = await loadSavedPlaces();
                    setSaved(updated);
                    const quip =
                      companionCharacterRef.current === 'karen'
                        ? RENAME_QUIPS[Math.floor(Math.random() * RENAME_QUIPS.length)]!
                        : 'Renamed.';
                    speakAiLine(
                      'favorite_renamed',
                      'The driver just gave one of their saved favorite places a new custom name.',
                      quip,
                    );
                  },
                  'plain-text',
                  currentName,
                );
              } else {
                setRenameTarget(favPlace);
                setRenameText(currentName);
              }
            };

            Alert.alert(
              currentName,
              'What do you want to do with this favorite?',
              [
                {
                  text: 'Rename',
                  onPress: doRename,
                },
                {
                  text: 'Remove Favorite',
                  style: 'destructive',
                  onPress: async () => {
                    await removeFavorite(place.shortName);
                    const updated = await loadSavedPlaces();
                    setSaved(updated);
                    speakAiLine(
                      'favorite_removed',
                      'The driver just removed a saved favorite place from their list.',
                      'Removed.',
                    );
                  },
                },
                { text: 'Cancel', style: 'cancel' },
              ],
            );
          },
          onLongPressRemembered: (place) => {  // (PiP-gated sheet, see wrapper)
            const savedAt = (place as GeoPlace & { savedAt?: string }).savedAt;
            if (!savedAt) return;
            if (Platform.OS === 'web') { webRememberedMenu(place, savedAt); return; }

            const doRenameRemembered = () => {
              if (Platform.OS === 'ios') {
                Alert.prompt(
                  'Rename Spot',
                  'Enter a new name for this remembered spot.',
                  (newName) => applyRememberedRename(savedAt, newName ?? ''),
                  'plain-text',
                  place.shortName,
                );
              } else {
                setRenameRememberedTarget({ ...place, savedAt });
                setRenameRememberedText(place.shortName);
              }
            };

            Alert.alert(
              place.shortName,
              'What do you want to do with this remembered spot?',
              [
                {
                  text: 'Rename',
                  onPress: doRenameRemembered,
                },
                {
                  text: 'Remove',
                  style: 'destructive',
                  onPress: async () => {
                    await removeRemembered(savedAt);
                    const updated = await loadSavedPlaces();
                    setSaved(updated);
                  },
                },
                { text: 'Cancel', style: 'cancel' },
              ],
            );
          },
        }}
        onSelectRoute={(idx) => {
          if (idx === selectedRouteIdx) return;
          setSelectedRouteIdx(idx);
          if (voiceTurnBusyRef.current) {
            // Voice turn owns the channel — enqueue so the driver still hears
            // the confirmation once the buddy finishes. Newest tab switch wins.
            pendingRouteQuipRef.current =
              companionCharacterRef.current === 'karen' && travelModeRef.current === 'driving'
                ? getRouteQuip(idx)
                : 'Route updated.';
          } else {
            speakAiLine(
              'route_preview',
              `The driver just switched to route option ${idx + 1} on the route tabs. React to their choice.`,
              companionCharacterRef.current === 'karen' && travelModeRef.current === 'driving'
                ? getRouteQuip(idx)
                : 'Route updated.',
            );
          }
          const alt = routeAlternatives[idx];
          if (alt) {
            setRoute(alt);
            setRemainingSeconds(alt.durationSeconds);
            setRemainingMeters(alt.distanceMeters);
            setNextStepIdx(0);
            setTimeout(() => {
              interruptIntroForRouteFitRef.current();
              markProgrammaticCameraMove();
              mapRef.current?.fitToCoordinates(alt.coords, {
                edgePadding: { top: 120, bottom: 260, left: 60, right: 60 },
                animated: true,
              });
            }, 200);
          }
        }}
        onSuggestCameraFreeRoute={showCameras ? suggestCameraFreeRoute : undefined}
        onStart={startGpsDrive}
        startLoading={goStartLoading}
        onSimulate={startSimulatedDrive}
        onStop={showJerkModal ? undefined : () => {
          // Show Trip Report Card only when the driver taps END near the
          // destination — treat it as an arrival.  Far-away ENDs are plain
          // cancellations. Arrival depends on proximity, not whether the pin
          // has a display name.
          const _pos  = carPosRef.current;
          const _dest = destinationRef.current;
          const _dist = (_pos && _dest)
            ? haversineMeters(
                { latitude: _pos.latitude, longitude: _pos.longitude },
                { latitude: _dest.lat,     longitude: _dest.lon },
              )
            : Infinity;
          const _isArrival = _dist <= MANUAL_END_ARRIVE_METERS;
          const _destinationName = _dest?.shortName?.trim() || undefined;
          const _arrivedAt = _isArrival
            ? (_destinationName ?? 'Unknown destination')
            : undefined;
          stopDrive(_arrivedAt);
          // Fire the companion arrival quip when the driver taps END near the
          // destination — mirrors what the GPS auto-arrival path does so the
          // companion always sends the driver off. Destination context is
          // optional because coordinate-only pins may not have a name.
          if (_isArrival) {
            const _side = routeRef.current?.arrivalSide;
            const _arrivalMsg = _destinationName
              ? _side
                ? `Arrived at ${_destinationName} — it's on the ${_side}. Mention the destination is on their ${_side}.`
                : `Arrived at ${_destinationName}`
              : undefined;
            fireEventRef.current(selectArrivalEvent(travelMode), _arrivalMsg, { guaranteed: true });
          }
        }}
        onTalk={onTalkPress}
        voiceTurn={voiceTurn}
        bottomOffset={insets.bottom + webBottom}
        travelMode={travelMode}
        onTravelModeChange={handleTravelModeChange}
        modeEtas={modeEtas}
        stops={stops}
        onAddStop={() => setShowAddStop(true)}
        onRemoveStop={handleRemoveStop}
      />
      )}

      {/* ── Compact PiP navigation strip (#pip) — the tiny corner window only
             shows the map plus this one-line next-turn/ETA strip; all other
             chrome is hidden while miniature. ── */}
      {inPipMode && driveMode !== 'none' && (
        <View style={styles.pipStrip} pointerEvents="none">
          <Text style={styles.pipStripText} numberOfLines={1}>
            {nextStep
              ? `${formatDistance(distanceToNextStep ?? 0)} · ${nextStep.instruction ?? ''}`
              : 'Navigating…'}
          </Text>
          {remainingSeconds > 0 && (
            <Text style={styles.pipStripEta}>{Math.round(remainingSeconds / 60)} min</Text>
          )}
        </View>
      )}

      {/* Add Stop modal — search a place to insert into the current trip */}
      <AddStopModal
        visible={showAddStop}
        origin={origin}
        onPick={handleAddStop}
        onClose={() => setShowAddStop(false)}
      />


      {/* ── settings bottom panel ── */}
      {showSettings && (
        <Pressable
          style={styles.settingsOverlay}
          onPress={() => setShowSettings(false)}
        >
          <Pressable
            style={[styles.settingsPanel, { paddingBottom: insets.bottom + webBottom + 16 }]}
            onPress={(e) => e.stopPropagation()}
          >
            <ScrollView showsVerticalScrollIndicator={false}>
            <View style={styles.settingsHandle} />

            <Text style={styles.settingsLabel}>RAGE LEVEL</Text>
            <View style={styles.chipRow}>
              {([1, 2, 3] as const).map((l) => (
                <Pressable key={l} testID={`settings-level-${l}`} onPress={() => setRageLevel(l)}
                  style={[styles.chip, rageLevel === l && styles.chipActive]}>
                  <Text style={[styles.chipText, rageLevel === l && { color: c.primaryForeground }]}>
                    {l === 1 ? '🙄 MILD' : l === 2 ? '😤 MEDIUM' : '🤬 NUCLEAR'}
                  </Text>
                </Pressable>
              ))}
            </View>

            <Text style={styles.settingsLabel}>CONTROLS</Text>
            <View style={styles.chipRow}>
              <Pressable testID="voice-toggle" onPress={() => setVoiceOn(!voiceOn)}
                style={[styles.chip, voiceOn && styles.chipActive]}>
                <Feather name={voiceOn ? 'volume-2' : 'volume-x'} size={14}
                  color={voiceOn ? c.primaryForeground : c.mutedForeground} />
                <Text style={[styles.chipText, voiceOn && { color: c.primaryForeground }]}>
                  {voiceOn ? 'VOICE ON' : 'MUTED'}
                </Text>
              </Pressable>
              <Animated.View style={wakeChipPulseStyle}>
                <Pressable testID="wake-toggle" onPress={() => setWakeOn(!wakeOn)}
                  style={[styles.chip, wakeOn && styles.chipActive]}>
                  <Feather name="mic" size={14} color={wakeOn ? c.primaryForeground : c.mutedForeground} />
                  <Text style={[styles.chipText, wakeOn && { color: c.primaryForeground }]}>
                    {wakeOn ? 'WAKE ON' : 'WAKE OFF'}
                  </Text>
                </Pressable>
              </Animated.View>
              <Pressable
                testID="mic-warnings-toggle"
                onPress={() => updateMicWarnings(!micWarnings)}
                style={[styles.chip, micWarnings && styles.chipActive]}
              >
                <Feather
                  name={micWarnings ? 'bell' : 'bell-off'}
                  size={14}
                  color={micWarnings ? c.primaryForeground : c.mutedForeground}
                />
                <Text style={[styles.chipText, micWarnings && { color: c.primaryForeground }]}>
                  {micWarnings ? 'MIC WARNINGS' : 'MIC WARNINGS OFF'}
                </Text>
              </Pressable>
              <Pressable testID="voice-debug-toggle" onPress={() => setVoiceDebugOn(!voiceDebugOn)}
                style={[styles.chip, voiceDebugOn && styles.chipActive]}>
                <Feather name="activity" size={14} color={voiceDebugOn ? c.primaryForeground : c.mutedForeground} />
                <Text style={[styles.chipText, voiceDebugOn && { color: c.primaryForeground }]}>
                  {voiceDebugOn ? 'DEBUG ON' : 'DEBUG'}
                </Text>
              </Pressable>
              <Pressable
                testID="voice-debug-share"
                onPress={() => {
                  // Remote diagnosis (#share-voice-log): the driver can send
                  // the raw voice-pipeline log without reading it themselves.
                  const lines = getVoiceDebugEvents()
                    .map((e) => `${new Date(e.at).toLocaleTimeString()} ${e.line}`)
                    .join('\n');
                  Share.share({
                    message: lines || 'Voice log is empty — turn DEBUG ON, try talking to her, then share again.',
                  }).catch(() => {});
                }}
                style={styles.chip}
              >
                <Feather name="share" size={14} color={c.mutedForeground} />
                <Text style={styles.chipText}>SHARE VOICE LOG</Text>
              </Pressable>
            </View>

            <Text style={styles.settingsLabel}>ROUTE PREFERENCES</Text>
            <View style={styles.chipRow}>
              {(
                [
                  ['avoidTolls', 'NO TOLLS'],
                  ['avoidHighways', 'NO HIGHWAYS'],
                  ['eco', 'ECO ROUTES'],
                ] as const
              ).map(([prefKey, label]) => (
                <Pressable
                  key={prefKey}
                  testID={`route-pref-${prefKey}`}
                  onPress={() => {
                    // Optimistic UI; the store persists in the background. The
                    // NEXT route fetch picks it up — an active trip keeps its
                    // current route until reroute/refetch (never yanked mid-drive).
                    const next = !routePrefs[prefKey];
                    setRoutePrefs((p) => ({ ...p, [prefKey]: next }));
                    setRoutePref(prefKey, next).then(setRoutePrefs).catch(() => {});
                  }}
                  style={[styles.chip, routePrefs[prefKey] && styles.chipActive]}
                >
                  <Feather
                    name={prefKey === 'eco' ? 'wind' : prefKey === 'avoidTolls' ? 'dollar-sign' : 'trending-up'}
                    size={14}
                    color={routePrefs[prefKey] ? c.primaryForeground : c.mutedForeground}
                  />
                  <Text style={[styles.chipText, routePrefs[prefKey] && { color: c.primaryForeground }]}>
                    {label}
                  </Text>
                </Pressable>
              ))}
            </View>

            <Text style={styles.settingsLabel}>YOUR COMPANION</Text>
            <Pressable
              testID="settings-change-companion-btn"
              style={styles.chip}
              onPress={() => {
                setShowSettings(false);
                setTimeout(() => router.push('/(wizard)/step1' as any), 200);
              }}
            >
              <Feather name="user-check" size={14} color={c.mutedForeground} />
              <View style={{ flex: 1 }}>
                <Text style={styles.chipText}>CHANGE COMPANION</Text>
                <Text style={[styles.chipText, { fontSize: 11, color: '#555', marginTop: 1 }]}>
                  Open the companion creation wizard
                </Text>
              </View>
              <Feather name="chevron-right" size={14} color="#444" />
            </Pressable>

            {/* Get to Know You interview — the personal questionnaire (name,
                birthday, family, work, favorites) that seeds her memory. Was
                only reachable from the map's tab strip; drivers looked for it
                HERE in Settings and concluded it didn't exist. Answered →
                "Review Answers" opens the edit screen instead. */}
            <Pressable
              testID={interviewAnswered ? 'settings-review-answers-btn' : 'settings-get-to-know-you-btn'}
              style={styles.chip}
              onPress={() => {
                setShowSettings(false);
                setTimeout(
                  () => router.push((interviewAnswered ? '/interview-review' : '/interview') as any),
                  200,
                );
              }}
            >
              <Feather name={interviewAnswered ? 'clipboard' : 'user'} size={14} color={c.mutedForeground} />
              <View style={{ flex: 1 }}>
                <Text style={styles.chipText}>
                  {interviewAnswered ? 'REVIEW YOUR ANSWERS' : 'GET TO KNOW YOU'}
                </Text>
                <Text style={[styles.chipText, { fontSize: 11, color: '#555', marginTop: 1 }]}>
                  {interviewAnswered
                    ? 'Edit what she knows about you'
                    : 'Answer a few questions so she knows you'}
                </Text>
              </View>
              <Feather name="chevron-right" size={14} color="#444" />
            </Pressable>

            <Text style={styles.settingsLabel}>KAREN&apos;S MEMORY</Text>
            <View testID="settings-memory-card" style={styles.memoryCard}>
              {companionMemoryStatus === 'loading' ? (
                <View style={styles.memoryLoadingRow}>
                  <ActivityIndicator size="small" color={c.primary} />
                  <Text style={styles.memoryBody}>Checking what Karen remembers…</Text>
                </View>
              ) : companionMemoryStatus === 'error' ? (
                <View>
                  <Text style={styles.memoryBody}>Couldn&apos;t load Karen&apos;s memory right now.</Text>
                  <Pressable
                    testID="settings-memory-retry-btn"
                    onPress={() => {
                      setCompanionMemoryStatus('loading');
                      getCompanionMemory().then((memory) => {
                        if (!memory) {
                          setCompanionMemoryStatus('error');
                          return;
                        }
                        setCompanionMemory(memory);
                        setCompanionMemoryStatus('ready');
                      });
                    }}
                    style={styles.memoryRetryButton}
                  >
                    <Text style={styles.memoryRetryText}>TRY AGAIN</Text>
                  </Pressable>
                </View>
              ) : (
                <>
                  {hasCompanionMemoryState(companionMemory) ? (
                    <>
                      <View style={styles.memoryMetaRow}>
                        <Feather name="database" size={15} color={c.primary} />
                        <Text testID="settings-memory-trip-count" style={styles.memoryTripCount}>
                          {companionMemory.tripCount} {companionMemory.tripCount === 1 ? 'trip' : 'trips'} remembered
                        </Text>
                      </View>
                      {companionMemory.summary ? (
                        <Text
                          testID="settings-memory-summary"
                          style={styles.memoryExcerpt}
                          numberOfLines={5}
                        >
                          {companionMemory.summary}
                        </Text>
                      ) : (
                        <Text testID="settings-memory-summary-empty" style={styles.memoryExcerpt}>
                          No summary yet, but Karen remembers these trips.
                        </Text>
                      )}
                    </>
                  ) : (
                    <Text testID="settings-memory-empty" style={styles.memoryBody}>
                      Karen doesn&apos;t remember anything yet — go for a drive!
                    </Text>
                  )}
                  <Pressable
                    testID="settings-forget-memory-btn"
                    disabled={clearingCompanionMemory}
                    onPress={handleForgetCompanionMemory}
                    style={[styles.memoryForgetButton, clearingCompanionMemory && styles.memoryButtonDisabled]}
                  >
                    {clearingCompanionMemory ? (
                      <ActivityIndicator size="small" color="#ef4444" />
                    ) : (
                      <Feather name="trash-2" size={14} color="#ef4444" />
                    )}
                    <Text style={styles.memoryForgetText}>
                      {clearingCompanionMemory ? 'FORGETTING…' : 'FORGET EVERYTHING'}
                    </Text>
                  </Pressable>
                </>
              )}
            </View>

            {/* Chat-frequency and language tuning moved into the companion
                wizard — the legacy chip rows here just duplicated (and could
                silently fight with) the wizard's settings. */}

            <Text style={styles.settingsLabel}>ACCOUNT</Text>

            {/* Founding member badge */}
            {user?.isFoundingMember && (
              <View testID="founding-member-badge" style={styles.chip}>
                <Text style={styles.chipText}>⭐ Founding Member</Text>
                <Text style={[styles.chipText, { fontSize: 11, color: '#f59e0b', marginLeft: 4 }]}>
                  Lifetime premium
                </Text>
              </View>
            )}

            {/* ── Instructions row (#instructions) ── */}
            <Pressable
              testID="settings-instructions-btn"
              style={styles.chip}
              onPress={() => {
                setShowSettings(false);
                setTimeout(() => {
                  setInstructionsFirstRun(false);
                  setShowInstructions(true);
                }, 200);
              }}
            >
              <Feather name="book-open" size={14} color={c.mutedForeground} />
              <Text style={[styles.chipText, { flex: 1 }]}>INSTRUCTIONS</Text>
              <Feather name="chevron-right" size={13} color="#444" />
            </Pressable>

            {/* ── Your Profile row ── */}
            <Pressable
              testID="settings-edit-profile-btn"
              style={styles.chip}
              onPress={() => {
                setShowSettings(false);
                setTimeout(() => setShowProfileEdit(true), 200);
              }}
            >
              <Feather name="user" size={14} color={c.mutedForeground} />
              <View style={{ flex: 1 }}>
                <Text style={styles.chipText}>
                  {user?.name ? `NAME: ${user.name}` : 'SET YOUR PROFILE'}
                </Text>
                {!!(user?.nickname || user?.email) && (
                  <Text style={[styles.chipText, { fontSize: 11, color: '#555', marginTop: 1 }]}>
                    {[user?.nickname ? `nick: ${user.nickname}` : null, user?.email].filter(Boolean).join(' · ')}
                  </Text>
                )}
              </View>
              <Feather name="edit-2" size={13} color="#444" />
            </Pressable>

            <Pressable
              testID="map-sign-out-btn"
              onPress={handleSignOut}
              style={[styles.chip, styles.chipDanger]}
            >
              <Feather name="log-out" size={14} color="#ef4444" />
              <Text style={[styles.chipText, { color: '#ef4444' }]}>SIGN OUT</Text>
            </Pressable>

            {driveMode === 'none' && (
              <Pressable
                testID="map-delete-account-btn"
                onPress={() => setShowDeleteConfirm(true)}
                style={[styles.chip, { borderColor: '#7f1d1d' }]}
              >
                <Feather name="trash-2" size={14} color="#9f1313" />
                <Text style={[styles.chipText, { color: '#9f1313' }]}>DELETE ACCOUNT</Text>
              </Pressable>
            )}
            </ScrollView>
          </Pressable>
        </Pressable>
      )}

      {/* ── Operating instructions (#instructions) ── */}
      <InstructionsModal
        visible={showInstructions}
        companionName={companionDisplayName}
        firstRun={instructionsFirstRun}
        onClose={() => setShowInstructions(false)}
        onProceed={handleInstructionsProceed}
      />

      {/* ── Delete account confirmation modal ── */}
      <Modal
        visible={showDeleteConfirm && driveMode === 'none'}
        transparent
        animationType="fade"
        onRequestClose={() => setShowDeleteConfirm(false)}
      >
        <Pressable
          style={styles.settingsOverlay}
          onPress={() => setShowDeleteConfirm(false)}
        >
          <Pressable
            style={[styles.deleteConfirmPanel, { paddingBottom: insets.bottom + 24 }]}
            onPress={(e) => e.stopPropagation()}
          >
            <Text style={styles.deleteConfirmTitle}>Delete Account?</Text>
            <Text style={styles.deleteConfirmBody}>
              This will permanently delete your account, trip history, friends, and all data. This cannot be undone.
            </Text>
            <Pressable
              testID="map-delete-account-confirm-btn"
              onPress={handleDeleteAccount}
              style={styles.deleteConfirmBtn}
            >
              <Text style={styles.deleteConfirmBtnText}>PERMANENTLY DELETE</Text>
            </Pressable>
            <Pressable
              testID="map-delete-account-cancel-btn"
              onPress={() => setShowDeleteConfirm(false)}
              style={styles.deleteConfirmCancel}
            >
              <Text style={styles.deleteConfirmCancelText}>CANCEL</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>


      {/* ── Menu sheet ── */}
      <MenuSheet
        visible={showMenu}
        hasLastTrip={menuLastTrip !== null}
        companionName={companionDisplayName}
        onClose={() => setShowMenu(false)}
        onEnemies={() => router.push('/enemies')}
        onRaging={() => setShowRaging(true)}
        onLastTrip={() => { if (menuLastTrip) { setTripReport(menuLastTrip); setShowTripReport(true); } }}
        onInterview={() => router.push((interviewAnswered ? '/interview-review' : '/interview') as any)}
        onSettings={() => setShowSettings(true)}
        onQuoteOfDay={() => setShowQuoteOfDay(true)}
      />

      {/* ── Quote of the Day modal (#quote-of-day) ── */}
      <QuoteOfDayModal
        visible={showQuoteOfDay}
        companionName={companionDisplayName}
        driverName={driverName || undefined}
        onClose={() => setShowQuoteOfDay(false)}
      />

      {/* ── I'm Raging modal ── */}
      <RagingModal
        visible={showRaging}
        rageLevel={rageLevel}
        driverName={driverName || undefined}
        badDayMode={badDayMode}
        characterHint={companionCharacterRef.current}
        onClose={() => setShowRaging(false)}
      />

      {/* ── Web saved-place action sheet ── */}
      {Platform.OS === 'web' && (
        <Modal
          visible={webChipMenu !== null}
          transparent
          animationType="fade"
          onRequestClose={() => setWebChipMenu(null)}
        >
          <Pressable
            testID="web-chip-menu-overlay"
            style={styles.webChipMenuOverlay}
            onPress={() => setWebChipMenu(null)}
          >
            <Pressable
              style={styles.webChipMenu}
              onPress={(event) => event.stopPropagation()}
            >
              <Text style={styles.webChipMenuTitle} numberOfLines={1}>
                {webChipMenu?.currentName}
              </Text>
              <Pressable
                testID="web-chip-menu-rename"
                style={styles.webChipMenuAction}
                onPress={() => {
                  const target = webChipMenu;
                  if (!target) return;
                  setWebChipMenu(null);
                  if (target.kind === 'favorite') {
                    setRenameTarget(target.place);
                    setRenameText(target.currentName);
                  } else {
                    setRenameRememberedTarget(target.place);
                    setRenameRememberedText(target.currentName);
                  }
                }}
              >
                <Feather name="edit-2" size={17} color={c.foreground} />
                <Text style={styles.webChipMenuActionText}>Rename</Text>
              </Pressable>
              <Pressable
                testID="web-chip-menu-remove"
                style={styles.webChipMenuAction}
                onPress={async () => {
                  const target = webChipMenu;
                  if (!target) return;
                  setWebChipMenu(null);
                  if (target.kind === 'favorite') {
                    await removeFavorite(target.place.shortName);
                    const updated = await loadSavedPlaces();
                    setSaved(updated);
                    speakAiLine(
                      'favorite_removed',
                      'The driver just removed a saved favorite place from their list.',
                      'Removed.',
                    );
                  } else {
                    await removeRemembered(target.place.savedAt);
                    setSaved(await loadSavedPlaces());
                  }
                }}
              >
                <Feather name="trash-2" size={17} color="#dc2626" />
                <Text style={styles.webChipMenuRemoveText}>Remove</Text>
              </Pressable>
              <Pressable
                testID="web-chip-menu-cancel"
                style={styles.webChipMenuCancel}
                onPress={() => setWebChipMenu(null)}
              >
                <Text style={styles.webChipMenuCancelText}>Cancel</Text>
              </Pressable>
            </Pressable>
          </Pressable>
        </Modal>
      )}

      {/* ── Android/web rename-favorite dialog (iOS uses Alert.prompt instead) ── */}
      {Platform.OS !== 'ios' && (
        <Modal
          visible={renameTarget !== null}
          transparent
          animationType="fade"
          onRequestClose={() => setRenameTarget(null)}
        >
          <Pressable style={styles.renameOverlay} onPress={() => setRenameTarget(null)}>
            <Pressable style={styles.renameDialog} onPress={() => {}}>
              <Text style={styles.renameTitle}>Rename Favorite</Text>
              <TextInput
                style={styles.renameInput}
                value={renameText}
                onChangeText={setRenameText}
                autoFocus
                selectTextOnFocus
                placeholder="New name"
                placeholderTextColor={c.mutedForeground}
                returnKeyType="done"
                onSubmitEditing={async () => {
                  const trimmed = renameText.trim();
                  if (!trimmed || !renameTarget) return;
                  setRenameTarget(null);
                  await renameFavorite(renameTarget.shortName, trimmed);
                  const updated = await loadSavedPlaces();
                  setSaved(updated);
                  const quip =
                      companionCharacterRef.current === 'karen'
                        ? RENAME_QUIPS[Math.floor(Math.random() * RENAME_QUIPS.length)]!
                        : 'Renamed.';
                  speakAiLine(
                      'favorite_renamed',
                      'The driver just gave one of their saved favorite places a new custom name.',
                      quip,
                    );
                }}
              />
              <View style={styles.renameActions}>
                <Pressable style={styles.renameBtn} onPress={() => setRenameTarget(null)}>
                  <Text style={styles.renameBtnCancel}>Cancel</Text>
                </Pressable>
                <Pressable
                  style={[styles.renameBtn, styles.renameBtnConfirm]}
                  onPress={async () => {
                    const trimmed = renameText.trim();
                    if (!trimmed || !renameTarget) return;
                    setRenameTarget(null);
                    await renameFavorite(renameTarget.shortName, trimmed);
                    const updated = await loadSavedPlaces();
                    setSaved(updated);
                    const quip =
                      companionCharacterRef.current === 'karen'
                        ? RENAME_QUIPS[Math.floor(Math.random() * RENAME_QUIPS.length)]!
                        : 'Renamed.';
                    speakAiLine(
                      'favorite_renamed',
                      'The driver just gave one of their saved favorite places a new custom name.',
                      quip,
                    );
                  }}
                >
                  <Text style={styles.renameBtnConfirmText}>Rename</Text>
                </Pressable>
              </View>
            </Pressable>
          </Pressable>
        </Modal>
      )}

      {/* ── Android/web rename-remembered dialog (iOS uses Alert.prompt instead) ── */}
      {Platform.OS !== 'ios' && (
        <Modal
          visible={renameRememberedTarget !== null}
          transparent
          animationType="fade"
          onRequestClose={() => setRenameRememberedTarget(null)}
        >
          <Pressable style={styles.renameOverlay} onPress={() => setRenameRememberedTarget(null)}>
            <Pressable style={styles.renameDialog} onPress={() => {}}>
              <Text style={styles.renameTitle}>Rename Spot</Text>
              <TextInput
                style={styles.renameInput}
                value={renameRememberedText}
                onChangeText={setRenameRememberedText}
                autoFocus
                selectTextOnFocus
                placeholder="New name"
                placeholderTextColor={c.mutedForeground}
                returnKeyType="done"
                onSubmitEditing={async () => {
                  const trimmed = renameRememberedText.trim();
                  if (!trimmed || !renameRememberedTarget) return;
                  setRenameRememberedTarget(null);
                  await renameRemembered(renameRememberedTarget.savedAt, trimmed);
                  const updated = await loadSavedPlaces();
                  setSaved(updated);
                  const quip =
                      companionCharacterRef.current === 'karen'
                        ? RENAME_QUIPS[Math.floor(Math.random() * RENAME_QUIPS.length)]!
                        : 'Renamed.';
                  speakAiLine(
                      'remembered_renamed',
                      'The driver just gave one of their remembered spots a new custom name.',
                      quip,
                    );
                }}
              />
              <View style={styles.renameActions}>
                <Pressable style={styles.renameBtn} onPress={() => setRenameRememberedTarget(null)}>
                  <Text style={styles.renameBtnCancel}>Cancel</Text>
                </Pressable>
                <Pressable
                  style={[styles.renameBtn, styles.renameBtnConfirm]}
                  onPress={async () => {
                    const trimmed = renameRememberedText.trim();
                    if (!trimmed || !renameRememberedTarget) return;
                    setRenameRememberedTarget(null);
                    await renameRemembered(renameRememberedTarget.savedAt, trimmed);
                    const updated = await loadSavedPlaces();
                    setSaved(updated);
                    const quip =
                      companionCharacterRef.current === 'karen'
                        ? RENAME_QUIPS[Math.floor(Math.random() * RENAME_QUIPS.length)]!
                        : 'Renamed.';
                    speakAiLine(
                      'remembered_renamed',
                      'The driver just gave one of their remembered spots a new custom name.',
                      quip,
                    );
                  }}
                >
                  <Text style={styles.renameBtnConfirmText}>Rename</Text>
                </Pressable>
              </View>
            </Pressable>
          </Pressable>
        </Modal>
      )}

      {/* ── Profile edit modal ── */}
      <ProfileEditModal
        visible={showProfileEdit}
        onClose={() => setShowProfileEdit(false)}
      />

      {/* ── Avatar panel — pinned to top-right corner ── */}
      {(avatarStarting || avatarViewerUrl) && (
        <View style={[styles.avatarPanelWrap, { top: insets.top + webTop + 8 }]}>
          <AvatarPanel
            viewerUrl={avatarViewerUrl}
            starting={avatarStarting}
            onClose={handleAvatarClose}
          />
        </View>
      )}

      {/* ── Karen floating action button — tap to start a voice turn ──
           Always visible when idle so the manual turn works even with
           passive Voice toggled off. Pulsing ring shows active state. */}
      {driveMode === 'none' && !route && (
        <AnimatedKarenFab
          onPress={startManualTurn}
          voiceTurn={voiceTurn}
          bottom={controlsBottom}
          portrait={buddyPortraitThumb}
          onPortraitError={handleBuddyPortraitError}
        />
      )}

      {routing && (
        <View style={styles.loadingOverlay}>
          <ActivityIndicator color={c.primary} size="large" />
          <Text style={styles.loadingText}>{isKarenCompanion ? 'Finding your route, genius...' : 'Finding your route...'}</Text>
        </View>
      )}

      {/* ── Google Maps-style bottom navigation tab bar (idle only) ── */}
      {isIdle && (
        <View
          style={styles.gmBottomNavWrapper}
          onLayout={(e) => {
            navBarMeasuredWithGrudgeRef.current = grudgeLevel > 0;
            setIdleNavBarHeight(e.nativeEvent.layout.height);
          }}
        >
          <GrudgeBar level={grudgeLevel} />
        {/*
          Two-row nav bar — each row holds up to 5 tabs (flex: 1 fills evenly).
          Safe-area padding lives on row 2 only, so it isn't double-applied.
        */}
        <View style={styles.gmBottomNav}>
          {/* ── Row 1 ── */}
          <View style={styles.gmNavRow}>
          {/* Explore tab (active) */}
          <View style={styles.gmNavTab}>
            <View style={styles.gmNavTabActivePill}>
              <Feather name="compass" size={18} color="#1a73e8" />
            </View>
            <Text style={[styles.gmNavTabLabel, { color: '#1a73e8' }]}>Explore</Text>
          </View>

          {/* Bad Day tab — toggles badDayMode, highlights when active */}
          <Pressable
            style={styles.gmNavTab}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
              handleBadDay();
            }}
          >
            {badDayMode ? (
              <View style={[styles.gmNavTabActivePill, { backgroundColor: '#fff3e0' }]}>
                <Text style={{ fontSize: 18 }}>😤</Text>
              </View>
            ) : (
              <Text style={{ fontSize: 22 }}>😤</Text>
            )}
            <Text style={[styles.gmNavTabLabel, badDayMode && { color: '#f59e0b', fontFamily: 'Inter_600SemiBold' }]}>
              {badDayMode ? 'Bad Day ON' : 'Bad Day'}
            </Text>
          </Pressable>

          {/* Road Rage tab — Karen fights FOR the driver; fury aimed at OTHER drivers */}
          <Pressable
            testID="nav-road-rage-btn"
            style={styles.gmNavTab}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
              // Instant reaction (#instant-rage): a canned speed-aware line
              // plays immediately — crawling means jam fury, moving means
              // fury at other drivers — then the mic opens so the driver can
              // vent about what just happened. No AI round-trip before sound.
              const spd = Math.round(currentSpeedMph);
              const stuck = driveMode !== 'none' && spd < 12;
              const tapLine = characterFallback(stuck ? 'road_rage_traffic' : 'road_rage_tap', rageLevel);
              // Show the canned line immediately as a visible toast —
              // on web this IS the primary feedback since audio may be silent.
              showPokeReaction(tapLine);
              openTopicConvo(tapLine);
            }}
          >
            <Text style={{ fontSize: 22 }}>🤬</Text>
            <Text style={styles.gmNavTabLabel}>Road Rage</Text>
          </Pressable>

          {/* Poke Karen — Karen turns her fury directly ON the driver */}
          <Pressable
            testID="gm-nav-poke-btn"
            style={styles.gmNavTab}
            onPress={() => {
              if (navSpeakBusyRef.current || voiceTurnBusyRef.current) {
                // Show visible feedback on web even when the audio channel is busy.
                showPokeReaction("Hang on — I'm mid-sentence. Poke me again in a second!");
                return;
              }
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
              const reactionLine = characterFallback('poke_karen_tap', rageLevel);
              // Show the canned reaction line immediately as a visible toast —
              // on web this IS the primary feedback since audio may be silent.
              showPokeReaction(reactionLine);
              // Instant reaction (#instant-rage): canned line now, mic opens after.
              openTopicConvo(reactionLine);
            }}
          >
            <Text style={{ fontSize: 22 }}>😤</Text>
            <Text style={styles.gmNavTabLabel}>Poke</Text>
          </Pressable>

          {/* Menu tab */}
          <Pressable
            style={styles.gmNavTab}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
              handleOpenMenu();
            }}
          >
            <Feather name="menu" size={22} color="#5f6368" />
            <Text style={styles.gmNavTabLabel}>Menu</Text>
          </Pressable>
          </View>

          {/* ── Row 2 (safe-area padding lives here) ── */}
          <View style={[styles.gmNavRow, styles.gmNavRowBottom, { paddingBottom: insets.bottom + webBottom }]}>
            {/* See My Buddy — pulls up the companion portrait card */}
            <Pressable
              testID="see-buddy-tab-btn"
              style={styles.gmNavTab}
              onPress={() => {
                // Her picture doubles as the STOP button (#stop-everything):
                // if she's talking, the tap silences her and does NOT open
                // the portrait card. A quiet tap opens the card as before.
                if (stopAllSpeechNow()) return;
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                setShowBuddyModal(true);
              }}
            >
              {buddyPortraitThumb != null ? (
                <Image source={buddyPortraitThumb} onError={handleBuddyPortraitError} style={styles.gmNavBuddyThumb} />
              ) : (
                <Feather name="user" size={22} color="#5f6368" />
              )}
              {/* Her actual name, so the driver remembers what to call her
                  (#name-label). Falls back to "Buddy" before profile load. */}
              <Text style={styles.gmNavTabLabel} numberOfLines={1}>
                {companionDisplayName}
              </Text>
            </Pressable>

            {/* Mark Parking / Find my car */}
            <Pressable
              testID="parking-tab-btn"
              style={styles.gmNavTab}
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                if (!parkingSpot) {
                  markParkingSpot();
                  return;
                }
                if (Platform.OS === 'web') {
                  walkToCar();
                  return;
                }
                if (parkingSpot.photoUri) {
                  // Photo saved — show it inline in a bottom sheet instead of
                  // a text-only Alert (#926).
                  setParkingInfoVisible(true);
                  return;
                }
                const distLabel = parkingDistanceStale
                  ? ' · Location updating…'
                  : parkingDistanceLabel ? ` · ${parkingDistanceLabel} away` : '';
                Alert.alert(
                  'Your parked car',
                  [
                    `Saved ${new Date(parkingSpot.savedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}${parkingSpot.source === 'auto' ? ' (auto at trip end)' : ''}${distLabel}`,
                    parkingSpot.note,
                  ].filter(Boolean).join('\n'),
                  [
                    { text: 'Walk to my car', onPress: walkToCar },
                    { text: 'Update spot to here', onPress: markParkingSpot },
                    { text: 'Clear spot', style: 'destructive', onPress: () => { setParkingSpot(null); clearParkingSpot().catch(() => {}); } },
                    { text: 'Cancel', style: 'cancel' },
                  ],
                );
              }}
              onLongPress={() => {
                if (Platform.OS === 'web' && parkingSpot) {
                  // eslint-disable-next-line no-alert
                  if ((globalThis as { confirm?: (msg: string) => boolean }).confirm?.('Clear your saved parking spot?')) {
                    setParkingSpot(null);
                    clearParkingSpot().catch(() => {});
                  }
                }
              }}
            >
              <Text style={{ fontSize: 22 }}>{parkingSpot ? '🚶' : '🅿️'}</Text>
              <Text style={[styles.gmNavTabLabel, parkingSpot && { color: '#2563eb', fontFamily: 'Inter_600SemiBold' }]}>
                {parkingSpot
                  ? parkingDistanceStale
                    ? 'Find My Car · updating…'
                    : `Find My Car${origin ? ` · ${formatDistance(haversineMeters({ latitude: origin.latitude, longitude: origin.longitude }, { latitude: parkingSpot.latitude, longitude: parkingSpot.longitude }))}` : ''}`
                  : 'Mark Parking'}
              </Text>
            </Pressable>

            {/* Change Buddy — launches the full companion creation wizard */}
            <Pressable
              testID="change-buddy-tab-btn"
              style={styles.gmNavTab}
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                router.push('/(wizard)/step1' as any);
              }}
            >
              <Feather name="refresh-cw" size={22} color="#5f6368" />
              <Text style={styles.gmNavTabLabel}>Change Buddy</Text>
            </Pressable>

          </View>
        </View>
        </View>
      )}

      {/* Whose-turn edge glow — green band = your turn to talk, red = hers.
          Sits above every control but never blocks touches. */}
      {/* Hidden in the tiny PiP window — a 14px border band would eat it. */}
      {!inPipMode && <TurnEdgeGlow voiceTurn={voiceTurn} />}

      {/* Branded splash-to-map cinematic reveal — once per cold start, on top
          of everything, skippable with a tap. */}
      {introActive && <IntroReveal beginFade={introDiveStarted} onDone={handleIntroDone} />}
    </View>
  );
}


const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: c.background },

  // search
  searchBar: {
    position: 'absolute',
    left: 12,
    right: 68, // leave room for map controls
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: c.card,
    borderWidth: 1,
    borderColor: c.border,
    paddingHorizontal: 14,
    height: 48,
  },
  input: {
    flex: 1,
    color: c.foreground,
    fontFamily: 'Inter_500Medium',
    fontSize: 15,
  },
  modeToggle: {
    padding: 4,
  },
  resultsBox: {
    position: 'absolute',
    left: 12,
    right: 12,
    backgroundColor: c.card,
    borderWidth: 1,
    borderColor: c.border,
    borderTopWidth: 0,
    paddingVertical: 4,
    zIndex: 20,
  },
  resultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.border,
  },
  resultRowSelected: {
    backgroundColor: '#1a1a1a',
  },
  resultEmoji: {
    fontSize: 18,
    width: 24,
    textAlign: 'center',
  },
  resultContent: {
    flex: 1,
    gap: 1,
  },
  resultName: {
    color: c.foreground,
    fontFamily: 'Inter_500Medium',
    fontSize: 14,
  },
  resultAddress: {
    color: c.mutedForeground,
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
  },
  resultDist: {
    color: c.primary,
    fontFamily: 'Inter_500Medium',
    fontSize: 12,
    minWidth: 44,
    textAlign: 'right',
  },
  resultMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 1,
  },
  resultRating: {
    color: '#f59e0b',
    fontFamily: 'Inter_600SemiBold',
    fontSize: 11,
  },
  resultPrice: {
    color: '#6ee7b7',
    fontFamily: 'Inter_500Medium',
    fontSize: 11,
  },
  // Karen's AI picks section
  karenPicksSection: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.border,
    paddingBottom: 4,
    marginBottom: 4,
  },
  karenPicksHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    gap: 6,
  },
  karenPicksHeaderEmoji: {
    fontSize: 15,
  },
  karenPicksHeaderText: {
    color: c.primary,
    fontFamily: 'Inter_700Bold',
    fontSize: 13,
    letterSpacing: 0.5,
    textTransform: 'uppercase',
    flex: 1,
  },
  karenPickRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.border,
  },
  karenPickRank: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: c.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
    flexShrink: 0,
  },
  karenPickRankText: {
    color: c.primaryForeground,
    fontFamily: 'Inter_700Bold',
    fontSize: 11,
  },
  karenPickReason: {
    color: c.mutedForeground,
    fontFamily: 'Inter_400Regular',
    fontSize: 11,
    fontStyle: 'italic',
    marginTop: 3,
    lineHeight: 15,
  },

  loadMoreBtn: {
    alignItems: 'center',
    paddingVertical: 12,
  },
  loadMoreText: {
    color: c.mutedForeground,
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
  },

  // Karen face FAB
  fab: {
    position: 'absolute',
    left: 20,
    width: 60,
    height: 60,
    backgroundColor: c.primary,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 30,
    elevation: 8,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
  },
  fabKarenFace: {
    width: 60,
    height: 60,
    borderRadius: 30,
  },
  // Pulsing outer ring on the Karen FAB — animated opacity/borderColor set at runtime
  // Compact PiP next-turn strip (#pip) — one line across the top of the
  // miniature window; everything else is map.
  pipStrip: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: 'rgba(17,24,39,0.88)',
  },
  pipStripText: {
    flex: 1,
    color: '#fff',
    fontFamily: 'Inter_600SemiBold',
    fontSize: 13,
  },
  pipStripEta: {
    color: '#4ade80',
    fontFamily: 'Inter_700Bold',
    fontSize: 13,
  },
  turnEdgeGlow: {
    ...StyleSheet.absoluteFillObject,
    borderWidth: 14,
    // Below the settings sheet (50) and hazard callout (40) so the glow never
    // paints over dialogs — it's ambience, not chrome.
    zIndex: 30,
    // Deliberately no Android elevation — on a full-screen view it paints a
    // screen-wide drop shadow that pulses with the animated opacity, so the
    // whole map appeared to brighten/darken (#glow-flicker). Render order
    // (mounted after the map) already keeps the border strip on top.
  },
  fabRing: {
    position: 'absolute',
    top: -5,
    left: -5,
    right: -5,
    bottom: -5,
    borderRadius: 35,
    borderWidth: 3,
    borderColor: 'transparent',
  },

  // Avatar panel — pinned to top-right corner, above all other overlays
  avatarPanelWrap: {
    position: 'absolute',
    right: 8,
    zIndex: 30,
  },

  // JERK button (#48) — rounded pill on left side during navigation.
  // Toned down from the original big red box: smaller, fully rounded,
  // softer shadow, subtle darker-red border.
  jerkBtn: {
    position: 'absolute',
    left: 12,
    backgroundColor: '#dc2626',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.25)',
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
  },
  jerkBtnText: {
    color: '#ffffff',
    fontFamily: 'Inter_700Bold',
    fontSize: 13,
    letterSpacing: 1.2,
  },
  followCameraRecenterChip: {
    position: 'absolute',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: '#2563eb',
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.32)',
    elevation: 5,
    shadowColor: '#000',
    shadowOpacity: 0.28,
    shadowRadius: 7,
    shadowOffset: { width: 0, height: 3 },
  },
  followCameraRecenterText: {
    color: '#ffffff',
    fontFamily: 'Inter_700Bold',
    fontSize: 14,
  },
  // Compact poke pill shown above the JERK button while navigating
  navPokeBtn: {
    position: 'absolute',
    left: 12,
    backgroundColor: '#1c1c1e',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)',
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
  },
  navPokeBtnText: {
    color: '#ffffff',
    fontFamily: 'Inter_700Bold',
    fontSize: 13,
    letterSpacing: 1.2,
  },

  // jerk cluster badge callout (#102)
  jerkClusterPin: {
    backgroundColor: '#ef4444',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderWidth: 1,
    borderColor: '#fff',
  },
  jerkClusterText: {
    color: '#ffffff',
    fontFamily: 'Inter_700Bold',
    fontSize: 12,
  },
  // small tier (2–4): base style — no overrides needed
  jerkClusterPin_small: {},
  jerkClusterText_small: {},
  // medium tier (5–9): slightly larger, deeper red
  jerkClusterPin_medium: {
    backgroundColor: '#dc2626',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderWidth: 2,
    borderColor: '#fca5a5',
  },
  jerkClusterText_medium: {
    fontSize: 14,
  },
  // large tier (10+): biggest badge, bright red border, bold count
  jerkClusterPin_large: {
    backgroundColor: '#b91c1c',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderWidth: 2.5,
    borderColor: '#ff0000',
    borderRadius: 8,
  },
  jerkClusterText_large: {
    fontSize: 17,
  },

  // hazard confirm callout (#73)
  hazardCalloutOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 40,
  },
  hazardCallout: {
    backgroundColor: c.card,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: 12,
    paddingHorizontal: 24,
    paddingVertical: 20,
    alignItems: 'center',
    width: 260,
    gap: 6,
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 10,
  },
  hazardCalloutEmoji: {
    fontSize: 36,
  },
  hazardCalloutTitle: {
    color: c.foreground,
    fontFamily: 'Inter_700Bold',
    fontSize: 16,
    marginTop: 2,
  },
  hazardCalloutSub: {
    color: c.mutedForeground,
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    marginBottom: 8,
  },
  hazardCalloutRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  hazardConfirmBtn: {
    backgroundColor: c.primary,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 8,
  },
  hazardConfirmBtnText: {
    color: c.primaryForeground,
    fontFamily: 'Inter_600SemiBold',
    fontSize: 14,
  },
  hazardDismissBtn: {
    backgroundColor: c.muted,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 8,
  },
  hazardDismissBtnText: {
    color: c.mutedForeground,
    fontFamily: 'Inter_600SemiBold',
    fontSize: 14,
  },

  // car dot in sim mode
  parkingPin: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#2563eb',
    borderWidth: 2,
    borderColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
  },
  chooseMapOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
    zIndex: 200,
    elevation: 20,
  },
  chooseMapCard: {
    backgroundColor: c.card,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    padding: 18,
    paddingBottom: 34,
  },
  chooseMapHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  chooseMapTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: c.foreground,
  },
  chooseMapRow: {
    flexDirection: 'row',
    gap: 10,
  },
  mapTypeItem: {
    flex: 1,
    alignItems: 'center',
    gap: 8,
  },
  mapThumb: {
    width: 72,
    height: 72,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 3,
    borderColor: 'transparent',
  },
  mapThumbActive: {
    borderColor: '#12808c', // Google's teal selection ring
  },
  mapThumbDefault: { backgroundColor: '#e6efe2' },
  mapThumbSatellite: { backgroundColor: '#46584a' },
  mapThumbTerrain: { backgroundColor: '#dde7d4' },
  mapThumbTraffic: { backgroundColor: '#f2f4f0' },
  mapThumbBuildings: { backgroundColor: '#eceff3' },
  mapThumbTransit: { backgroundColor: '#eef3fb' },
  mapThumbBike: { backgroundColor: '#edf6ef' },
  mapThumbStreet: { backgroundColor: '#fbf3e6' },
  mapThumbCameras: { backgroundColor: '#f2edfa' },
  chooseMapDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: c.border,
    marginVertical: 16,
  },
  chooseMapSection: {
    fontSize: 16,
    fontWeight: '700',
    color: c.foreground,
    marginBottom: 12,
  },
  chooseMapLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: c.mutedForeground,
  },
  chooseMapLabelActive: {
    color: '#1a73e8', // Google blue for the selected label
  },
  stopPin: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#f97316',
    borderWidth: 2,
    borderColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stopPinText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 12,
    color: '#fff',
  },
  parkingPinText: {
    color: '#fff',
    fontSize: 15,
    fontFamily: 'Inter_700Bold',
    includeFontPadding: false,
  },

  // Parking note / photo modal
  parkingNoteBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  parkingNoteSheet: {
    backgroundColor: c.card,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    borderTopWidth: 1,
    borderColor: c.border,
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 36,
    gap: 12,
  },
  parkingNoteTitle: {
    fontSize: 17,
    fontFamily: 'Inter_700Bold',
    color: c.foreground,
  },
  parkingNoteSubtitle: {
    fontSize: 13,
    fontFamily: 'Inter_400Regular',
    color: c.mutedForeground,
    marginTop: -4,
  },
  parkingNoteInput: {
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    fontFamily: 'Inter_400Regular',
    color: c.foreground,
    backgroundColor: c.background,
  },
  parkingNotePhotoBtn: {
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    backgroundColor: c.background,
  },
  parkingNotePhotoBtnText: {
    fontSize: 14,
    fontFamily: 'Inter_500Medium',
    color: c.foreground,
  },
  parkingNotePhotoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  parkingNotePhotoThumb: {
    width: 60,
    height: 60,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: c.border,
  },
  parkingNotePhotoRemove: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.background,
  },
  parkingNotePhotoRemoveText: {
    fontSize: 13,
    fontFamily: 'Inter_500Medium',
    color: '#ef4444',
  },
  parkingInfoPhoto: {
    width: '100%',
    height: 240,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.background,
  },
  parkingInfoNote: {
    fontSize: 15,
    fontFamily: 'Inter_500Medium',
    color: c.foreground,
  },
  parkingNoteActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  parkingNoteBtn: {
    flex: 1,
    paddingVertical: 13,
    borderRadius: 10,
    alignItems: 'center',
  },
  parkingNoteBtnSecondary: {
    backgroundColor: c.background,
    borderWidth: 1,
    borderColor: c.border,
  },
  parkingNoteBtnSecondaryText: {
    fontSize: 14,
    fontFamily: 'Inter_600SemiBold',
    color: c.mutedForeground,
  },
  parkingNoteBtnPrimary: {
    backgroundColor: '#2563eb',
  },
  parkingNoteBtnPrimaryText: {
    fontSize: 14,
    fontFamily: 'Inter_600SemiBold',
    color: '#fff',
  },
  carDot: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: c.primary,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: c.primaryForeground,
  },
  // Elevated car puck — translucent halo ring around a shadowed core
  // Google-style position puck (#puck-visible v2, field report Aug 2026):
  // the old brand-red core disappeared against the red route tube. Google's
  // visual language — soft blue halo, WHITE disc, bold blue chevron — reads
  // instantly against both the route and the pale basemap, so we match it.
  puckHalo: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: 'rgba(26,115,232,0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  puckCore: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.08)',
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
    elevation: 10,
  },
  // Upcoming-maneuver glow dot on the route tube
  maneuverGlowOuter: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(255,255,255,0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  maneuverGlowInner: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#ffffff',
    borderWidth: 2,
    borderColor: c.primary,
  },
  routeChevron: {
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    // Subtle: no background — the white chevron reads directly on the
    // bright route core, with a faint shadow for satellite mode.
    shadowColor: '#000',
    shadowOpacity: 0.4,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 1 },
  },
  cameraDot: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#7c3aed',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: '#fff',
  },
  cameraReportDot: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#a78bfa',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: '#fff',
  },

  // loading overlay
  loadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(10,10,10,0.75)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
  },
  loadingText: {
    color: c.foreground,
    fontFamily: 'Inter_600SemiBold',
    fontSize: 16,
  },

  // settings panel (slides up from bottom)
  settingsOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
    zIndex: 50,
  },
  settingsPanel: {
    backgroundColor: c.card,
    borderTopWidth: 1,
    borderTopColor: c.border,
    paddingTop: 8,
    paddingHorizontal: 16,
    maxHeight: '92%',
  },
  settingsHandle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    backgroundColor: c.border,
    borderRadius: 2,
    marginBottom: 16,
  },
  settingsLabel: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 11,
    color: c.mutedForeground,
    letterSpacing: 2,
    paddingBottom: 8,
    paddingTop: 4,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingBottom: 12,
    alignItems: 'center',
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.background,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  chipActive: { backgroundColor: c.primary, borderColor: c.primary },
  chipDanger: { borderColor: '#ef4444' },
  memoryCard: {
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.background,
    padding: 12,
    marginBottom: 12,
    gap: 10,
  },
  memoryLoadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  memoryBody: {
    color: c.mutedForeground,
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    lineHeight: 19,
  },
  memoryMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  memoryTripCount: {
    color: c.foreground,
    fontFamily: 'Inter_600SemiBold',
    fontSize: 13,
  },
  memoryExcerpt: {
    color: c.mutedForeground,
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    lineHeight: 18,
  },
  memoryForgetButton: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: '#7f1d1d',
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  memoryForgetText: {
    color: '#ef4444',
    fontFamily: 'Inter_600SemiBold',
    fontSize: 11,
    letterSpacing: 0.7,
  },
  memoryButtonDisabled: {
    opacity: 0.6,
  },
  memoryRetryButton: {
    alignSelf: 'flex-start',
    marginTop: 9,
    borderWidth: 1,
    borderColor: c.border,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  memoryRetryText: {
    color: c.foreground,
    fontFamily: 'Inter_600SemiBold',
    fontSize: 11,
    letterSpacing: 0.7,
  },
  deleteConfirmPanel: {
    backgroundColor: c.card,
    borderTopWidth: 1,
    borderTopColor: '#7f1d1d',
    paddingTop: 24,
    paddingHorizontal: 20,
    gap: 12,
  },
  deleteConfirmTitle: {
    fontFamily: 'Inter_700Bold',
    fontSize: 18,
    color: '#f5f5f5',
    textAlign: 'center',
    marginBottom: 4,
  },
  deleteConfirmBody: {
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    color: '#999',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 8,
  },
  deleteConfirmBtn: {
    backgroundColor: '#7f1d1d',
    paddingVertical: 14,
    borderRadius: 8,
    alignItems: 'center',
  },
  deleteConfirmBtnText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 14,
    color: '#fca5a5',
    letterSpacing: 1,
  },
  deleteConfirmCancel: {
    paddingVertical: 14,
    alignItems: 'center',
  },
  deleteConfirmCancelText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 14,
    color: '#666',
    letterSpacing: 0.5,
  },
  chipWithThumb: { paddingHorizontal: 8, paddingVertical: 6 },
  chipThumb: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: c.border,
  },
  chipThumbActive: { borderColor: c.primaryForeground },
  chipText: {
    color: c.mutedForeground,
    fontFamily: 'Inter_600SemiBold',
    fontSize: 12,
    letterSpacing: 0.3,
  },
  savedBar: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 10,
  },
  slotBanner: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 10,
    backgroundColor: c.primary,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
  },
  slotBannerText: {
    flex: 1,
    color: c.primaryForeground,
    fontFamily: 'Inter_600SemiBold',
    fontSize: 13,
  },
  slotBannerCancel: {
    color: 'rgba(255,255,255,0.7)',
    fontFamily: 'Inter_500Medium',
    fontSize: 13,
  },
  alongPanel: {
    position: 'absolute',
    left: 12,
    right: 12,
    maxHeight: 320,
    backgroundColor: c.card,
    borderRadius: 14,
    padding: 12,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 8,
  },
  alongHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  alongTitle: { color: c.foreground, fontFamily: 'Inter_700Bold', fontSize: 14 },
  alongChipRow: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  alongChip: {
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: 16,
    paddingHorizontal: 10,
    paddingVertical: 5,
    backgroundColor: c.background,
  },
  alongChipActive: { backgroundColor: '#0e7490', borderColor: '#0e7490' },
  alongChipText: { color: c.foreground, fontFamily: 'Inter_600SemiBold', fontSize: 12 },
  alongEmpty: { color: c.mutedForeground, fontFamily: 'Inter_400Regular', fontSize: 13, marginTop: 10, textAlign: 'center' },
  alongList: { marginTop: 8, maxHeight: 200 },
  alongRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.border,
    gap: 8,
  },
  alongName: { color: c.foreground, fontFamily: 'Inter_600SemiBold', fontSize: 13 },
  alongAddr: { color: c.mutedForeground, fontFamily: 'Inter_400Regular', fontSize: 11 },
  alongDetour: { color: '#0e7490', fontFamily: 'Inter_700Bold', fontSize: 12 },
  destPreviewWrap: {
    position: 'absolute',
    right: 12,
    borderRadius: 10,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.85)',
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 5,
  },
  destPreviewImg: { width: 128, height: 72 },
  arrivalBanner: {
    position: 'absolute',
    alignSelf: 'center',
    zIndex: 20,
    backgroundColor: '#1a7f37',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 24,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 6,
    elevation: 6,
    maxWidth: '85%',
  },
  arrivalBannerText: {
    color: '#fff',
    fontFamily: 'Inter_600SemiBold',
    fontSize: 14,
  },
  gpsLostBanner: {
    position: 'absolute',
    alignSelf: 'center',
    zIndex: 20,
    backgroundColor: '#8a6d00',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 24,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 6,
    elevation: 6,
    maxWidth: '85%',
  },
  gpsLostBannerText: {
    color: '#fff',
    fontFamily: 'Inter_600SemiBold',
    fontSize: 14,
  },
  fasterRouteBanner: {
    position: 'absolute',
    alignSelf: 'center',
    zIndex: 20,
    backgroundColor: c.card,
    borderWidth: 1,
    borderColor: c.border,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 24,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 6,
    elevation: 6,
    gap: 10,
  },
  fasterRouteText: {
    color: c.foreground,
    fontFamily: 'Inter_600SemiBold',
    fontSize: 13,
    flexShrink: 1,
  },
  fasterRouteSwitchBtn: {
    backgroundColor: c.primary,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
  },
  fasterRouteSwitchText: {
    color: c.primaryForeground,
    fontFamily: 'Inter_700Bold',
    fontSize: 12,
    letterSpacing: 0.5,
  },
  fasterRouteDismissBtn: { paddingHorizontal: 4 },
  fasterRouteDismissText: { color: c.mutedForeground, fontSize: 14 },
  recalculatingBanner: {
    position: 'absolute',
    alignSelf: 'center',
    zIndex: 20,
    backgroundColor: c.primary,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 24,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 6,
    elevation: 6,
  },
  /** Overrides recalculatingBanner background for the "New route found" success flash. */
  routeFoundBanner: {
    backgroundColor: '#16a34a', // green-600
  },
  recalculatingText: {
    color: c.primaryForeground,
    fontFamily: 'Inter_700Bold',
    fontSize: 13,
    letterSpacing: 1,
  },
  wakeWarningToast: {
    position: 'absolute',
    alignSelf: 'center',
    zIndex: 20,
    backgroundColor: '#b91c1c',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 22,
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 6,
    elevation: 6,
  },
  wakeWarningText: {
    color: '#fff',
    fontFamily: 'Inter_500Medium',
    fontSize: 13,
  },
  // Poke reaction toast — dark pill anchored to the bottom of the screen so it
  // doesn't obscure the nav HUD at the top. Shows companion's reaction line
  // immediately on tap — the primary feedback path on web where audio is silent.
  pokeReactionToast: {
    position: 'absolute',
    alignSelf: 'center',
    zIndex: 20,
    backgroundColor: 'rgba(28,28,30,0.93)',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 22,
    maxWidth: '80%',
    shadowColor: '#000',
    shadowOpacity: 0.4,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 8,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  pokeReactionText: {
    color: '#fff',
    fontFamily: 'Inter_500Medium',
    fontSize: 13,
    lineHeight: 18,
  },
  rerouteFailureToast: {
    position: 'absolute',
    alignSelf: 'center',
    zIndex: 20,
    backgroundColor: '#b45309',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 22,
    maxWidth: '86%',
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
    elevation: 8,
  },
  rerouteFailureText: {
    color: '#fff',
    fontFamily: 'Inter_500Medium',
    fontSize: 13,
    lineHeight: 18,
  },
  walkArrowWrap: {
    position: 'absolute',
    alignSelf: 'center',
    alignItems: 'center',
    zIndex: 30,
  },
  walkArrowBadge: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: 'rgba(37, 99, 235, 0.92)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 3,
    borderColor: '#fff',
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 8,
  },
  walkArrowLabelPill: {
    marginTop: 6,
    backgroundColor: 'rgba(17, 24, 39, 0.85)',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  walkArrowLabelText: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '700',
  },
  introCueToast: {
    position: 'absolute',
    alignSelf: 'center',
    zIndex: 20,
    backgroundColor: c.primary,
    flexDirection: 'column',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 16,
    maxWidth: '74%',
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 6,
    elevation: 6,
  },
  introCueHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  introCueEmoji: {
    fontSize: 18,
    marginRight: 8,
  },
  introCueText: {
    color: c.primaryForeground,
    fontFamily: 'Inter_600SemiBold',
    fontSize: 13,
    flexShrink: 1,
  },
  introCueLine: {
    color: c.primaryForeground,
    fontFamily: 'Inter_500Medium',
    fontSize: 12,
    opacity: 0.92,
    marginTop: 4,
  },

  // ── Voice debug overlay ──────────────────────────────────────────────────
  voiceDebugBox: {
    position: 'absolute',
    left: 8,
    right: 8,
    bottom: 320,
    zIndex: 26,
    backgroundColor: 'rgba(0,0,0,0.78)',
    borderRadius: 10,
    padding: 8,
  },
  voiceDebugLine: {
    color: '#a7f3d0',
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
    fontSize: 10,
    lineHeight: 14,
  },

  // ── Layers dropdown (top bar) ─────────────────────────────────────────────
  layersDropdown: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 30,
    backgroundColor: '#fff',
    borderRadius: 12,
    paddingVertical: 4,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 8,
  },
  layersItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  layersItemEmoji: {
    fontSize: 18,
  },
  layersItemText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 14,
    color: '#202124',
  },
  layersItemSub: {
    fontFamily: 'Inter_400Regular',
    fontSize: 11,
    color: '#5f6368',
    marginTop: 1,
  },

  // ── Google Maps-style top container ──────────────────────────────────────
  gmTopContainer: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 15,
  },
  gmSearchPill: {
    backgroundColor: '#ffffff',
    borderRadius: 26,
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 14,
    paddingRight: 8,
    elevation: 5,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 2 },
  },
  gmLogoEmoji: {
    fontSize: 20,
    marginRight: 10,
  },
  gmSearchInput: {
    flex: 1,
    color: '#1a1a1a',
    fontFamily: 'Inter_500Medium',
    fontSize: 15,
  },
  gmSlotText: {
    // Fixed-width emoji cue — the slot TextInput is the sole flexible child
    // (flex:1 here left the input squeezed to half the pill) (#save-slot-input).
    color: '#1a1a1a',
    fontFamily: 'Inter_500Medium',
    fontSize: 14,
    marginRight: 6,
  },
  gmIconBtn: {
    padding: 8,
  },
  gmDivider: {
    width: 1,
    height: 22,
    backgroundColor: '#e0e0e0',
    marginHorizontal: 2,
  },
  gmProfileCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: c.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 4,
  },
  gmProfileText: {
    color: '#ffffff',
    fontFamily: 'Inter_700Bold',
    fontSize: 14,
  },
  gmCategoryRow: {
    marginTop: 10,
  },
  gmCategoryChip: {
    backgroundColor: '#ffffff',
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 9,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 6,
    elevation: 3,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
  },
  gmCategoryText: {
    color: '#1a1a1a',
    fontFamily: 'Inter_500Medium',
    fontSize: 13,
  },
  gmCategoryChipSaved: {
    backgroundColor: '#fff5f5',
    borderWidth: 1.5,
    borderColor: c.primary,
  },
  gmCategoryTextSaved: {
    color: c.primary,
    fontFamily: 'Inter_700Bold',
  },
  gmCategoryEmoji: {
    fontSize: 14,
  },

  // ── Google Maps-style bottom navigation tab bar ───────────────────────────
  gmBottomNavWrapper: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    zIndex: 12,
  },
  gmBottomNav: {
    backgroundColor: '#ffffff',
    borderTopWidth: 1,
    borderTopColor: '#e8e8e8',
    flexDirection: 'column',
    elevation: 8,
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: -2 },
  },
  gmNavRow: {
    flexDirection: 'row',
    paddingTop: 8,
    paddingBottom: 4,
  },
  gmNavRowBottom: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#e8e8e8',
    paddingTop: 6,
  },
  gmNavTab: {
    flex: 1,
    alignItems: 'center',
    paddingBottom: 4,
    gap: 3,
  },
  gmNavTabActivePill: {
    backgroundColor: '#e8f0fe',
    paddingHorizontal: 20,
    paddingVertical: 3,
    borderRadius: 12,
  },
  gmNavTabLabel: {
    fontSize: 11,
    fontFamily: 'Inter_500Medium',
    color: '#5f6368',
    // Keep long labels (e.g. a custom companion name on the buddy tab) inside
    // their equally-flexed tab: without a maxWidth, a Text child of an
    // alignItems:'center' column sizes to its content and can overflow the
    // tab on small phones instead of ellipsizing (#1184).
    maxWidth: '100%',
    paddingHorizontal: 2,
    textAlign: 'center',
  },
  gmNavBuddyThumb: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: c.primary,
  },

  // ── Android rename-favorite dialog ───────────────────────────────────────
  renameOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 32,
  },
  renameDialog: {
    width: '100%',
    backgroundColor: c.background,
    borderRadius: 14,
    padding: 20,
    elevation: 8,
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  renameTitle: {
    fontFamily: 'Inter_700Bold',
    fontSize: 16,
    color: c.foreground,
    marginBottom: 12,
  },
  renameInput: {
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: 'Inter_400Regular',
    fontSize: 15,
    color: c.foreground,
    backgroundColor: c.card,
    marginBottom: 16,
  },
  renameActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
  },
  renameBtn: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
  },
  renameBtnCancel: {
    fontFamily: 'Inter_500Medium',
    fontSize: 14,
    color: c.mutedForeground,
  },
  renameBtnConfirm: {
    backgroundColor: c.primary,
  },
  renameBtnConfirmText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 14,
    color: c.primaryForeground,
  },

  // ── Web saved-place action sheet ─────────────────────────────────────────
  webChipMenuOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
    padding: 16,
  },
  webChipMenu: {
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
    backgroundColor: c.background,
    borderRadius: 18,
    padding: 8,
    elevation: 8,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 5 },
  },
  webChipMenuTitle: {
    fontFamily: 'Inter_700Bold',
    fontSize: 15,
    color: c.foreground,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 8,
  },
  webChipMenuAction: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 10,
    paddingHorizontal: 14,
  },
  webChipMenuActionText: {
    fontFamily: 'Inter_500Medium',
    fontSize: 16,
    color: c.foreground,
  },
  webChipMenuRemoveText: {
    fontFamily: 'Inter_500Medium',
    fontSize: 16,
    color: '#dc2626',
  },
  webChipMenuCancel: {
    minHeight: 48,
    justifyContent: 'center',
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: c.border,
    marginTop: 4,
  },
  webChipMenuCancelText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 16,
    color: c.mutedForeground,
  },

  // ── Shotgun Buddy discovery banner ───────────────────────────────────────
  wizardBanner: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 30,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: c.primary,
    borderRadius: 10,
    paddingVertical: 10,
    paddingLeft: 12,
    paddingRight: 8,
    elevation: 6,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  wizardBannerBody: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  wizardBannerEmoji: {
    fontSize: 24,
  },
  wizardBannerText: {
    flex: 1,
    gap: 2,
  },
  wizardBannerTitle: {
    fontFamily: 'Inter_700Bold',
    fontSize: 14,
    color: '#fff',
    letterSpacing: 0.3,
  },
  wizardBannerSub: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    color: 'rgba(255,255,255,0.85)',
  },
  wizardBannerClose: {
    width: 32,
    height: 32,
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: 4,
  },
});
/** Warn about a community hazard when the car is within 0.5 miles (#72). */
const HAZARD_WARN_METERS = 804;

/** Upper bound on the speed-adaptive hazard warning radius (~0.93 mi).
 *  Without it the 30-second lookahead grows unbounded with speed — at
 *  100 mph it would warn ~1.34 km ahead, and simulator speeds push it
 *  further, which feels premature and erodes trust in the alerts (#592). */
const MAX_HAZARD_WARN_METERS = 1500;
/** Suppress hazard proximity warnings when the driver is effectively stopped (e.g. red light). */
const MIN_SPEED_MPH = 5;

/** If a qualifying arrival fix is followed by a position well past the pin,
 *  the driver likely passed through the destination zone between sparse GPS
 *  readings. End the active GPS trip instead of leaving navigation running. */
const ARRIVE_NEAR_MISS_METERS = 80;
