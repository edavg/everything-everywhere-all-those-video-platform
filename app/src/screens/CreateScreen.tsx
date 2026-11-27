import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { MAX_AUDIO_MS, MAX_VISUAL_MS } from '../config';
import { Button, Segmented } from '../components/Controls';
import { CreatingOverlay } from '../components/CreatingOverlay';
import { FramingEditor } from '../components/FramingEditor';
import { MagicButton } from '../components/Magic';
import { RangeWindow } from '../components/RangeWindow';
import { MetadataFields } from '../components/MetadataFields';
import { CENTERED, type Fit, type Framing } from '../framing';
import { EMPTY_METADATA, metadataError, metadataFrom, prepareMetadata } from '../metadata';
import { Recorder } from '../components/Recorder';
import { Body, Label, Title } from '../components/Text';
import StickerKit, { type PickedMedia } from '../native/NativeStickerKit';
import type { ScreenProps } from '../navigation';
import { colors } from '../theme';

type SoundMode = 'video' | 'record' | 'file';
type PickKind = 'video' | 'image' | 'audio';
/** Archivo elegido que todavía se está trayendo; progress -1 = avance desconocido. */
type Importing = { kind: PickKind; progress: number };

const VIDEO_ICON = 'M4 5h11a2 2 0 0 1 2 2v2.5l4-2.5v10l-4-2.5V17a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z';
const PHOTO_ICON =
  'M4 5h3l2-2h6l2 2h3a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zm8 3.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9z';

/** Duraciones posibles para el tramo, recortadas al largo del archivo. */
function lengths(totalMs: number, maxMs: number) {
  const options = [1000, 2000, 3000, 5000, 10000].filter((ms) => ms <= maxMs && ms < totalMs);
  return [...options, Math.min(totalMs, maxMs)].filter((v, i, a) => a.indexOf(v) === i);
}
const secondsLabel = (ms: number) => `${(ms / 1000).toFixed(ms % 1000 ? 1 : 0).replace('.', ',')} s`;

const IMPORT_LABELS: Record<PickKind, string> = { video: 'Importando video', image: 'Importando foto', audio: 'Importando audio' };

/** Estado mientras se trae el archivo elegido (puede tardar si es pesado o está en iCloud). */
function ImportStatus({ kind, progress }: Importing) {
  const known = progress > 0;
  const pct = Math.round(Math.min(1, progress) * 100);
  return (
    <View
      style={styles.importing}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={IMPORT_LABELS[kind]}
      accessibilityValue={known ? { min: 0, max: 100, now: pct } : { text: 'En curso' }}
      accessibilityLiveRegion="polite"
    >
      <View style={styles.importRow}>
        <ActivityIndicator color={colors.text} />
        <Body bold>
          {IMPORT_LABELS[kind]}…{known ? ` ${pct} %` : ''}
        </Body>
      </View>
      <View style={styles.importBar}>{known && <View style={[styles.importFill, { width: `${pct}%` }]} />}</View>
      <Body muted style={styles.small}>
        Los archivos pesados pueden tardar unos segundos. No cierres esta pantalla.
      </Body>
    </View>
  );
}

function SourceTile({ icon, label, onPress, disabled }: { icon: string; label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.tile, pressed && styles.pressed, disabled && styles.disabled]}
    >
      <Svg width={28} height={28} viewBox="0 0 24 24">
        <Path d={icon} fill={colors.text} fillRule="evenodd" />
      </Svg>
      <Body bold>{label}</Body>
    </Pressable>
  );
}

