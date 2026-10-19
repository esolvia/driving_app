/**
 * SavedPlacesBar — horizontal chip row shown in the search area when
 * the query is empty.  Renders Home, Work, and recent destinations as
 * quick-tap chips.
 */
import React from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import colors from '@/constants/colors';
import type { SavedPlaces } from '@/lib/savedPlaces';
import type { GeoPlace } from '@/lib/nav';

const c = colors.light;

interface Props {
  saved: SavedPlaces;
  onPick: (place: GeoPlace) => void;
  onSetHome: () => void;
  onSetWork: () => void;
  onLongPressRemembered?: (place: GeoPlace) => void;
}

export default function SavedPlacesBar({ saved, onPick, onSetHome, onSetWork, onLongPressRemembered }: Props) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}
      style={styles.container}
    >
      {/* Home chip */}
      <Pressable
        testID="saved-home"
        style={styles.chip}
        onPress={() => (saved.home ? onPick(saved.home) : onSetHome())}
      >
        <Feather name="home" size={13} color={saved.home ? c.primary : c.mutedForeground} />
        <Text style={[styles.chipText, saved.home && styles.chipTextActive]}>
          {saved.home ? saved.home.shortName : 'Set Home'}
        </Text>
      </Pressable>

      {/* Work chip */}
      <Pressable
        testID="saved-work"
        style={styles.chip}
        onPress={() => (saved.work ? onPick(saved.work) : onSetWork())}
      >
        <Feather name="briefcase" size={13} color={saved.work ? c.primary : c.mutedForeground} />
        <Text style={[styles.chipText, saved.work && styles.chipTextActive]}>
          {saved.work ? saved.work.shortName : 'Set Work'}
        </Text>
      </Pressable>

      {/* Favorites */}
      {saved.favorites.map((fav) => (
        <Pressable
          key={fav.shortName}
          testID={`saved-fav-${fav.savedName}`}
          style={styles.chip}
          onPress={() => onPick(fav)}
        >
          <Feather name="star" size={13} color={c.primary} />
          <Text style={[styles.chipText, styles.chipTextActive]}>{fav.savedName}</Text>
        </Pressable>
      ))}

      {/* Places to Remember — saved by voice ("memorize this place") */}
      {(saved.remembered ?? []).map((r) => (
        <Pressable
          key={`rem-${r.savedAt}`}
          testID={`saved-remembered-${r.shortName}`}
          style={styles.chip}
          onPress={() => onPick(r)}
          onLongPress={() => onLongPressRemembered?.(r)}
        >
          <Feather name="map-pin" size={13} color={c.primary} />
          <Text
            style={[styles.chipText, styles.chipTextActive]}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {r.displayName}
          </Text>
        </Pressable>
      ))}

      {/* Recents */}
      {saved.recents.map((r) => (
        <Pressable
          key={r.shortName}
          testID={`saved-recent-${r.shortName}`}
          style={styles.chip}
          onPress={() => onPick(r)}
        >
          <Feather name="clock" size={12} color={c.mutedForeground} />
          <Text style={styles.chipText} numberOfLines={1}>{r.shortName}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: c.card,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  row: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    alignItems: 'center',
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: c.background,
    borderWidth: 1,
    borderColor: c.border,
    paddingHorizontal: 10,
    paddingVertical: 7,
    maxWidth: 130,
  },
  chipText: {
    color: c.mutedForeground,
    fontFamily: 'Inter_500Medium',
    fontSize: 12,
    flexShrink: 1,
  },
  chipTextActive: { color: c.foreground },
});
