/**
 * Development-only, deterministic states used to capture faithful store
 * screenshots from the running Expo app. Production builds redirect home.
 */
import React from 'react';
import { ImageBackground, StyleSheet, Text, View } from 'react-native';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import NavigationHUD from '@/components/NavigationHUD';
import RageOMeter, { type RageEvent } from '@/components/RageOMeter';
import TripReportCard from '@/components/TripReportCard';
import RagerRemembersCard from '@/components/RagerRemembersCard';
import Step1 from '@/app/(wizard)/step1';
import { WizardProvider } from '@/contexts/WizardContext';
import colors from '@/constants/colors';
import type { RouteStep } from '@/lib/nav';
import type { TripSummary } from '@/lib/tripHistory';

const c = colors.light;
const NEXT_STEP: RouteStep = {
  instruction: 'Turn right onto East 42nd Street',
  distanceMeters: 640,
  lat: 40.7552,
  lon: -73.9791,
  maneuverType: 'right',
  lanes: [
    { indications: ['left'], isRecommended: false },
    { indications: ['straight'], isRecommended: false },
    { indications: ['right'], isRecommended: true },
  ],
};
const THEN_STEP: RouteStep = {
  instruction: 'Continue onto FDR Drive',
  distanceMeters: 1200,
  lat: 40.7528,
  lon: -73.9765,
  maneuverType: 'ramp-right',
};
const EVENTS: RageEvent[] = [
  { id: 'missed-turn', icon: '↪', label: 'Missed the turn onto Broadway', pts: 15, timestamp: Date.now() - 120_000 },
  { id: 'speeding', icon: '⚡', label: 'Nine miles over the speed limit', pts: 8, timestamp: Date.now() - 240_000 },
  { id: 'merge', icon: '!', label: 'That merge needed an apology', pts: 12, timestamp: Date.now() - 420_000 },
];
const TRIP: TripSummary = {
  id: 'store-preview-trip',
  date: '2026-08-20T12:00:00.000Z',
  destinationName: '55 Water Street',
  distanceMeters: 6115,
  durationSeconds: 1080,
  rageScore: 63,
  rageLevel: 2,
  wrongTurns: 2,
  speedingEvents: 1,
  finalVerdict: 'You got there. Eventually. The route did most of the work.',
  lastRagerQuote: 'That merge had all the confidence and none of the planning.',
  hadBadDay: false,
  travelMode: 'driving',
};

function DemoMap({ remembers = false }: { remembers?: boolean }) {
  const insets = useSafeAreaInsets();

  return (
    <View style={styles.fill}>
      <ImageBackground
        source={require('../store-assets/store-map-preview.png')}
        style={styles.fill}
        resizeMode="cover"
      >
        <View style={styles.mapTint} />
        <Svg style={StyleSheet.absoluteFill} viewBox="0 0 414 896" preserveAspectRatio="none">
          <Path
            d="M44 830 C100 746 124 670 160 604 C205 522 267 499 284 420 C302 336 278 265 342 185 C363 158 382 134 414 114"
            fill="none"
            stroke={c.routeOutline}
            strokeWidth={14}
            strokeLinecap="round"
          />
          <Path
            d="M44 830 C100 746 124 670 160 604 C205 522 267 499 284 420 C302 336 278 265 342 185 C363 158 382 134 414 114"
            fill="none"
            stroke={c.route}
            strokeWidth={8}
            strokeLinecap="round"
          />
        </Svg>
        <View style={styles.carPuck}>
          <Feather name="navigation" size={16} color="#fff" />
        </View>
        <View style={styles.destinationPin}>
          <Feather name="map-pin" size={21} color="#fff" />
        </View>
      </ImageBackground>
      {remembers ? (
        <>
          <View style={[styles.searchBar, { top: insets.top + 10 }]}>
            <Feather name="search" size={18} color={c.mutedForeground} />
            <Text style={styles.searchText}>Where to?</Text>
          </View>
          <View style={[styles.remembersWrap, { top: insets.top + 72 }]}>
            <RagerRemembersCard
              mistakes={[
                'Last Thursday: 2 wrong turns on the way to Brooklyn.',
                'You passed this same exit before. Karen remembers.',
              ]}
              onDismiss={() => {}}
              disableAnimation
            />
          </View>
        </>
      ) : (
        <NavigationHUD
          nextStep={NEXT_STEP}
          thenStep={THEN_STEP}
          distanceToStep={640}
          remainingSeconds={1080}
          speedMph={37}
          speedLimit={30}
          rageScore={63}
          rageEvents={EVENTS}
          topOffset={insets.top + 10}
          trafficDelaySeconds={300}
          hazardRadiusMeters={1200}
          lanes={NEXT_STEP.lanes}
          voiceOn
          onToggleVoice={() => {}}
          onShare={() => {}}
          disableAnimation
        />
      )}
    </View>
  );
}

function RagePreview() {
  return (
    <View style={styles.centered}>
      <View style={styles.ragePreviewBar}>
        <Text style={styles.previewEyebrow}>LIVE DRIVE</Text>
        <RageOMeter score={63} events={EVENTS} initialExpanded />
      </View>
    </View>
  );
}

export default function StorePreview() {
  const { screen } = useLocalSearchParams<{ screen?: string }>();
  if (!__DEV__) return <Redirect href="/" />;

  if (screen === 'rage') return <RagePreview />;
  if (screen === 'report') {
    return (
      <View style={styles.centered}>
        <TripReportCard visible trip={TRIP} onDismiss={() => {}} disableAnimation />
      </View>
    );
  }
  if (screen === 'characters') {
    return (
      <WizardProvider>
        <Step1 />
      </WizardProvider>
    );
  }
  if (screen === 'remembers') return <DemoMap remembers />;
  return <DemoMap />;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  centered: {
    flex: 1,
    backgroundColor: c.background,
    justifyContent: 'center',
  },
  mapTint: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(210,229,247,0.22)',
  },
  carPuck: {
    position: 'absolute',
    left: 31,
    bottom: 44,
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.primary,
    borderWidth: 3,
    borderColor: '#fff',
    transform: [{ rotate: '35deg' }],
    ...colors.shadow,
  },
  destinationPin: {
    position: 'absolute',
    right: -2,
    top: 88,
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.primary,
    borderWidth: 3,
    borderColor: '#fff',
    ...colors.shadow,
  },
  ragePreviewBar: {
    backgroundColor: c.card,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: c.border,
  },
  previewEyebrow: {
    color: c.primary,
    fontFamily: 'Inter_700Bold',
    fontSize: 12,
    letterSpacing: 3,
    paddingHorizontal: 16,
    paddingTop: 14,
  },
  searchBar: {
    position: 'absolute',
    left: 12,
    right: 12,
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    backgroundColor: c.card,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: colors.radiusLg,
    ...colors.shadow,
  },
  searchText: {
    color: c.mutedForeground,
    fontFamily: 'Inter_500Medium',
    fontSize: 16,
  },
  remembersWrap: {
    position: 'absolute',
    left: 12,
    right: 12,
  },
});