export function CreateScreen({ navigation }: ScreenProps<'Create'>) {
  const insets = useSafeAreaInsets();
  const [visual, setVisual] = useState<PickedMedia | null>(null);
  const [poster, setPoster] = useState('');
  const [start, setStart] = useState(0);
  /** Inicio del tramo al soltar la ventana: lo usan el cuadro y el reproductor (no cada paso del arrastre). */
  const [previewStart, setPreviewStart] = useState(0);
  const [length, setLength] = useState(3000);
  const [fit, setFit] = useState<Fit>('cover');
  const [framing, setFraming] = useState<Framing>(CENTERED);
  const [playing, setPlaying] = useState(false);
  const [gestureActive, setGestureActive] = useState(false);
  const [soundMode, setSoundMode] = useState<SoundMode>('video');
  const [audio, setAudio] = useState<PickedMedia | null>(null);
  const [audioStart, setAudioStart] = useState(0);
  const [audioLength, setAudioLength] = useState(MAX_AUDIO_MS);
  const [metadata, setMetadata] = useState({ ...EMPTY_METADATA });
  const metadataDirty = useRef(false);

  useEffect(() => {
    StickerKit.getMetadataDefaults().then((json) => {
      if (json && !metadataDirty.current) setMetadata(metadataFrom(JSON.parse(json)));
    }).catch(() => {});
  }, []);

  const saveDefaults = async () => {
    try {
      await StickerKit.setMetadataDefaults(JSON.stringify({ ...prepareMetadata(metadata), accessibilityText: '' }));
      Alert.alert('Datos guardados', 'Se van a usar en los próximos stickers. La descripción se completa en cada uno.');
    } catch (e) {
      Alert.alert('No se pudieron guardar los datos', String((e as Error).message));
    }
  };
  const [creating, setCreating] = useState<{ stage: string; progress: number } | null>(null);
  const [importing, setImporting] = useState<Importing | null>(null);
  /** Selector abierto o archivo en camino: evita abrir dos a la vez y filtra los eventos 'import'. */
  const picking = useRef<PickKind | null>(null);
  const [posterLoading, setPosterLoading] = useState(false);
  const posterRequest = useRef(0);

  const isVideo = visual?.kind === 'video';

  useEffect(() => {
    const sub = StickerKit.onProgress(({ stage, progress }) => {
      if (stage === 'import') {
        const kind = picking.current;
        if (kind) setImporting((c) => ({ kind, progress: Math.max(c?.kind === kind ? c.progress : -1, progress) }));
        return;
      }
      // Progreso total: audio 0–10 %, cuadros 10–60 %, compresión 60–100 %.
      const total = stage === 'audio' ? 0.05 : stage === 'frames' ? 0.1 + progress * 0.5 : stage === 'encode' ? 0.6 + progress * 0.4 : 1;
      setCreating((c) => (c ? { stage, progress: Math.max(c.progress, total) } : c));
    });
    return () => sub.remove();
  }, []);

  /** Solo la última petición actualiza el cuadro (al soltar el tramo varias veces seguidas). */
  const refreshPoster = (uri: string, ms: number) => {
    const request = ++posterRequest.current;
    setPosterLoading(true);
    StickerKit.frameAt(uri, ms)
      .then((frame) => request === posterRequest.current && setPoster(frame))
      .catch(() => {})
      .finally(() => request === posterRequest.current && setPosterLoading(false));
  };

  /** Abre el selector nativo; el estado 'importing' aparece recién cuando el usuario eligió. */
  const pickFile = async (kind: PickKind) => {
    if (picking.current) return null;
    picking.current = kind;
    try {
      return await StickerKit.pickMedia(kind);
    } finally {
      picking.current = null;
      setImporting(null);
    }
  };

  /** Fija el inicio del tramo: actualiza el cuadro y el reproductor. */
  const commitStart = (uri: string, ms: number) => {
    setStart(ms);
    setPreviewStart(ms);
    refreshPoster(uri, ms);
  };

  const pick = async (kind: 'video' | 'image') => {
    setPlaying(false);
    try {
      const media = await pickFile(kind);
      if (!media) return;
      if (media.kind === 'video' && media.durationMs <= 0) throw new Error('No se pudo leer la duración del video');
      setVisual(media);
      setStart(0);
      setPreviewStart(0);
      setFraming(CENTERED);
      if (media.kind === 'video') {
        setLength(Math.min(3000, media.durationMs, MAX_VISUAL_MS));
        setSoundMode(media.hasAudio ? 'video' : 'record');
        setPoster('');
        refreshPoster(media.uri, 0);
      } else {
        setSoundMode('record');
        posterRequest.current++; // descarta un cuadro pendiente del video anterior
        setPosterLoading(false);
        setPoster(media.uri);
      }
    } catch (e) {
      Alert.alert('No se pudo abrir el archivo', String((e as Error).message));
    }
  };

  const chooseAudio = (media: PickedMedia) => {
    setAudio(media);
    setAudioStart(0);
    setAudioLength(Math.min(media.durationMs, MAX_AUDIO_MS));
  };

  const pickAudio = async () => {
    try {
      const media = await pickFile('audio');
      if (!media) return;
      if (media.durationMs <= 0) throw new Error('El archivo no tiene sonido');
      chooseAudio(media);
    } catch (e) {
      Alert.alert('No se pudo abrir el audio', String((e as Error).message));
    }
  };

  const soundReady = soundMode === 'video' ? isVideo && visual?.hasAudio : !!audio;
  const ready = !!visual && soundReady && !creating && !importing && !metadataError(metadata);

  const create = async () => {
    if (!visual || !ready) return;
    setCreating({ stage: 'audio', progress: 0 });
    setPlaying(false);
    StickerKit.stopAudio();
    try {
      const fromVideo = soundMode === 'video';
      const sticker = await StickerKit.createSticker({
        sourceUri: visual.uri,
        sourceKind: visual.kind,
        startMs: start,
        durationMs: isVideo ? length : 0,
        audioUri: fromVideo ? '' : audio?.uri ?? '',
        audioStartMs: fromVideo ? 0 : audioStart,
        audioDurationMs: fromVideo ? 0 : audioLength,
        fit,
        ...framing,
        ...prepareMetadata(metadata),
      });
      navigation.replace('Sticker', { sticker, fresh: true });
    } catch (e) {
      setCreating(null);
      Alert.alert('No se pudo crear el sticker', String((e as Error).message));
    }
  };

  const soundOptions: { value: SoundMode; label: string }[] = [
    ...(isVideo && visual?.hasAudio ? [{ value: 'video' as const, label: 'Del video' }] : []),
    { value: 'record', label: 'Grabar' },
    { value: 'file', label: 'Archivo' },
  ];

  return (
    <View style={styles.screen}>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 120 }]}
        keyboardShouldPersistTaps="handled"
        scrollEnabled={!gestureActive}
      >
        <Title>Nuevo sticker</Title>

        <Label style={styles.section}>1 · Imagen</Label>
        {importing && importing.kind !== 'audio' ? (
          <ImportStatus {...importing} />
        ) : !visual ? (
          <View style={styles.tiles}>
            <SourceTile icon={VIDEO_ICON} label="Video" onPress={() => pick('video')} disabled={!!importing} />
            <SourceTile icon={PHOTO_ICON} label="Foto" onPress={() => pick('image')} disabled={!!importing} />
          </View>
        ) : (
          <View style={styles.block}>
            <View style={styles.infoRow}>
              <View style={styles.infoText}>
                <Body bold>{isVideo ? `Video · ${secondsLabel(visual.durationMs)}` : 'Foto'}</Body>
                <Body muted style={styles.small}>
                  {isVideo ? 'Elegí el encuadre y el tramo que se anima.' : 'Elegí el encuadre. Dura lo mismo que el sonido.'}
                </Body>
              </View>
              <Button
                title="Cambiar"
                kind="text"
                accessibilityLabel={isVideo ? 'Cambiar video' : 'Cambiar foto'}
                onPress={() => pick(isVideo ? 'video' : 'image')}
                disabled={!!importing}
              />
            </View>
            <FramingEditor
              media={visual}
              poster={poster}
              posterLoading={posterLoading}
              fit={fit}
              framing={framing}
              onFramingChange={setFraming}
              startMs={previewStart}
              durationMs={length}
              playing={playing && !creating}
              onPlayingChange={(next) => {
                if (next) StickerKit.stopAudio();
                setPlaying(next);
              }}
              muted={soundMode !== 'video'}
              onGestureActive={setGestureActive}
              onPlaybackError={(message) => {
                setPlaying(false);
                Alert.alert('No se pudo reproducir la vista previa', message);
              }}
            />
            <Segmented
              value={fit}
              onChange={(next) => {
                setFit(next);
                setFraming(CENTERED);
              }}
              options={[
                { value: 'cover', label: 'Recortar' },
                { value: 'contain', label: 'Entera' },
              ]}
            />
            {isVideo && (
              <>
                <Segmented
                  value={String(length)}
                  onChange={(v) => {
                    const next = Number(v);
                    setLength(next);
                    const clamped = Math.min(start, Math.max(0, visual.durationMs - next));
                    if (clamped !== start) commitStart(visual.uri, clamped);
                  }}
                  options={lengths(visual.durationMs, MAX_VISUAL_MS).map((ms) => ({ value: String(ms), label: secondsLabel(ms) }))}
                />
                <RangeWindow
                  totalMs={visual.durationMs}
                  windowMs={length}
                  startMs={start}
                  onChange={setStart}
                  onRelease={(ms) => commitStart(visual.uri, ms)}
                />
              </>
            )}
          </View>
        )}

        {visual && (
          <>
            <Label style={styles.section}>2 · Sonido</Label>
            <View style={styles.block}>
              <Segmented value={soundMode} onChange={setSoundMode} options={soundOptions} />
              {soundMode === 'video' && <Body muted>Se usa el sonido del mismo tramo del video.</Body>}
              {soundMode === 'record' && <Recorder onRecorded={chooseAudio} />}
              {soundMode === 'file' &&
                (importing?.kind === 'audio' ? (
                  <ImportStatus {...importing} />
                ) : (
                  <Button title={audio ? 'Elegir otro audio' : 'Elegir audio o video'} onPress={pickAudio} disabled={!!importing} />
                ))}
              {soundMode !== 'video' && audio && (
                <View style={styles.block}>
                  <View style={styles.audioRow}>
                    <Body bold>Sonido · {secondsLabel(audio.durationMs)}</Body>
                    <Button
                      title={'\u25B6\uFE0E Escuchar'}
                      kind="text"
                      accessibilityLabel="Escuchar el sonido elegido"
                      onPress={() => {
                        setPlaying(false);
                        StickerKit.playAudio(audio.uri);
                      }}
                    />
                  </View>
                  {audio.durationMs > 1000 && (
                    <>
                      <Segmented
                        value={String(audioLength)}
                        onChange={(v) => {
                          const next = Number(v);
                          setAudioLength(next);
                          setAudioStart((s) => Math.min(s, Math.max(0, audio.durationMs - next)));
                        }}
                        options={lengths(audio.durationMs, MAX_AUDIO_MS).map((ms) => ({ value: String(ms), label: secondsLabel(ms) }))}
                      />
                      <RangeWindow totalMs={audio.durationMs} windowMs={audioLength} startMs={audioStart} onChange={setAudioStart} />
                    </>
                  )}
                </View>
              )}
            </View>

            <Label style={styles.section}>3 · Metadatos (opcional)</Label>
            <MetadataFields value={metadata} onChange={(value) => { metadataDirty.current = true; setMetadata(value); }} onSaveDefaults={saveDefaults} />
          </>
        )}
      </ScrollView>

      <View style={[styles.cta, { paddingBottom: insets.bottom + 16 }]}>
        <MagicButton
          title="Crear sticker"
          onPress={create}
          disabled={!ready}
          busy={!!creating}
          accessibilityHint={ready ? undefined : 'Elegí una imagen y un sonido primero'}
        />
      </View>

      {creating && <CreatingOverlay stage={creating.stage} progress={creating.progress} />}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 20, gap: 12 },
  section: { marginTop: 20 },
  tiles: { flexDirection: 'row', gap: 12 },
  tile: {
    flex: 1,
    height: 132,
    borderRadius: 20,
    borderWidth: 1.5,
    borderColor: colors.text,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  pressed: { opacity: 0.6 },
  disabled: { opacity: 0.35 },
  block: { gap: 12 },
  importing: { gap: 10, padding: 16, borderRadius: 20, backgroundColor: colors.surface },
  importRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  importBar: { height: 6, borderRadius: 3, backgroundColor: colors.line, overflow: 'hidden' },
  importFill: { height: '100%', borderRadius: 3, backgroundColor: colors.text },
  infoRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  infoText: { flex: 1, gap: 2 },
  small: { fontSize: 14 },
  audioRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cta: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 20,
    paddingTop: 16,
    backgroundColor: 'rgba(255,255,255,0.94)',
  },
});
