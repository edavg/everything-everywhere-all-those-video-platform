import React, { useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Image,
  PanResponder,
  Pressable,
  StyleSheet,
  View,
  type AccessibilityActionEvent,
  type GestureResponderEvent,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import {
  CENTERED,
  clampFraming,
  describeFraming,
  frameRect,
  isCentered,
  MAX_ZOOM,
  MIN_ZOOM,
  moveBy,
  zoomTo,
  type Fit,
  type Framing,
} from '../framing';
import type { PickedMedia } from '../native/NativeStickerKit';
import StickerVideoView from '../native/StickerVideoViewNativeComponent';
import { colors } from '../theme';
import { Button } from './Controls';
import { Body } from './Text';

const PLAY_ICON = 'M8 5.5v13a1 1 0 0 0 1.5.86l11-6.5a1 1 0 0 0 0-1.72l-11-6.5A1 1 0 0 0 8 5.5z';
const PAUSE_ICON = 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z';
const ZOOM_STEP = 1.25;
const MOVE_STEP = 0.05;

const MOVES: Record<string, [number, number, string]> = {
  moveLeft: [-MOVE_STEP, 0, 'Mover a la izquierda'],
  moveRight: [MOVE_STEP, 0, 'Mover a la derecha'],
  moveUp: [0, -MOVE_STEP, 'Mover hacia arriba'],
  moveDown: [0, MOVE_STEP, 'Mover hacia abajo'],
};

const distance = (t: GestureResponderEvent['nativeEvent']['touches']) =>
  Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY);

/**
 * Vista previa con el encuadre exacto del sticker (cuadrado 512×512): se arrastra para
 * mover, se pellizca para acercar y, si es video, reproduce en bucle el tramo elegido.
 * Todo tiene equivalente sin gestos: botones visibles y acciones del lector de pantalla.
 */
