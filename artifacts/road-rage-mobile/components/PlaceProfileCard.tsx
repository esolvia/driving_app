/**
 * PlaceProfileCard — business profile shown at the top of search results
 * when the driver taps a listing.
 *
 * Shows: name, category, address, distance, Foursquare star rating + price,
 *        open/closed status, and tap-to-call / tap-to-website action buttons.
 * "Get Directions" commits to navigation and the card disappears.
 */
import React, { useEffect, useState } from 'react';
import {
  Image,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import { ui } from '@/constants/colors';
import { streetViewUrl, type GeoPlace } from '@/lib/nav';

export type PlaceTravelMode = 'driving' | 'walking' | 'bicycling' | 'transit';

interface Props {
  place: GeoPlace;
  typeEmoji: string;
  typeName: string;
  distanceText: string | null;
  /** Quick drive-time estimate, e.g. "29 min drive"; null = still loading / unavailable */
  etaText?: string | null;
  /** Currently selected travel mode — the card's mode picker mirrors it. */
  travelMode?: PlaceTravelMode;
  /** Fired immediately when the driver taps a mode, so ETAs can refresh. */
  onTravelModeChange?: (mode: PlaceTravelMode) => void;
  /** Called with the mode selected on the card (defaults to driving). */
  onDirections: (mode: PlaceTravelMode) => void;
  /** Opens the photorealistic 3D flyover of the destination. */
  on3DPreview?: () => void;
  onDismiss: () => void;
}

const MODES: { key: PlaceTravelMode; label: string; icon: React.ComponentProps<typeof Feather>['name'] }[] = [
  { key: 'driving', label: 'Drive', icon: 'navigation' },
  { key: 'walking', label: 'Walk', icon: 'user' },
  { key: 'bicycling', label: 'Bike', icon: 'circle' },
  { key: 'transit', label: 'Transit', icon: 'map' },
];

export default function PlaceProfileCard({
  place,
  typeEmoji,
  typeName,
  distanceText,
  etaText,
  travelMode,
  onTravelModeChange,
  onDirections,
  on3DPreview,
  onDismiss,
}: Props) {
  // How are you getting there? Big, explicit choice before Start — defaults
  // to driving. Kept in local state so the card works standalone, but
  // mirrors/reports through the optional props.
  const [mode, setMode] = useState<PlaceTravelMode>(travelMode ?? 'driving');
  useEffect(() => {
    if (travelMode) setMode(travelMode);
  }, [travelMode]);
  // Photo strip: Google place photo + Street View of the block. Either can be
  // missing (404) — onError hides just that image.
  const [photoFailed, setPhotoFailed] = useState(false);
  const [streetFailed, setStreetFailed] = useState(false);
  const showPhoto  = !!place.photoUrl && !photoFailed;
  const showStreet = !streetFailed;
  const hasHours  = place.openNow !== undefined && place.openNow !== null;
  const isOpen    = place.openNow === true;
  const hasTel    = !!place.tel;
  const hasWeb    = !!place.website;
  const hasActions = hasTel || hasWeb;

  const handleCall = () => {
    if (!place.tel) return;
    const digits = place.tel.replace(/[^\d+]/g, '');
    Linking.openURL(`tel:${digits}`).catch(() => {});
  };

  const handleWeb = () => {
    if (!place.website) return;
    Linking.openURL(place.website).catch(() => {});
  };

  return (
    <View style={styles.card}>
      {/* Dismiss */}
      <Pressable onPress={onDismiss} style={styles.dismissBtn} hitSlop={10}>
        <Feather name="x" size={16} color="#555" />
      </Pressable>

      {/* Header row */}
      <View style={styles.header}>
        <Text style={styles.emoji}>{typeEmoji}</Text>
        <View style={styles.headerText}>
          <Text style={styles.name} numberOfLines={2}>{place.shortName}</Text>
          <View style={styles.metaRow}>
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{typeName}</Text>
            </View>
            {distanceText && (
              <Text style={styles.dist}>{distanceText}</Text>
            )}
            {etaText != null && (
              <View style={styles.etaBadge} testID="profile-eta">
                <Feather name="clock" size={10} color="#60a5fa" />
                <Text style={styles.etaBadgeText}>{etaText}</Text>
              </View>
            )}
            {hasHours && (
              <View style={[styles.hoursBadge, isOpen ? styles.openBadge : styles.closedBadge]}>
                <Text style={[styles.hoursBadgeText, isOpen ? styles.openText : styles.closedText]}>
                  {isOpen ? 'Open' : 'Closed'}
                </Text>
              </View>
            )}
          </View>
          {(place.rating != null || place.priceLevel != null) && (
            <View style={styles.venueMetaRow}>
              {place.rating != null && (
                <Text style={styles.venueRating}>★ {(place.rating / 2).toFixed(1)}</Text>
              )}
              {place.priceLevel != null && (
                <Text style={styles.venuePrice}>{'$'.repeat(place.priceLevel)}</Text>
              )}
            </View>
          )}
        </View>
      </View>

      {/* Photos: what it looks like inside + from the street */}
      {(showPhoto || showStreet) && (
        <View style={styles.photoRow}>
          {showPhoto && (
            <Image
              source={{ uri: place.photoUrl! }}
              style={styles.photo}
              resizeMode="cover"
              onError={() => setPhotoFailed(true)}
            />
          )}
          {showStreet && (
            <View style={styles.streetWrap}>
              <Image
                source={{ uri: streetViewUrl(place.lat, place.lon) }}
                style={styles.photo}
                resizeMode="cover"
                onError={() => setStreetFailed(true)}
              />
              <View style={styles.streetTag}>
                <Text style={styles.streetTagText}>STREET VIEW</Text>
              </View>
            </View>
          )}
        </View>
      )}

      {/* Address */}
      {!!place.address && (
        <Text style={styles.address} numberOfLines={2}>{place.address}</Text>
      )}

      {/* Call / Website row */}
      {hasActions && (
        <View style={styles.contactRow}>
          {hasTel && (
            <Pressable style={styles.contactBtn} onPress={handleCall}>
              <Feather name="phone" size={13} color="#34d399" />
              <Text style={styles.contactBtnText}>Call</Text>
            </Pressable>
          )}
          {hasWeb && (
            <Pressable style={styles.contactBtn} onPress={handleWeb}>
              <Feather name="globe" size={13} color="#60a5fa" />
              <Text style={[styles.contactBtnText, styles.webBtnText]}>Website</Text>
            </Pressable>
          )}
        </View>
      )}

      {/* How are you getting there? Explicit drive/walk/transit choice (#voice-nav-3) */}
      <View style={styles.modeRow} testID="profile-mode-row">
        {MODES.map((m) => {
          const active = mode === m.key;
          return (
            <Pressable
              key={m.key}
              testID={`profile-mode-${m.key}`}
              onPress={() => {
                setMode(m.key);
                onTravelModeChange?.(m.key);
              }}
              style={[styles.modeBtn, active && styles.modeBtnActive]}
            >
              {m.key === 'bicycling' ? (
                <MaterialCommunityIcons name="bike" size={15} color={active ? '#fff' : '#999'} />
              ) : (
                <Feather name={m.icon} size={14} color={active ? '#fff' : '#999'} />
              )}
              <Text style={[styles.modeBtnText, active && styles.modeBtnTextActive]}>{m.label}</Text>
            </Pressable>
          );
        })}
      </View>

      {/* Actions */}
      <View style={styles.actions}>
        {on3DPreview && (
          <Pressable
            style={({ pressed }) => [styles.preview3dBtn, pressed && styles.directionsBtnPressed]}
            onPress={on3DPreview}
            testID="profile-3d-btn"
          >
            <Feather name="box" size={14} color="#60a5fa" />
            <Text style={styles.preview3dBtnText}>3D</Text>
          </Pressable>
        )}
        <Pressable
          style={({ pressed }) => [styles.directionsBtn, pressed && styles.directionsBtnPressed]}
          onPress={() => onDirections(mode)}
        >
          <Feather name="navigation" size={14} color="#fff" />
          <Text style={styles.directionsBtnText}>
            {mode === 'walking' ? 'Walk There' : mode === 'transit' ? 'Take Transit' : 'Drive There'}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#161618',
    borderRadius: ui.radiusCard,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.10)',
    padding: 14,
    ...ui.shadowStrong,
    marginHorizontal: 4,
    marginBottom: 8,
    gap: 10,
  },
  dismissBtn: {
    position: 'absolute',
    top: 10,
    right: 10,
    zIndex: 1,
  },
  header: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'flex-start',
    paddingRight: 20,
  },
  emoji: {
    fontSize: 28,
    marginTop: 2,
  },
  headerText: {
    flex: 1,
    gap: 5,
  },
  name: {
    fontFamily: 'Inter_700Bold',
    fontSize: 16,
    color: '#f5f5f5',
    lineHeight: 20,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  badge: {
    backgroundColor: '#252525',
    borderRadius: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  badgeText: {
    fontFamily: 'Inter_400Regular',
    fontSize: 11,
    color: '#888',
  },
  dist: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 12,
    color: '#f97316',
  },
  etaBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(96,165,250,0.1)',
    borderRadius: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderWidth: 1,
    borderColor: 'rgba(96,165,250,0.35)',
  },
  etaBadgeText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 11,
    color: '#60a5fa',
  },
  hoursBadge: {
    borderRadius: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderWidth: 1,
  },
  openBadge: {
    backgroundColor: 'rgba(52, 211, 153, 0.1)',
    borderColor: '#34d399',
  },
  closedBadge: {
    backgroundColor: 'rgba(239, 68, 68, 0.1)',
    borderColor: '#ef4444',
  },
  hoursBadgeText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 11,
  },
  openText: {
    color: '#34d399',
  },
  closedText: {
    color: '#ef4444',
  },
  venueMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 2,
  },
  venueRating: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 13,
    color: '#f59e0b',
  },
  venuePrice: {
    fontFamily: 'Inter_500Medium',
    fontSize: 13,
    color: '#6ee7b7',
  },
  photoRow: {
    flexDirection: 'row',
    gap: 8,
  },
  photo: {
    flex: 1,
    height: 92,
    borderRadius: ui.radiusChip,
    backgroundColor: '#252525',
  },
  streetWrap: {
    flex: 1,
  },
  streetTag: {
    position: 'absolute',
    bottom: 5,
    left: 5,
    backgroundColor: 'rgba(0,0,0,0.65)',
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 2,
  },
  streetTagText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 8,
    color: '#ddd',
    letterSpacing: 0.5,
  },
  address: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    color: '#666',
    lineHeight: 17,
  },
  contactRow: {
    flexDirection: 'row',
    gap: 8,
  },
  contactBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#252525',
    borderRadius: ui.radiusPill,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderWidth: 1,
    borderColor: '#333',
  },
  contactBtnText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 12,
    color: '#34d399',
  },
  webBtnText: {
    color: '#60a5fa',
  },
  modeRow: {
    flexDirection: 'row',
    gap: 8,
  },
  modeBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#252525',
    borderRadius: ui.radiusCtl,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: '#333',
  },
  modeBtnActive: {
    backgroundColor: 'rgba(249,115,22,0.22)',
    borderColor: '#f97316',
  },
  modeBtnText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 12,
    color: '#999',
  },
  modeBtnTextActive: {
    color: '#fff',
  },
  actions: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 2,
  },
  directionsBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#f97316',
    borderRadius: ui.radiusCtl,
    paddingVertical: 11,
    ...ui.shadowSoft,
  },
  preview3dBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: '#252525',
    borderRadius: ui.radiusCtl,
    paddingHorizontal: 16,
    borderWidth: 1,
    borderColor: 'rgba(96,165,250,0.45)',
  },
  preview3dBtnText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 12,
    color: '#60a5fa',
    letterSpacing: 0.3,
  },
  directionsBtnPressed: {
    opacity: 0.85,
    transform: [{ scale: 0.97 }],
  },
  directionsBtnText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 12,
    color: '#fff',
    letterSpacing: 0.3,
  },
});
