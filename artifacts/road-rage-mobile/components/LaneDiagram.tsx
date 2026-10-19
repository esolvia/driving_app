/**
 * LaneDiagram — horizontal lane strip shown at the bottom of the NavigationHUD
 * when Google Directions returns lane data for the upcoming step.
 *
 * Recommended lanes are highlighted in rage-orange; wrong lanes are dimmed.
 * Fades in/out via react-native-reanimated FadeIn/FadeOut.
 */
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import Svg, { Path, G } from 'react-native-svg';
import type { LaneInfo } from '@/lib/nav';
import { RAGE_ORANGE, DIMMED, laneColor, laneCountLabel, recommendedDirection } from '@/lib/laneGuidance';
const LANE_W = 44;
const LANE_H = 48;

// Maps an indication string to a compact SVG arrow path (28×28 viewBox).
// Pointing up = straight ahead.
const INDICATION_PATHS: Record<string, string> = {
  straight:       'M14 2 L19 10 H16 V26 H12 V10 H9 Z',
  left:           'M14 2 V10 Q14 14 8 14 H11 L7 19 L3 14 H6 Q6 6 14 6 V2 Z',
  right:          'M14 2 V10 Q14 14 20 14 H17 L21 19 L25 14 H22 Q22 6 14 6 V2 Z',
  'slight left':  'M14 2 L19 10 H16 Q16 18 8 20 L8 23 Q3 18 8 13 Q12 9 14 9 V2 Z',
  'slight right': 'M14 2 L9 10 H12 Q12 18 20 20 L20 23 Q25 18 20 13 Q16 9 14 9 V2 Z',
  'sharp left':   'M14 2 V12 H9 V7 L2 14 L9 21 V16 H16 V2 Z',
  'sharp right':  'M14 2 V12 H19 V7 L26 14 L19 21 V16 H12 V2 Z',
  uturn:          'M14 2 L19 7 L14 12 V8 Q10 8 10 14 V26 H7 V14 Q7 4 14 4 V2 Z',
};

function indicationPath(indication: string): string {
  return INDICATION_PATHS[indication.toLowerCase()] ?? INDICATION_PATHS['straight']!;
}

/**
 * Render ALL of a lane's indications side by side (#google-parity): a
 * straight-or-right lane shows both arrows, like Google Maps. In a
 * recommended lane, only the indication matching the maneuver direction is
 * lit; the lane's other arrows render dimmed so the driver sees which
 * movement out of that lane is the right one.
 */
function LaneArrows({
  indications,
  recommended,
  activeDirection,
}: {
  indications: string[];
  recommended: boolean;
  activeDirection: string | null;
}) {
  const shown = indications.length ? indications.slice(0, 3) : ['straight'];
  // Compact multi-arrow rendering: shrink when a lane holds several arrows.
  const size = shown.length > 1 ? 20 : 28;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      {shown.map((ind, i) => {
        // Which arrow is "the one"? In a recommended lane, the indication
        // matching the recommended direction; single-arrow lanes just follow
        // the lane's recommended flag.
        const active =
          recommended &&
          (shown.length === 1 ||
            activeDirection === null ||
            ind.toLowerCase().includes(activeDirection));
        const fill = laneColor(active);
        return (
          <Svg key={i} width={size} height={size} viewBox="0 0 28 28">
            <G>
              <Path d={indicationPath(ind)} fill={fill} />
            </G>
          </Svg>
        );
      })}
    </View>
  );
}


interface Props {
  lanes: LaneInfo[];
}

export default function LaneDiagram({ lanes }: Props) {
  if (!lanes.length) return null;
  const countLabel = laneCountLabel(lanes);
  const direction = recommendedDirection(lanes);
  return (
    <Animated.View
      entering={FadeIn.duration(280)}
      exiting={FadeOut.duration(200)}
      style={styles.container}
    >
      <Text style={styles.laneCountLabel}>
        {countLabel} — {direction}
      </Text>
      <View style={styles.laneRow}>
        {lanes.map((lane, i) => (
          <View
            key={i}
            style={[
              styles.lane,
              lane.isRecommended ? styles.laneRecommended : styles.laneDimmed,
            ]}
          >
            <LaneArrows
              indications={lane.indications}
              recommended={lane.isRecommended}
              activeDirection={direction === 'straight' || direction === 'left' || direction === 'right' ? direction : null}
            />
          </View>
        ))}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'column',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#130f00',
    borderTopWidth: 1,
    borderTopColor: '#f59e0b33',
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  laneCountLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.2,
    color: '#f59e0b',
    textTransform: 'uppercase',
  },
  laneRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
  },
  lane: {
    width: LANE_W,
    height: LANE_H,
    borderRadius: 4,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  laneRecommended: {
    backgroundColor: 'rgba(245,158,11,0.18)',
    borderColor: RAGE_ORANGE,
  },
  laneDimmed: {
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderColor: '#333',
  },
});
