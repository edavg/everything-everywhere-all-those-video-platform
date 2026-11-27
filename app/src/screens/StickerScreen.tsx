import React, { useEffect, useState } from 'react';
import { Alert, Image, ScrollView, StyleSheet, View } from 'react-native';
import Animated, { ZoomIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StickerMetadataPanel } from '../components/StickerMetadataPanel';
import { Button } from '../components/Controls';
import { MagicButton, Sparkle } from '../components/Magic';
import { Body, Title } from '../components/Text';
import StickerKit from '../native/NativeStickerKit';
import type { ScreenProps } from '../navigation';
import { usePairing } from '../state/pairing';
import { colors } from '../theme';

const kb = (bytes: number) => `${Math.round(bytes / 1024)} KB`;

export function StickerScreen({ navigation, route }: ScreenProps<'Sticker'>) {
  const { fresh } = route.params;
  const [sticker, setSticker] = useState(route.params.sticker);
  const [metadataBusy, setMetadataBusy] = useState(false);
  const insets = useSafeAreaInsets();
  const pairing = usePairing();
  const [notice, setNotice] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => () => StickerKit.stopAudio(), []);

  // Lo más rápido: copiar y abrir WhatsApp para pegar. Desde el celular sale sin sonido.
  const paste = async () => {
    try {
      await StickerKit.copySticker(sticker.id);
      const opened = await StickerKit.openWhatsApp();
      setNotice(
        opened
          ? 'Copiado. En el chat, mantené presionado el campo de texto y tocá Pegar.'
          : 'Copiado. Abrí WhatsApp y pegalo en un chat.',
      );
    } catch (e) {
      Alert.alert('No se pudo copiar', String((e as Error).message));
    }
  };

  const sendWithSound = async () => {
    if (!pairing) {
      navigation.navigate('Pair');
      return;
    }
    setSending(true);
    try {
      await StickerKit.sendToBrowser(sticker.id, pairing.relayUrl, pairing.room, pairing.key);
      setNotice('Enviado a WhatsApp Web. En la computadora, abrí el chat y tocá “Enviar al chat abierto”.');
    } catch (e) {
      Alert.alert('No se pudo enviar', String((e as Error).message));
    } finally {
      setSending(false);
    }
  };

  const remove = () =>
    Alert.alert('¿Borrar el sticker?', 'Se borra de esta app; lo que ya enviaste queda en WhatsApp.', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Borrar',
        style: 'destructive',
        onPress: async () => {
          await StickerKit.deleteSticker(sticker.id).catch(() => {});
          navigation.goBack();
        },
      },
    ]);

  return (
    <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" style={styles.screen} contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}>
      <Animated.View entering={fresh ? ZoomIn.springify().damping(14) : undefined} style={styles.stage}>
        <Image source={{ uri: sticker.webpUri }} style={styles.sticker} resizeMode="contain" accessibilityLabel={sticker.accessibilityText || 'Tu sticker'} />
        {fresh && (
          <>
            <Sparkle size={22} color={colors.fuchsia} style={styles.s1} />
            <Sparkle size={14} color={colors.violet} delay={400} style={styles.s2} />
            <Sparkle size={18} color={colors.fuchsiaDeep} delay={800} style={styles.s3} />
          </>
        )}
      </Animated.View>

      <View style={styles.meta}>
        <Title size="m">{fresh ? '¡Tu sticker está listo!' : 'Sticker'}</Title>
        <Body muted style={styles.small}>
          {(sticker.audioMs / 1000).toFixed(1).replace('.', ',')} s de sonido · {kb(sticker.webpBytes)}
          {sticker.packName ? ` · ${sticker.packName}` : ''}
        </Body>
        <Button title={'\u25B6\uFE0E Escuchar'} kind="text" onPress={() => StickerKit.playAudio(sticker.previewAudioUri)} />
      </View>

      <View style={styles.actions}>
        <MagicButton title="Pegar en WhatsApp" onPress={paste} disabled={metadataBusy || sending} />
        <Body muted style={styles.hint}>
          Pegado desde el celular sale sin sonido (WhatsApp todavía no lo permite desde otras apps). Con sonido: se envía
          desde WhatsApp Web{pairing ? '' : ', vinculándolo una sola vez'}.
        </Body>
        <MagicButton
          variant="outline"
          title="Enviar con sonido"
          accessibilityHint={pairing ? 'Lo manda a WhatsApp Web' : 'Primero vinculá WhatsApp Web'}
          onPress={sendWithSound}
          busy={sending}
          disabled={metadataBusy}
        />
        {notice ? (
          <Body style={styles.notice} accessibilityLiveRegion="polite">
            {notice}
          </Body>
        ) : null}
        <View style={styles.row}>
          <Button title="Compartir" disabled={metadataBusy || sending} onPress={() => StickerKit.shareSticker(sticker.id).catch(() => {})} style={styles.flex} />
          <Button title="Borrar" disabled={metadataBusy || sending} onPress={remove} danger style={styles.flex} />
        </View>
      </View>
      <StickerMetadataPanel sticker={sticker} disabled={sending} onBusyChange={setMetadataBusy} onUpdated={(updated) => {
        setSticker(updated);
        navigation.setParams({ sticker: updated });
      }} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 20, gap: 20 },
  stage: {
    alignSelf: 'center',
    width: 260,
    height: 260,
    borderRadius: 32,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sticker: { width: 220, height: 220 },
  s1: { position: 'absolute', top: 14, right: 18 },
  s2: { position: 'absolute', bottom: 26, left: 20 },
  s3: { position: 'absolute', top: 40, left: 14 },
  meta: { alignItems: 'center', gap: 2 },
  small: { fontSize: 14 },
  actions: { gap: 12 },
  hint: { fontSize: 13, lineHeight: 18, textAlign: 'center', paddingHorizontal: 8 },
  notice: { textAlign: 'center', fontSize: 14, backgroundColor: colors.surface, borderRadius: 14, padding: 14 },
  row: { flexDirection: 'row', gap: 12, marginTop: 8 },
  flex: { flex: 1 },
});