export function FramingEditor({
  media,
  poster,
  posterLoading,
  fit,
  framing,
  onFramingChange,
  startMs,
  durationMs,
  playing,
  onPlayingChange,
  muted,
  onGestureActive,
  onPlaybackError,
}: {
  media: PickedMedia;
  poster: string;
  posterLoading: boolean;
  fit: Fit;
  framing: Framing;
  onFramingChange: (framing: Framing) => void;
  startMs: number;
  durationMs: number;
  playing: boolean;
  onPlayingChange: (playing: boolean) => void;
  muted: boolean;
  /** Mientras se arrastra, la pantalla no debe desplazarse. */
  onGestureActive: (active: boolean) => void;
  onPlaybackError: (message: string) => void;
}) {
  const [side, setSide] = useState(0);
  const isVideo = media.kind === 'video';
  const { width, height } = media;
  const rect = frameRect(width, height, fit, framing, side);

  // El PanResponder se crea una vez: lee los valores actuales desde una ref.
  const live = useRef({ framing, side, width, height, fit, onFramingChange, onGestureActive });
  live.current = { framing, side, width, height, fit, onFramingChange, onGestureActive };
  const gesture = useRef({ origin: CENTERED, baseDx: 0, baseDy: 0, touches: 0, pinch: 0 });

  const responder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        gesture.current = { origin: live.current.framing, baseDx: 0, baseDy: 0, touches: 0, pinch: 0 };
        live.current.onGestureActive(true);
      },
      onPanResponderMove: (e, g) => {
        const { side: s, width: w, height: h, fit: f } = live.current;
        if (s <= 0) return;
        const touches = e.nativeEvent.touches;
        const state = gesture.current;
        // Al sumar o quitar un dedo se toma el encuadre actual como nuevo punto de partida.
        if (touches.length !== state.touches) {
          state.origin = live.current.framing;
          state.baseDx = g.dx;
          state.baseDy = g.dy;
          state.touches = touches.length;
          state.pinch = touches.length >= 2 ? distance(touches) : 0;
        }
        let next = state.origin;
        if (touches.length >= 2 && state.pinch > 0) {
          next = zoomTo(next, state.origin.zoom * (distance(touches) / state.pinch), w, h, f);
        }
        next = moveBy(next, (g.dx - state.baseDx) / s, (g.dy - state.baseDy) / s, w, h, f);
        live.current.onFramingChange(next);
      },
      onPanResponderRelease: () => live.current.onGestureActive(false),
      onPanResponderTerminate: () => live.current.onGestureActive(false),
    }),
  ).current;

  const update = (next: Framing) => {
    onFramingChange(next);
    AccessibilityInfo.announceForAccessibility(describeFraming(next));
  };
  const zoomBy = (k: number) => update(zoomTo(framing, framing.zoom * k, width, height, fit));

  const onAccessibilityAction = (e: AccessibilityActionEvent) => {
    const name = e.nativeEvent.actionName;
    if (name === 'increment') return zoomBy(ZOOM_STEP);
    if (name === 'decrement') return zoomBy(1 / ZOOM_STEP);
    if (name === 'center') return update(clampFraming(CENTERED, width, height, fit));
    const move = MOVES[name];
    if (move) update(moveBy(framing, move[0], move[1], width, height, fit));
  };

  return (
    <View style={styles.wrapper}>
      <View style={styles.stage} onLayout={(e) => setSide(e.nativeEvent.layout.width)}>
        <View
          style={styles.clip}
          {...responder.panHandlers}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel="Encuadre del sticker"
          accessibilityHint="Deslizá hacia arriba o abajo para acercar o alejar. Usá las acciones para mover la imagen."
          accessibilityValue={{ text: describeFraming(framing) }}
          accessibilityActions={[
            { name: 'increment', label: 'Acercar' },
            { name: 'decrement', label: 'Alejar' },
            ...Object.entries(MOVES).map(([name, [, , label]]) => ({ name, label })),
            { name: 'center', label: 'Centrar' },
          ]}
          onAccessibilityAction={onAccessibilityAction}
        >
          {side > 0 && (
            <>
              {poster ? <Image source={{ uri: poster }} style={[styles.media, rect]} resizeMode="stretch" /> : null}
              {isVideo && (
                <StickerVideoView
                  pointerEvents="none"
                  style={[styles.media, rect, !playing && styles.hidden]}
                  uri={media.uri}
                  startMs={startMs}
                  durationMs={durationMs}
                  paused={!playing}
                  muted={muted}
                  onPlaybackError={(e) => onPlaybackError(e.nativeEvent.message)}
                />
              )}
            </>
          )}
          {posterLoading && !playing && (
            <ActivityIndicator style={StyleSheet.absoluteFill} color={poster ? '#fff' : colors.text} accessibilityLabel="Cargando vista previa" />
          )}
        </View>

        {isVideo && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={playing ? 'Pausar vista previa' : 'Reproducir vista previa'}
            accessibilityHint={muted ? 'Repite el tramo elegido, sin sonido' : 'Repite el tramo elegido con su sonido'}
            onPress={() => onPlayingChange(!playing)}
            hitSlop={8}
            style={({ pressed }) => [styles.play, pressed && styles.pressed]}
          >
            <Svg width={18} height={18} viewBox="0 0 24 24">
              <Path d={playing ? PAUSE_ICON : PLAY_ICON} fill="#fff" />
            </Svg>
            <Body bold style={styles.playText}>
              {playing ? 'Pausar' : 'Reproducir'}
            </Body>
          </Pressable>
        )}
      </View>

      <View style={styles.tools}>
        <Button title="−" accessibilityLabel="Alejar" kind="outline" onPress={() => zoomBy(1 / ZOOM_STEP)} disabled={framing.zoom <= MIN_ZOOM} style={styles.tool} />
        <Button title="+" accessibilityLabel="Acercar" kind="outline" onPress={() => zoomBy(ZOOM_STEP)} disabled={framing.zoom >= MAX_ZOOM} style={styles.tool} />
        <Button title="Centrar" kind="text" onPress={() => update(CENTERED)} disabled={isCentered(framing)} />
      </View>
      <Body muted style={styles.hint}>
        Arrastrá la imagen para moverla y pellizcá para acercar. Así se va a ver el sticker.
      </Body>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { gap: 10 },
  stage: { width: '100%', maxWidth: 360, aspectRatio: 1, alignSelf: 'center' },
  clip: { flex: 1, borderRadius: 24, overflow: 'hidden', backgroundColor: colors.surface },
  media: { position: 'absolute' },
  hidden: { opacity: 0 },
  play: {
    position: 'absolute',
    right: 12,
    bottom: 12,
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 22,
    backgroundColor: 'rgba(10,10,10,0.78)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  playText: { color: '#fff' },
  pressed: { opacity: 0.7 },
  tools: { flexDirection: 'row', alignItems: 'center', gap: 10, alignSelf: 'center' },
  tool: { width: 52, paddingHorizontal: 0 },
  hint: { fontSize: 14, textAlign: 'center' },
});
