import React, { useEffect, useRef, useState } from 'react';
import {
  Dimensions,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
  ViewToken,
} from 'react-native';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import KarenLogo from '@/components/KarenLogo';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

const COMPANIONS = [
  {
    key: 'karen',
    name: 'Karen',
    tagline: 'The Original Road Rager',
    image: require('@/assets/images/karen_nobg.png'),
    contentPosition: 'top' as const,
  },
  {
    key: 'marcus',
    name: 'Marcus',
    tagline: 'The Comedian',
    image: require('@/assets/images/companion_marcus.png'),
    contentPosition: 'top' as const,
  },
  {
    key: 'maria',
    name: 'Maria',
    tagline: 'Your Best Friend',
    image: require('@/assets/images/companion_maria.png'),
    contentPosition: 'top' as const,
  },
  {
    key: 'reverend',
    name: 'The Reverend',
    tagline: 'Spiritual Guidance for Sinners',
    image: require('@/assets/images/companion_reverend.png'),
    contentPosition: 'top' as const,
  },
  {
    key: 'coach',
    name: 'Coach',
    tagline: 'Every Red Light is a Lesson',
    image: require('@/assets/images/companion_coach.png'),
    contentPosition: 'top' as const,
  },
  {
    key: 'dave',
    name: 'Dave',
    tagline: 'He Knows Better Than You',
    image: require('@/assets/images/companion_dave.png'),
    contentPosition: 'top' as const,
  },
  {
    key: 'zen',
    name: 'Willow',
    tagline: 'The Traffic Is Not In Your Way. It Is The Way.',
    image: require('@/assets/images/companion_zen.png'),
    contentPosition: 'top' as const,
  },
  {
    key: 'motivator',
    name: 'Tony',
    tagline: 'You Were BORN For This Drive',
    image: require('@/assets/images/companion_motivator.png'),
    contentPosition: 'top' as const,
  },
  {
    key: 'tour_guide',
    name: 'Gus',
    tagline: 'Every Mile Has A Story',
    image: require('@/assets/images/companion_tour_guide.png'),
    contentPosition: 'top' as const,
  },
];

interface Props {
  height: number;
}

export default function CompanionSlider({ height }: Props) {
  const [activeIndex, setActiveIndex] = useState(0);
  const listRef = useRef<FlatList>(null);
  const autoRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const scrollTo = (index: number) => {
    const clamped = Math.max(0, Math.min(COMPANIONS.length - 1, index));
    listRef.current?.scrollToIndex({ index: clamped, animated: true });
    setActiveIndex(clamped);
  };

  const startAuto = () => {
    if (autoRef.current) clearInterval(autoRef.current);
    autoRef.current = setInterval(() => {
      setActiveIndex((prev) => {
        const next = (prev + 1) % COMPANIONS.length;
        listRef.current?.scrollToIndex({ index: next, animated: true });
        return next;
      });
    }, 3200);
  };

  useEffect(() => {
    startAuto();
    return () => { if (autoRef.current) clearInterval(autoRef.current); };
  }, []);

  const onViewableItemsChanged = useRef(
    ({ viewableItems }: { viewableItems: ViewToken[] }) => {
      if (viewableItems.length > 0 && viewableItems[0].index !== null) {
        setActiveIndex(viewableItems[0].index);
      }
    }
  ).current;

  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 50 }).current;

  return (
    <View style={[styles.root, { height }]}>
      {/* Slide strip */}
      <FlatList
        ref={listRef}
        data={COMPANIONS}
        keyExtractor={(c) => c.key}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={16}
        onViewableItemsChanged={onViewableItemsChanged}
        viewabilityConfig={viewabilityConfig}
        onScrollBeginDrag={() => {
          if (autoRef.current) clearInterval(autoRef.current);
        }}
        onMomentumScrollEnd={() => startAuto()}
        getItemLayout={(_, index) => ({
          length: SCREEN_WIDTH,
          offset: SCREEN_WIDTH * index,
          index,
        })}
        renderItem={({ item }) => (
          <View style={[styles.slide, { width: SCREEN_WIDTH, height }]}>
            <Image
              source={item.image}
              style={StyleSheet.absoluteFillObject}
              contentFit="cover"
              contentPosition={item.contentPosition}
            />
            {/* Side vignettes */}
            <LinearGradient
              colors={['#0a0a0a', 'transparent', '#0a0a0a']}
              start={{ x: 0, y: 0.5 }}
              end={{ x: 1, y: 0.5 }}
              locations={[0, 0.12, 1]}
              style={[StyleSheet.absoluteFillObject, { pointerEvents: 'none' }]}
            />
            {/* Bottom gradient */}
            <LinearGradient
              colors={['transparent', 'rgba(10,10,10,0.6)', '#0a0a0a']}
              locations={[0.3, 0.72, 1]}
              style={[StyleSheet.absoluteFillObject, { pointerEvents: 'none' }]}
            />
            {/* Character name + tagline */}
            <View style={[styles.charInfo, { pointerEvents: 'none' }]}>
              <Text style={styles.charName}>{item.name}</Text>
              <Text style={styles.charTagline}>{item.tagline}</Text>
            </View>
          </View>
        )}
      />

      {/* Brand overlay (always on top) */}
      <View style={styles.brandOverlay} pointerEvents="none">
        <KarenLogo size={52} />
        <Text style={styles.appName}>NAVIGATOR FROM HELL</Text>
      </View>

      {/* Left / Right arrows */}
      <Pressable
        style={[styles.arrow, styles.arrowLeft]}
        onPress={() => { scrollTo(activeIndex - 1); startAuto(); }}
        hitSlop={12}
      >
        <Text style={styles.arrowText}>‹</Text>
      </Pressable>
      <Pressable
        style={[styles.arrow, styles.arrowRight]}
        onPress={() => { scrollTo(activeIndex + 1); startAuto(); }}
        hitSlop={12}
      >
        <Text style={styles.arrowText}>›</Text>
      </Pressable>

      {/* Dot indicators */}
      <View style={styles.dots} pointerEvents="none">
        {COMPANIONS.map((_, i) => (
          <View
            key={i}
            style={[styles.dot, i === activeIndex && styles.dotActive]}
          />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    width: '100%',
    overflow: 'hidden',
    backgroundColor: '#0a0a0a',
  },
  slide: {
    overflow: 'hidden',
  },
  brandOverlay: {
    position: 'absolute',
    top: 18,
    left: 0,
    right: 0,
    alignItems: 'center',
    gap: 6,
  },
  appName: {
    fontFamily: 'Inter_700Bold',
    fontSize: 13,
    color: '#ef4444',
    letterSpacing: 2.5,
  },
  charInfo: {
    position: 'absolute',
    bottom: 36,
    left: 0,
    right: 0,
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  charName: {
    fontFamily: 'Inter_700Bold',
    fontSize: 20,
    color: '#fff',
    letterSpacing: 1,
    textShadowColor: 'rgba(0,0,0,0.8)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  charTagline: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    color: '#aaa',
    marginTop: 3,
    textShadowColor: 'rgba(0,0,0,0.8)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  arrow: {
    position: 'absolute',
    top: '50%',
    marginTop: -22,
    width: 36,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  arrowLeft: { left: 8 },
  arrowRight: { right: 8 },
  arrowText: {
    fontSize: 38,
    color: 'rgba(255,255,255,0.55)',
    lineHeight: 44,
    fontFamily: 'Inter_400Regular',
  },
  dots: {
    position: 'absolute',
    bottom: 12,
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 6,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.25)',
  },
  dotActive: {
    backgroundColor: '#ef4444',
    width: 18,
    borderRadius: 3,
  },
});
