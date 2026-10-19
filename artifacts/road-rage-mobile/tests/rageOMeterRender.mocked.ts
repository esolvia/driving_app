/**
 * Component-level Rage-O-Meter colour test.
 *
 * Runs the real RageOMeter component with minimal React Native/Reanimated
 * module mocks. The mock animated style remains live after mount effects, just
 * like a Reanimated style reading a shared value on the UI thread.
 *
 * Requires node's module mocking, so rageOMeterRender.test.ts launches this
 * file in a child process with --experimental-test-module-mocks.
 */
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import type { ReactElement, ReactNode } from 'react';
import {
  TIER_AMBER,
  TIER_GREEN,
  TIER_ORANGE,
  TIER_RED,
} from '../lib/rageOMeterColor';

type Effect = () => void | (() => void);
const pendingEffects: Effect[] = [];
let expandedStateOverride: boolean | undefined;
let windowHeight = 844;

function useState<T>(initial: T | (() => T)): [T, (next: T) => void] {
  const value = typeof initial === 'function' ? (initial as () => T)() : initial;
  if (typeof value === 'boolean' && expandedStateOverride !== undefined) {
    return [expandedStateOverride as T, () => {}];
  }
  return [value, () => {}];
}

function useEffect(effect: Effect): void {
  pendingEffects.push(effect);
}

const Fragment = Symbol.for('react.fragment');

function createElement(
  type: unknown,
  props: Record<string, unknown> | null,
  ...children: ReactNode[]
): ReactElement {
  const childProps =
    children.length === 0
      ? {}
      : { children: children.length === 1 ? children[0] : children };

  return {
    $$typeof: Symbol.for('react.transitional.element'),
    type,
    key: null,
    props: { ...props, ...childProps },
    _owner: null,
  } as ReactElement;
}

mock.module('react', {
  namedExports: { createElement, Fragment, useEffect, useState },
  defaultExport: { createElement, Fragment, useEffect, useState },
});

const host = (name: string) => name;

mock.module('react-native', {
  namedExports: {
    AppState: {
      currentState: 'active',
      addEventListener: () => ({ remove: () => {} }),
    },
    Keyboard: {
      addListener: () => ({ remove: () => {} }),
    },
    Modal: host('Modal'),
    Pressable: host('Pressable'),
    ScrollView: host('ScrollView'),
    StyleSheet: { create: <T>(styles: T): T => styles },
    Text: host('Text'),
    TouchableWithoutFeedback: host('TouchableWithoutFeedback'),
    useWindowDimensions: () => ({ width: 390, height: windowHeight, fontScale: 1 }),
    View: host('View'),
  },
});

mock.module('react-native-safe-area-context', {
  namedExports: {
    useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
  },
});

type SharedValue<T> = { value: T };
type AnimatedUpdater = () => Record<string, unknown>;

function useSharedValue<T>(initial: T): SharedValue<T> {
  return { value: initial };
}

function useAnimatedStyle(updater: AnimatedUpdater): Record<string, unknown> {
  return new Proxy(
    {},
    {
      get: (_target, property) => updater()[property as string],
      ownKeys: () => Reflect.ownKeys(updater()),
      getOwnPropertyDescriptor: (_target, property) => ({
        configurable: true,
        enumerable: true,
        value: updater()[property as string],
      }),
    },
  );
}

mock.module('react-native-reanimated', {
  namedExports: {
    useSharedValue,
    useAnimatedStyle,
    withSequence: (...values: unknown[]) => values.at(-1),
    withSpring: (value: unknown) => value,
    withTiming: (value: unknown) => value,
  },
  defaultExport: { View: host('Animated.View') },
});

const componentPromise = import('../components/RageOMeter');

function findByTestId(node: ReactNode, testID: string): ReactElement<any> {
  if (!node || typeof node !== 'object') {
    throw new Error(`Could not find node with testID "${testID}"`);
  }

  if (Array.isArray(node)) {
    for (const child of node) {
      try {
        return findByTestId(child, testID);
      } catch {}
    }
    throw new Error(`Could not find node with testID "${testID}"`);
  }

  const element = node as ReactElement<{ testID?: string; children?: ReactNode }>;
  if (element.props?.testID === testID) return element;
  return findByTestId(element.props?.children, testID);
}

function findByType(node: ReactNode, type: unknown): ReactElement<any> {
  if (!node || typeof node !== 'object') {
    throw new Error(`Could not find node with type "${String(type)}"`);
  }

  if (Array.isArray(node)) {
    for (const child of node) {
      try {
        return findByType(child, type);
      } catch {}
    }
    throw new Error(`Could not find node with type "${String(type)}"`);
  }

  const element = node as ReactElement<{ children?: ReactNode }>;
  if (element.type === type) return element;
  return findByType(element.props?.children, type);
}

