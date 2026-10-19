import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Platform, StyleSheet, Text, View } from 'react-native';
import { Redirect, type Href } from 'expo-router';
import { useRageAuth } from '@/context/AuthContext';
import { useRage } from '@/contexts/RageContext';
import { Feather } from '@expo/vector-icons';

const LINES = [
  "Loading your co-pilot...",
  "Warming up the engine...",
  "Consulting the traffic gods...",
  "Plotting the fastest escape...",
  "Checking the mirrors...",
  "Buckling up...",
];

export default function Index() {
  const { hydrated, consented } = useRage();
  const { isSignedIn, isLoaded } = useRageAuth();

  const pulse = useRef(new Animated.Value(1)).current;
  const splashOpacity = useRef(new Animated.Value(1)).current;
  const fadeStarted = useRef(false);
  const [lineIndex, setLineIndex] = useState(0);
  const [redirectHref, setRedirectHref] = useState<Href | null>(null);

  useEffect(() => {
    Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1.08, duration: 900, easing: Easing.inOut(Easing.ease), useNativeDriver: Platform.OS !== 'web' }),
        Animated.timing(pulse, { toValue: 1,    duration: 900, easing: Easing.inOut(Easing.ease), useNativeDriver: Platform.OS !== 'web' }),
      ])
    ).start();

    const timer = setInterval(() => {
      setLineIndex(i => (i + 1) % LINES.length);
    }, 1500);

    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!isLoaded || !hydrated || fadeStarted.current) return;

    fadeStarted.current = true;
    const target: Href = !isSignedIn
      ? '/(auth)/onboard'
      // No more legacy Karen gate — new users go straight into the character
      // wizard; consent is granted by completing it (step7).
      : consented ? '/map' : '/(wizard)/step1';

    const fade = Animated.timing(splashOpacity, {
      toValue: 0,
      duration: 200,
      easing: Easing.out(Easing.ease),
      useNativeDriver: Platform.OS !== 'web',
    });
    fade.start(({ finished }) => {
      if (finished) setRedirectHref(target);
    });

    return () => fade.stop();
  }, [consented, hydrated, isLoaded, isSignedIn, splashOpacity]);

  if (redirectHref) return <Redirect href={redirectHref} />;

  return (
    <View style={styles.root} testID="cold-launch-splash">
      <Animated.View style={[styles.content, { opacity: splashOpacity }]}>
        <Animated.View
          testID="cold-launch-logo"
          style={{ transform: [{ scale: pulse }] }}
        >
          <View style={styles.logo}>
            <Feather name="navigation" size={32} color="#ef4444" />
          </View>
        </Animated.View>
        <Text style={styles.title} testID="cold-launch-brand">
          SHOTGUN NAVIGATOR
        </Text>
        <Text style={styles.line}>{LINES[lineIndex]}</Text>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#0a0a0a',
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {
    alignItems: 'center',
    gap: 16,
  },
  title: {
    fontFamily: 'Inter_700Bold',
    fontSize: 13,
    color: '#ef4444',
    letterSpacing: 3,
  },
  logo: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#111',
    borderWidth: 2,
    borderColor: '#ef4444',
  },
  line: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    color: '#444',
    marginTop: 8,
  },
});
