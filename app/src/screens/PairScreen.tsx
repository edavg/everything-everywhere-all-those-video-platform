import React, { useState } from 'react';
import { Alert, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '../components/Controls';
import { MagicButton } from '../components/Magic';
import { Body, Title } from '../components/Text';
import StickerKit from '../native/NativeStickerKit';
import type { ScreenProps } from '../navigation';
import { clearPairing, savePairing, usePairing } from '../state/pairing';
import { colors, fonts } from '../theme';

const STEPS = [
  'En la computadora, instalá la extensión “Stickers con sonido” en Chrome.',
  'Abrí web.whatsapp.com y tocá el botón ✦ de abajo a la derecha.',
  'Escaneá el código que aparece.',
];

export function PairScreen({ navigation }: ScreenProps<'Pair'>) {
  const insets = useSafeAreaInsets();
  const pairing = usePairing();
  const [scanning, setScanning] = useState(false);

  const scan = async () => {
    setScanning(true);
    try {
      const value = await StickerKit.scanCode();
      if (!value) return;
      if (await savePairing(value)) navigation.goBack();
      else Alert.alert('Código desconocido', 'Escaneá el código que muestra la extensión en WhatsApp Web.');
    } catch (e) {
      Alert.alert('No se pudo escanear', String((e as Error).message));
    } finally {
      setScanning(false);
    }
  };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}>
      <Title>WhatsApp Web</Title>
      <Body muted>
        Para que el sticker llegue con sonido, la app lo manda a WhatsApp Web en tu computadora y se envía desde ahí.
        Viaja cifrado de punta a punta.
      </Body>

      {pairing ? (
        <View style={styles.paired}>
          <View style={styles.dot} />
          <Body bold>Vinculado</Body>
        </View>
      ) : (
        <View style={styles.steps}>
          {STEPS.map((step, i) => (
            <View key={i} style={styles.step}>
              <Body style={styles.number}>{i + 1}</Body>
              <Body style={styles.flex}>{step}</Body>
            </View>
          ))}
        </View>
      )}

      <MagicButton title={pairing ? 'Vincular otra computadora' : 'Escanear código'} onPress={scan} busy={scanning} />
      {pairing && <Button title="Desvincular" kind="text" onPress={() => clearPairing()} />}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 20, gap: 16 },
  steps: { gap: 14, marginVertical: 8 },
  step: { flexDirection: 'row', gap: 14, alignItems: 'flex-start' },
  number: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.text,
    color: '#fff',
    textAlign: 'center',
    lineHeight: 28,
    fontFamily: fonts.label,
    overflow: 'hidden',
  },
  flex: { flex: 1 },
  paired: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 16,
    borderRadius: 16,
    backgroundColor: colors.surface,
    marginVertical: 8,
  },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.fuchsia },
});