function findByStyleValue(node: ReactNode, key: string, value: unknown): ReactElement<any> {
  if (!node || typeof node !== 'object') {
    throw new Error(`Could not find node with style ${key}=${String(value)}`);
  }
  if (Array.isArray(node)) {
    for (const child of node) {
      try {
        return findByStyleValue(child, key, value);
      } catch {}
    }
    throw new Error(`Could not find node with style ${key}=${String(value)}`);
  }

  const element = node as ReactElement<{ style?: unknown; children?: ReactNode }>;
  if (styleValue(element, key) === value) return element;
  return findByStyleValue(element.props?.children, key, value);
}

function textContent(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (!node || typeof node !== 'object') return '';
  if (Array.isArray(node)) return node.map(textContent).join('');
  return textContent((node as ReactElement<{ children?: ReactNode }>).props?.children);
}

function hasText(node: ReactNode, expected: string): boolean {
  return textContent(node).includes(expected);
}

function styleValue(element: ReactElement<{ style?: unknown }>, key: string): unknown {
  const styles = Array.isArray(element.props.style)
    ? element.props.style
    : [element.props.style];
  for (let index = styles.length - 1; index >= 0; index--) {
    const style = styles[index];
    if (style && typeof style === 'object' && key in style) {
      return (style as Record<string, unknown>)[key];
    }
  }
  return undefined;
}

function animatedBackgroundColor(element: ReactElement<{ style?: unknown }>): unknown {
  const styles = Array.isArray(element.props.style)
    ? element.props.style
    : [element.props.style];

  for (let index = styles.length - 1; index >= 0; index--) {
    const style = styles[index];
    if (style && typeof style === 'object') {
      const backgroundColor = (style as { backgroundColor?: unknown }).backgroundColor;
      if (backgroundColor !== undefined) return backgroundColor;
    }
  }
  return undefined;
}

test('RageOMeter renders the expected fill colour at every tier boundary', async () => {
  const { default: RageOMeter } = await componentPromise;
  const boundaries = [
    { score: 0, expected: TIER_GREEN },
    { score: 24, expected: TIER_GREEN },
    { score: 25, expected: TIER_AMBER },
    { score: 49, expected: TIER_AMBER },
    { score: 50, expected: TIER_ORANGE },
    { score: 74, expected: TIER_ORANGE },
    { score: 75, expected: TIER_RED },
    { score: 100, expected: TIER_RED },
  ];

  for (const { score, expected } of boundaries) {
    pendingEffects.length = 0;
    const mounted = RageOMeter({ score });
    for (const effect of pendingEffects.splice(0)) effect();

    const fill = findByTestId(mounted, 'rage-o-meter-fill');
    assert.strictEqual(
      animatedBackgroundColor(fill),
      expected,
      `score ${score}: rendered fill should be ${expected}`,
    );
  }
});

test('short anchored panel constrains a long event list without hiding its header or footer', async () => {
  const { default: RageOMeter } = await componentPromise;
  expandedStateOverride = true;
  windowHeight = 320;
  pendingEffects.length = 0;

  try {
    const events = Array.from({ length: 12 }, (_, index) => ({
      id: `event-${index}`,
      icon: '⚠️',
      label: `Long event ${index}`,
      pts: 10,
      timestamp: Date.now() - index * 1_000,
    }));
    const mounted = RageOMeter({ score: 80, events, topInset: 100 });
    const panel = findByStyleValue(mounted, 'maxHeight', 200);
    const eventList = findByType(mounted, 'ScrollView');

    assert.strictEqual(styleValue(panel, 'maxHeight'), 200);
    assert.strictEqual(styleValue(eventList, 'flex'), 1);
    assert.strictEqual(styleValue(eventList, 'maxHeight'), 80);
    assert.ok(hasText(mounted, '🔥 Why Your Score Is 80'), 'header should remain rendered');
    assert.ok(hasText(mounted, 'Tap outside to dismiss'), 'footer should remain rendered');

    const emptyMounted = RageOMeter({ score: 80, events: [], topInset: 100 });
    assert.ok(hasText(emptyMounted, '🔥 Why Your Score Is 80'), 'empty panel header should remain rendered');
    assert.ok(hasText(emptyMounted, 'Tap outside to dismiss'), 'empty panel footer should remain rendered');
  } finally {
    expandedStateOverride = undefined;
    windowHeight = 844;
    pendingEffects.length = 0;
  }
});
