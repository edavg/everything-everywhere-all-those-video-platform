import React, { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Path, Rect } from 'react-native-svg';
import { MAX_AUDIO_MS } from '../config';
import StickerKit, { type PickedMedia } from '../native/NativeStickerKit';
import { ensureMicrophone } from '../state/permissions';
import { colors } from '../theme';
import { MagicGradient } from './Magic';
import { Body } from './Text';

/** Botón de grabación: hasta 10 s, se corta solo. */
export function Recorder({ onRecorded }: { onRecorded: (audio: PickedMedia) => void }) {
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const startedAt = useRef(0);
  const reduced = useReducedMotion();
  const pulse = useSharedValue(0);

  const stop = async () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    setRecording(false);
    cancelAnimation(pulse);
    pulse.value = 0;
    try {
      const audio = await StickerKit.stopRecording();
      if (audio && audio.durationMs > 300) onRecorded(audio);
    } catch (e) {
      Alert.alert('No se pudo grabar', String((e as Error).message));
    }
  };
  const stopRef = useRef(stop);
  stopRef.current = stop;

  useEffect(
    () => () => {
      if (timer.current) {
        clearInterval(timer.current);
        StickerKit.stopRecording().catch(() => {});
      }
    },
    [],
  );

  const start = async () => {
    if (!(await ensureMicrophone())) {
      Alert.alert('Sin micrófono', 'Permití el acceso al micrófono en Ajustes para grabar sonidos.');
      return;
    }
    try {
      await StickerKit.startRecording();
    } catch (e) {
      Alert.alert('No se pudo grabar', String((e as Error).message));
      return;
    }
    startedAt.current = Date.now();
    setElapsed(0);
    setRecording(true);
    if (!reduced) pulse.value = withRepeat(withTiming(1, { duration: 1200, easing: Easing.out(Easing.quad) }), -1);
    timer.current = setInterval(() => {
      const ms = Date.now() - startedAt.current;
      setElapsed(ms);
      if (ms >= MAX_AUDIO_MS) stopRef.current();
    }, 100);
  };

  const ring = useAnimatedStyle(() => ({
    opacity: interpolate(pulse.value, [0, 1], [0.5, 0]),
    transform: [{ scale: interpolate(pulse.value, [0, 1], [1, 1.6]) }],
  }));

  return (
    <View style={styles.wrap}>
      <View style={styles.button}>
        {recording && <Animated.View style={[styles.ring, ring]} />}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={recording ? 'Detener grabación' : 'Grabar sonido'}
          onPress={recording ? stop : start}
          style={[styles.circle, recording && styles.circleOn]}
        >
          {!recording && <MagicGradient style={styles.round} />}
          <Svg width={30} height={30} viewBox="0 0 24 24">
            {recording ? (
              <Rect x="6" y="6" width="12" height="12" rx="2" fill="#fff" />
            ) : (
              <Path
                d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.9V21h2v-3.1A7 7 0 0 0 19 11h-2z"
                fill="#fff"
              />
            )}
          </Svg>
        </Pressable>
      </View>
      <Body muted accessibilityLiveRegion="polite">
        {recording
          ? `${(elapsed / 1000).toFixed(1).replace('.', ',')} s de ${MAX_AUDIO_MS / 1000} s`
          : 'Tocá para grabar (hasta 10 s)'}
      </Body>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', gap: 10, paddingVertical: 8 },
  button: { width: 84, height: 84, alignItems: 'center', justifyContent: 'center' },
  ring: { position: 'absolute', width: 84, height: 84, borderRadius: 42, backgroundColor: colors.fuchsia },
  circle: { width: 84, height: 84, borderRadius: 42, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  circleOn: { backgroundColor: colors.text },
  round: { borderRadius: 42 },
});
