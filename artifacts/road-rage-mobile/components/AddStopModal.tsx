/**
 * AddStopModal — search for a place to insert as an intermediate stop on the
 * current trip (Google-style "Add stops" from the route overview).
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { geocode, type GeoPlace } from '@/lib/nav';

interface Props {
  visible: boolean;
  origin: { latitude: number; longitude: number } | null;
  onPick: (place: GeoPlace) => void;
  onClose: () => void;
}

export default function AddStopModal({ visible, origin, onPick, onClose }: Props) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<GeoPlace[]>([]);
  const [searching, setSearching] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Generation token: a slow response for an earlier query (or for a
  // previously-open modal) must never populate the current list.
  const searchGenRef = useRef(0);

  // Reset state each time the modal opens or closes
  useEffect(() => {
    searchGenRef.current += 1; // invalidate any in-flight search
    if (debounceRef.current) clearTimeout(debounceRef.current);
    setQuery('');
    setResults([]);
    setSearching(false);
  }, [visible]);

  const onChange = (text: string) => {
    setQuery(text);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const gen = ++searchGenRef.current;
    if (text.trim().length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    debounceRef.current = setTimeout(async () => {
      setSearching(true);
      try {
        const places = await geocode(
          text.trim(),
          origin ? { lat: origin.latitude, lon: origin.longitude } : undefined,
          10,
        );
        if (gen !== searchGenRef.current) return; // stale query or modal closed
        setResults(places);
      } catch {
        if (gen === searchGenRef.current) setResults([]);
      } finally {
        if (gen === searchGenRef.current) setSearching(false);
      }
    }, 250);
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.title}>Add a stop</Text>
            <Pressable onPress={onClose} hitSlop={10} testID="add-stop-close">
              <Feather name="x" size={20} color="#888" />
            </Pressable>
          </View>
          <View style={styles.inputRow}>
            <Feather name="search" size={16} color="#666" />
            <TextInput
              style={styles.input}
              placeholder="Gas, food, coffee…"
              placeholderTextColor="#555"
              value={query}
              onChangeText={onChange}
              autoFocus
              testID="add-stop-input"
            />
            {searching && <ActivityIndicator size="small" color="#f97316" />}
          </View>
          <FlatList
            data={results}
            keyExtractor={(item, i) => `${item.lat},${item.lon},${i}`}
            keyboardShouldPersistTaps="handled"
            style={styles.list}
            renderItem={({ item }) => (
              <Pressable style={styles.row} onPress={() => onPick(item)}>
                <Feather name="map-pin" size={14} color="#f97316" />
                <View style={styles.rowText}>
                  <Text style={styles.rowName} numberOfLines={1}>{item.shortName}</Text>
                  {!!item.address && (
                    <Text style={styles.rowAddr} numberOfLines={1}>{item.address}</Text>
                  )}
                </View>
              </Pressable>
            )}
            ListEmptyComponent={
              query.trim().length >= 2 && !searching ? (
                <Text style={styles.empty}>Nothing found. Type something real.</Text>
              ) : null
            }
          />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#141414',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderWidth: 1,
    borderColor: '#2a2a2a',
    padding: 16,
    maxHeight: '75%',
    minHeight: 320,
    gap: 12,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  title: {
    fontFamily: 'Inter_700Bold',
    fontSize: 16,
    color: '#f5f5f5',
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#1e1e1e',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#333',
    paddingHorizontal: 12,
    paddingVertical: 2,
  },
  input: {
    flex: 1,
    color: '#f5f5f5',
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    paddingVertical: 10,
  },
  list: { flexGrow: 0 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#222',
  },
  rowText: { flex: 1 },
  rowName: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 13,
    color: '#eee',
  },
  rowAddr: {
    fontFamily: 'Inter_400Regular',
    fontSize: 11,
    color: '#777',
    marginTop: 1,
  },
  empty: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    color: '#666',
    textAlign: 'center',
    paddingVertical: 20,
  },
});
