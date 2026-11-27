import React, { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { colors, fonts, magicStops } from '../theme';

/**
 * Lenguaje visual "mágico" (estilo Gemini) para todo lo que crea o envía:
 * un gradiente fucsia → violeta que fluye, un brillo que cruza y destellos que titilan.
 */

const STAR = 'M12 0 L14.6 9.4 L24 12 L14.6 14.6 L12 24 L9.4 14.6 L0 12 L9.4 9.4 Z';

/** Gradiente que se desplaza en bucle. El SVG mide el doble y repite el patrón cada mitad. */
export function MagicGradient({ speed = 1, style }: { speed?: number; style?: StyleProp<ViewStyle> }) {
  const reduced = useReducedMotion();
  const shift = useSharedValue(0);
  const [width, setWidth] = React.useState(0);

  useEffect(() => {
    if (reduced || !width) return;
    shift.value = 0;
    shift.value = withRepeat(withTiming(1, { duration: 5000 / speed, easing: Easing.linear }), -1, false);
    return () => cancelAnimation(shift);
  }, [reduced, width, speed, shift]);

  const moving = useAnimatedStyle(() => ({ transform: [{ translateX: -shift.value * width }] }));
  const stops = [...magicStops, ...magicStops.slice(1)];

  return (
    <View style={[StyleSheet.absoluteFill, styles.clip, style]} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {width > 0 && (
        <Animated.View style={[styles.full, { width: width * 2 }, moving]}>
          <Svg width="100%" height="100%" preserveAspectRatio="none">
            <Defs>
              <LinearGradient id="magic" x1="0" y1="0" x2="1" y2="0.15">
                {stops.map((c, i) => (
                  <Stop key={i} offset={i / (stops.length - 1)} stopColor={c} />
                ))}
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill="url(#magic)" />
          </Svg>
        </Animated.View>
      )}
    </View>
  );
}

/** Franja de luz que cruza el botón cada pocos segundos. */
function Shine() {
  const reduced = useReducedMotion();
  const x = useSharedValue(0);
  useEffect(() => {
    if (reduced) return;
    x.value = withRepeat(
      withSequence(withTiming(1, { duration: 1300, easing: Easing.inOut(Easing.cubic) }), withDelay(1500, withTiming(0, { duration: 0 }))),
      -1,
    );
    return () => cancelAnimation(x);
  }, [reduced, x]);
  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: `${interpolate(x.value, [0, 1], [-120, 220])}%` }, { skewX: '-20deg' }],
  }));
  if (reduced) return null;
  return (
    <Animated.View pointerEvents="none" style={[styles.shine, style]}>
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id="shine" x1="0" y1="0" x2="1" y2="0">
            <Stop offset="0" stopColor="#fff" stopOpacity="0" />
            <Stop offset="0.5" stopColor="#fff" stopOpacity="0.55" />
            <Stop offset="1" stopColor="#fff" stopOpacity="0" />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#shine)" />
      </Svg>
    </Animated.View>
  );
}

/** Destello de cuatro puntas que titila y gira. */
export function Sparkle({ size = 18, color = '#fff', delay = 0, style }: {
  size?: number;
  color?: string;
  delay?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const reduced = useReducedMotion();
  const t = useSharedValue(0);
  useEffect(() => {
    if (reduced) return;
    t.value = withDelay(delay, withRepeat(withTiming(1, { duration: 1800, easing: Easing.inOut(Easing.sin) }), -1, true));
    return () => cancelAnimation(t);
  }, [reduced, delay, t]);
  const animated = useAnimatedStyle(() => ({
    opacity: interpolate(t.value, [0, 1], [0.55, 1]),
    transform: [{ scale: interpolate(t.value, [0, 1], [0.7, 1.1]) }, { rotate: `${interpolate(t.value, [0, 1], [0, 45])}deg` }],
  }));
  return (
    <Animated.View style={[{ width: size, height: size }, animated, style]} pointerEvents="none">
      <Svg width={size} height={size} viewBox="0 0 24 24">
        <Path d={STAR} fill={color} />
      </Svg>
    </Animated.View>
  );
}

type MagicButtonProps = {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  /** 'solid' = gradiente; 'outline' = borde fucsia sobre blanco (acción secundaria de creación). */
  variant?: 'solid' | 'outline';
  style?: StyleProp<ViewStyle>;
  accessibilityHint?: string;
};

/** CTA fucsia. Toda acción de crear o enviar usa este botón. */
export function MagicButton({ title, onPress, disabled, busy, variant = 'solid', style, accessibilityHint }: MagicButtonProps) {
  const press = useSharedValue(1);
  const scale = useAnimatedStyle(() => ({ transform: [{ scale: press.value }] }));
  const solid = variant === 'solid';
  const inactive = disabled || busy;

  return (
    <Animated.View style={[scale, style]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityHint={accessibilityHint}
        accessibilityState={{ disabled: !!disabled, busy: !!busy }}
        disabled={inactive}
        onPressIn={() => (press.value = withSpring(0.96, { damping: 15, stiffness: 400 }))}
        onPressOut={() => (press.value = withSpring(1, { damping: 12, stiffness: 300 }))}
        onPress={onPress}
        style={[styles.button, solid ? styles.solid : styles.outline, disabled && styles.disabled]}
      >
        {solid ? (
          <>
            <MagicGradient speed={busy ? 3 : 1} />
            {!disabled && <Shine />}
          </>
        ) : (
          <View style={styles.outlineRing}>
            <MagicGradient />
            <View style={styles.outlineInner} />
          </View>
        )}
        <View style={styles.content}>
          <Sparkle size={16} color={solid ? '#fff' : colors.fuchsia} />
          <Text style={[styles.text, !solid && styles.outlineText]}>{busy ? 'Un momento…' : title}</Text>
        </View>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: 'hidden' },
  full: { height: '100%' },
  button: {
    height: 56,
    borderRadius: 28,
    overflow: 'hidden',
    justifyContent: 'center',
  },
  solid: {
    shadowColor: colors.fuchsia,
    shadowOpacity: 0.35,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 6,
  },
  outline: { backgroundColor: colors.bg },
  outlineRing: { ...StyleSheet.absoluteFill, borderRadius: 28, overflow: 'hidden' },
  outlineInner: { ...StyleSheet.absoluteFill, margin: 2, borderRadius: 26, backgroundColor: colors.bg },
  disabled: { opacity: 0.4, shadowOpacity: 0 },
  shine: { position: 'absolute', top: 0, bottom: 0, width: '45%' },
  content: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 24 },
  text: { fontFamily: fonts.title, fontSize: 16, color: '#fff', letterSpacing: 0.2 },
  outlineText: { color: colors.fuchsiaDeep },
});
