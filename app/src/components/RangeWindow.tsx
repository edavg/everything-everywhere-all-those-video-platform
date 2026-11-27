import React, { useRef, useState } from 'react';
import { PanResponder, StyleSheet, View } from 'react-native';
import { colors } from '../theme';
import { Body } from './Text';

/** Elige el inicio de un tramo de largo fijo arrastrando una ventana sobre la duración total. */
export function RangeWindow({ totalMs, windowMs, startMs, onChange, onRelease }: {
  totalMs: number;
  windowMs: number;
  startMs: number;
  onChange: (startMs: number) => void;
  onRelease?: (startMs: number) => void;
}) {
  const [trackWidth, setTrackWidth] = useState(0);
  const maxStart = Math.max(0, totalMs - windowMs);
  const windowWidth = totalMs > 0 ? Math.max(24, (windowMs / totalMs) * trackWidth) : trackWidth;
  const left = maxStart > 0 ? (startMs / maxStart) * (trackWidth - windowWidth) : 0;

  // El PanResponder se crea una vez: lee los valores actuales desde una ref.
  const live = useRef({ startMs, maxStart, span: trackWidth - windowWidth, onChange, onRelease, origin: 0, last: startMs });
  live.current = { ...live.current, startMs, maxStart, span: trackWidth - windowWidth, onChange, onRelease };

  const responder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      // El ScrollView no se queda con un arrastre diagonal a mitad de camino.
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        live.current.origin = live.current.startMs;
      },
      onPanResponderMove: (_, g) => {
        const { origin, maxStart: max, span } = live.current;
        if (span <= 0) return;
        const next = Math.round(Math.min(max, Math.max(0, origin + (g.dx / span) * max)) / 100) * 100;
        live.current.last = next;
        live.current.onChange(next);
      },
      onPanResponderRelease: () => live.current.onRelease?.(live.current.last),
    }),
  ).current;

  const seconds = (ms: number) => (ms / 1000).toFixed(1).replace('.', ',');

  return (
    <View>
      <View
        style={styles.track}
        onLayout={(e) => setTrackWidth(e.nativeEvent.layout.width)}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="Inicio del tramo"
        accessibilityValue={{ text: `${seconds(startMs)} segundos` }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => {
          const step = e.nativeEvent.actionName === 'increment' ? 500 : -500;
          const next = Math.min(maxStart, Math.max(0, startMs + step));
          onChange(next);
          onRelease?.(next);
        }}
      >
        <View {...responder.panHandlers} style={[styles.window, { left, width: windowWidth }]}>
          <View style={styles.grip} />
          <View style={styles.grip} />
        </View>
      </View>
      <View style={styles.legend}>
        <Body muted style={styles.small}>
          {seconds(startMs)} s – {seconds(Math.min(totalMs, startMs + windowMs))} s
        </Body>
        <Body muted style={styles.small}>
          {seconds(totalMs)} s
        </Body>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  track: { height: 48, borderRadius: 12, backgroundColor: colors.surface, justifyContent: 'center' },
  window: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    borderRadius: 12,
    borderWidth: 3,
    borderColor: colors.text,
    backgroundColor: 'rgba(10,10,10,0.06)',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 5,
  },
  grip: { width: 3, height: 18, borderRadius: 2, backgroundColor: colors.text },
  legend: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 },
  small: { fontSize: 13 },
});
