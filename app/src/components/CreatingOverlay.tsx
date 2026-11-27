import React, { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, LinearGradient, Stop } from 'react-native-svg';
import { colors, magicStops } from '../theme';
import { MagicGradient, Sparkle } from './Magic';
import { Body, Title } from './Text';

const STAGES: Record<string, string> = {
  audio: 'Afinando el sonido…',
  frames: 'Capturando la animación…',
  encode: 'Comprimiendo para WhatsApp…',
  done: '¡Listo!',
};

/** Pantalla de "magia" mientras se crea el sticker: anillo que gira, destellos y progreso. */
export function CreatingOverlay({ stage, progress }: { stage: string; progress: number }) {
  const reduced = useReducedMotion();
  const spin = useSharedValue(0);
  useEffect(() => {
    if (reduced) return;
    spin.value = withRepeat(withTiming(1, { duration: 1600, easing: Easing.linear }), -1);
    return () => cancelAnimation(spin);
  }, [reduced, spin]);
  const ring = useAnimatedStyle(() => ({ transform: [{ rotate: `${spin.value * 360}deg` }] }));
  const pct = Math.round(Math.min(1, Math.max(0, progress)) * 100);

  return (
    <Animated.View entering={FadeIn.duration(250)} exiting={FadeOut} style={styles.overlay} accessibilityViewIsModal>
      <View style={styles.orb}>
        <Animated.View style={[StyleSheet.absoluteFill, ring]}>
          <Svg width="100%" height="100%" viewBox="0 0 120 120">
            <Defs>
              <LinearGradient id="ring" x1="0" y1="0" x2="1" y2="1">
                {magicStops.map((c, i) => (
                  <Stop key={i} offset={i / (magicStops.length - 1)} stopColor={c} stopOpacity={i === 3 ? 0 : 1} />
                ))}
              </LinearGradient>
            </Defs>
            <Circle cx="60" cy="60" r="52" stroke="url(#ring)" strokeWidth="6" strokeLinecap="round" fill="none" />
          </Svg>
        </Animated.View>
        <Sparkle size={40} color={colors.fuchsia} />
        <Sparkle size={16} color={colors.violet} delay={300} style={styles.s1} />
        <Sparkle size={12} color={colors.fuchsiaDeep} delay={700} style={styles.s2} />
        <Sparkle size={14} color={colors.fuchsia} delay={1100} style={styles.s3} />
      </View>
      <Title size="m" style={styles.center}>
        Creando tu sticker
      </Title>
      <Body muted style={styles.center} accessibilityLiveRegion="polite">
        {STAGES[stage] ?? 'Preparando…'}
      </Body>
      <View style={styles.bar} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: pct }}>
        <View style={[styles.fill, { width: `${pct}%` }]}>
          <MagicGradient speed={2} />
        </View>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(255,255,255,0.97)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    gap: 8,
    zIndex: 10,
  },
  orb: { width: 120, height: 120, alignItems: 'center', justifyContent: 'center', marginBottom: 24 },
  s1: { position: 'absolute', top: 6, right: 4 },
  s2: { position: 'absolute', bottom: 10, left: 6 },
  s3: { position: 'absolute', top: 18, left: -6 },
  center: { textAlign: 'center' },
  bar: { width: '70%', height: 6, borderRadius: 3, backgroundColor: colors.surface, overflow: 'hidden', marginTop: 20 },
  fill: { height: '100%', borderRadius: 3, overflow: 'hidden' },
});
