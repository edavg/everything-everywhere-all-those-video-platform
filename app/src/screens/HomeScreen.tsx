import { useFocusEffect } from '@react-navigation/native';
import React, { useCallback, useState } from 'react';
import { FlatList, Image, Pressable, StyleSheet, TextInput, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MagicButton, Sparkle } from '../components/Magic';
import { Body, Title } from '../components/Text';
import StickerKit, { type Sticker } from '../native/NativeStickerKit';
import type { ScreenProps } from '../navigation';
import { usePairing } from '../state/pairing';
import { matchesMetadata } from '../metadata';
import { colors, fonts } from '../theme';

const COLUMNS = 3;
const GAP = 12;
const PADDING = 20;

export function HomeScreen({ navigation }: ScreenProps<'Home'>) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const pairing = usePairing();
  const [stickers, setStickers] = useState<Sticker[] | null>(null);
  const [query, setQuery] = useState('');
  const filtered = (stickers ?? []).filter((sticker) => matchesMetadata(sticker, query));
  const cell = (width - PADDING * 2 - GAP * (COLUMNS - 1)) / COLUMNS;

  useFocusEffect(
    useCallback(() => {
      StickerKit.listStickers().then(setStickers, () => setStickers([]));
    }, []),
  );

  const header = (
    <View style={[styles.header, { paddingTop: insets.top + 16 }]}>
      <View style={styles.topRow}>
        <Title size="xl">Audio{'\n'}Stickers</Title>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={pairing ? 'WhatsApp Web vinculado' : 'Vincular WhatsApp Web'}
          onPress={() => navigation.navigate('Pair')}
          style={styles.chip}
        >
          <View style={[styles.dot, pairing ? styles.dotOn : null]} />
          <Body style={styles.chipText}>WhatsApp Web</Body>
        </Pressable>
      </View>
      <Body muted style={styles.lead}>
        Convertí un video o una foto en un sticker con sonido para WhatsApp.
      </Body>
      {!!stickers?.length && <TextInput value={query} onChangeText={setQuery} placeholder="Buscar paquete, autor, descripción o emoji"
        placeholderTextColor={colors.muted} accessibilityLabel="Buscar stickers por metadatos" clearButtonMode="while-editing" style={styles.search} />}
    </View>
  );

  return (
    <View style={styles.screen}>
      <FlatList
        data={filtered}
        keyboardShouldPersistTaps="handled"
        keyExtractor={(s) => s.id}
        numColumns={COLUMNS}
        columnWrapperStyle={styles.row}
        contentContainerStyle={{ paddingBottom: insets.bottom + 120 }}
        ListHeaderComponent={header}
        ListEmptyComponent={
          stickers ? (
            <View style={styles.empty}>
              <View style={styles.emptyArt}>
                <Sparkle size={44} color={colors.text} />
                <Sparkle size={18} color={colors.text} delay={400} style={styles.emptyS1} />
                <Sparkle size={14} color={colors.text} delay={900} style={styles.emptyS2} />
              </View>
              <Title size="m">{query.trim() ? 'Sin coincidencias' : 'Todavía no hay stickers'}</Title>
              <Body muted style={styles.emptyText}>
                {query.trim() ? 'Probá otro paquete, autor, descripción o emoji.' : 'Elegí un video corto o una foto, sumale un sonido y listo.'}
              </Body>
            </View>
          ) : undefined
        }
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={item.accessibilityText || [item.packName, item.publisher].filter(Boolean).join(' · ') || 'Abrir sticker'}
            onPress={() => navigation.navigate('Sticker', { sticker: item })}
            style={({ pressed }) => [styles.cell, { width: cell, height: cell }, pressed && styles.pressed]}
          >
            <Image source={{ uri: item.webpUri }} style={styles.thumb} resizeMode="contain" />
          </Pressable>
        )}
      />
      <View style={[styles.cta, { paddingBottom: insets.bottom + 16 }]}>
        <MagicButton title="Crear sticker" onPress={() => navigation.navigate('Create')} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: { paddingHorizontal: PADDING, paddingBottom: 24 },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  lead: { marginTop: 12, maxWidth: 320 },
  search: { marginTop: 20, minHeight: 52, borderRadius: 14, backgroundColor: colors.surface, paddingHorizontal: 16, fontFamily: fonts.body, fontSize: 15, color: colors.text },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 999,
    paddingHorizontal: 12,
    height: 36,
    marginTop: 4,
  },
  chipText: { fontFamily: fonts.bodyBold, fontSize: 13 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#C4C4C4' },
  dotOn: { backgroundColor: colors.fuchsia },
  row: { gap: GAP, paddingHorizontal: PADDING, marginBottom: GAP },
  cell: { borderRadius: 18, backgroundColor: colors.surface, padding: 8 },
  pressed: { opacity: 0.7 },
  thumb: { width: '100%', height: '100%' },
  empty: { alignItems: 'center', paddingHorizontal: 40, paddingTop: 40, gap: 8 },
  emptyArt: { width: 96, height: 96, alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  emptyS1: { position: 'absolute', top: 6, right: 10 },
  emptyS2: { position: 'absolute', bottom: 12, left: 12 },
  emptyText: { textAlign: 'center' },
  cta: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: PADDING,
    paddingTop: 16,
    backgroundColor: 'rgba(255,255,255,0.92)',
  },
});
