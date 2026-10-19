/**
 * Operating instructions (#instructions): shown once on first map open
 * (firstRun mode — the "Continue" button then walks straight into the mic
 * and GPS permission dialogs so all permissions are handled upfront), and
 * reachable anytime from Settings → Instructions.
 *
 * Content is personalized with the companion's actual name so the driver
 * learns the exact wake phrase ("Hey Zoe", not "hey buddy" generically).
 */
import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';

interface Props {
  visible: boolean;
  /** The companion's display name, e.g. "Karen" / "Buddy". */
  companionName: string;
  /** First-run mode: button reads "Continue" and triggers permission setup. */
  firstRun: boolean;
  onClose: () => void;
  /** Called instead of onClose when firstRun — parent runs mic+GPS requests. */
  onProceed: () => void;
}

function Row({ icon, title, body }: { icon: React.ComponentProps<typeof Feather>['name']; title: string; body: string }) {
  return (
    <View style={styles.row}>
      <View style={styles.rowIcon}>
        <Feather name={icon} size={18} color="#1a73e8" />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.rowTitle}>{title}</Text>
        <Text style={styles.rowBody}>{body}</Text>
      </View>
    </View>
  );
}

export default function InstructionsModal({ visible, companionName, firstRun, onClose, onProceed }: Props) {
  const name = companionName || 'Buddy';
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.header}>How to talk to {name}</Text>
          <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingBottom: 8 }}>
            <Row
              icon="mic"
              title={`Say "Hey ${name}"`}
              body={`Just say "Hey ${name}" out loud anytime — no buttons. Say what you want in the same breath ("Hey ${name}, find me coffee") or wait for the green light and talk.`}
            />
            <Row
              icon="map"
              title="Tap the map once — you talk"
              body={`A single tap on any open spot of the map opens the mic (the indicator turns green). If ${name} is mid-sentence, one tap politely cuts ${name} off and gives you the turn.`}
            />
            <Row
              icon="map-pin"
              title={`Tap the map twice — ${name} talks (or stops)`}
              body={`When it's quiet, a quick double tap invites ${name} to start the conversation. If a conversation is going, a double tap ends it completely.`}
            />
            <Row
              icon="volume-x"
              title={`"Stop" or "shut up" silences ${name}`}
              body={`While ${name} is talking, saying "stop", "quiet", or "shut up" cuts the speech off instantly. Tapping ${name}'s picture does the same.`}
            />
            <Row
              icon="clock"
              title="The mic closes itself"
              body={`In a conversation, if nobody says anything for about 5 seconds, the mic closes on its own. Say "Hey ${name}" or tap the map to start again.`}
            />
            <Row
              icon="navigation"
              title="Navigate by voice"
              body={`Ask for directions naturally — "take me home", "find a gas station" — and ${name} sets the route for you.`}
            />
          </ScrollView>
          {firstRun ? (
            <>
              <Text style={styles.permNote}>
                Next, your phone will ask for microphone access (so {name} can hear you) and location access (so navigation knows where you are).
              </Text>
              <Pressable testID="instructions-proceed-btn" style={styles.cta} onPress={onProceed}>
                <Text style={styles.ctaText}>Continue</Text>
              </Pressable>
            </>
          ) : (
            <Pressable testID="instructions-close-btn" style={styles.cta} onPress={onClose}>
              <Text style={styles.ctaText}>Close</Text>
            </Pressable>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    backgroundColor: '#fff',
    borderRadius: 18,
    padding: 20,
    maxHeight: '88%',
  },
  header: {
    fontSize: 21,
    fontWeight: '800',
    color: '#202124',
    marginBottom: 14,
  },
  row: { flexDirection: 'row', marginBottom: 14, gap: 12 },
  rowIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#e8f0fe',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  rowTitle: { fontSize: 15, fontWeight: '700', color: '#202124', marginBottom: 2 },
  rowBody: { fontSize: 13.5, lineHeight: 19, color: '#5f6368' },
  permNote: {
    fontSize: 12.5,
    lineHeight: 17,
    color: '#5f6368',
    marginTop: 6,
    marginBottom: 10,
  },
  cta: {
    backgroundColor: '#1a73e8',
    borderRadius: 24,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 4,
  },
  ctaText: { color: '#fff', fontSize: 16, fontWeight: '700' },
});
