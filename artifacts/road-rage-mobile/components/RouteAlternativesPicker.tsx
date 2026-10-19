/**
 * RouteAlternativesPicker — horizontal list of route options.
 * Shows ETA, distance, and via-road for each alternative.
 * User taps one to select it.
 */
import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import colors from '@/constants/colors';
import { type RageRoute } from '@/lib/nav';
import { buildRouteTabs } from '@/lib/routeAltsSync';

const c = colors.light;

const ROUTE_JABS = ['Rager approves. Barely.', "She's watching you.", 'Bold choice, genius.'];

interface Props {
  routes: RageRoute[];
  selectedIdx: number;
  onSelect: (idx: number) => void;
  /** Optional per-route ALPR camera counts (parallel to `routes`). */
  cameraCounts?: number[];
}

export default function RouteAlternativesPicker({ routes, selectedIdx, onSelect, cameraCounts }: Props) {
  if (routes.length <= 1) return null;
  const minCameraCount =
    cameraCounts && cameraCounts.length
      ? Math.min(...cameraCounts)
      : null;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}
      style={styles.container}
    >
      {buildRouteTabs(routes).map((tab, i) => {
        const r = routes[i]!;
        const active = i === selectedIdx;
        const camCount = cameraCounts?.[i];
        const isMinCameras =
          minCameraCount !== null && camCount !== undefined && camCount === minCameraCount;
        return (
          <Pressable
            key={i}
            testID={`route-alt-${i}`}
            onPress={() => onSelect(i)}
            style={[styles.card, active && styles.cardActive]}
          >
            <Text style={[styles.cardLabel, active && styles.cardLabelActive]}>
              {tab.label}
            </Text>
            <Text style={[styles.cardTime, active && styles.cardTimeActive]}>
              {tab.time}
            </Text>
            <Text style={styles.cardDist}>{tab.distance}</Text>
            {r.staticDurationSeconds != null &&
            r.durationSeconds - r.staticDurationSeconds >= 120 ? (
              <Text style={styles.cardTraffic} numberOfLines={1} testID={`route-alt-${i}-traffic`}>
                +{Math.round((r.durationSeconds - r.staticDurationSeconds) / 60)} min traffic
              </Text>
            ) : null}
            {r.summary ? (
              <Text style={styles.cardVia} numberOfLines={1}>via {r.summary}</Text>
            ) : null}
            {camCount !== undefined && (
              <Text
                style={[styles.cardCameras, isMinCameras && styles.cardCamerasMin]}
                numberOfLines={1}
              >
                {isMinCameras && camCount === 0 ? '📷 0 · no cameras' : `📷 ${camCount}`}
              </Text>
            )}
            {active && <Text style={styles.cardJab}>{ROUTE_JABS[i] ?? ''}</Text>}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  row: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    alignItems: 'stretch',
  },
  card: {
    width: 110,
    backgroundColor: c.background,
    borderWidth: 1,
    borderColor: c.border,
    padding: 10,
    gap: 2,
  },
  cardActive: { borderColor: c.primary, backgroundColor: '#1a0000' },
  cardLabel: {
    color: c.mutedForeground,
    fontFamily: 'Inter_700Bold',
    fontSize: 9,
    letterSpacing: 1.5,
  },
  cardLabelActive: { color: c.primary },
  cardTime: { color: c.foreground, fontFamily: 'Inter_700Bold', fontSize: 18 },
  cardTimeActive: { color: c.primary },
  cardDist: { color: c.mutedForeground, fontFamily: 'Inter_400Regular', fontSize: 12 },
  cardTraffic: { color: '#ef4444', fontFamily: 'Inter_600SemiBold', fontSize: 10, marginTop: 2 },
  cardVia: { color: c.mutedForeground, fontFamily: 'Inter_400Regular', fontSize: 10, marginTop: 2 },
  cardJab: { color: c.primary, fontFamily: 'Inter_600SemiBold', fontSize: 9, marginTop: 4 },
  cardCameras: {
    color: c.mutedForeground,
    fontFamily: 'Inter_600SemiBold',
    fontSize: 10,
    marginTop: 2,
  },
  cardCamerasMin: { color: '#22c55e' },
});
