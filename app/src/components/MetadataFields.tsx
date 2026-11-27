import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View, type KeyboardTypeOptions } from 'react-native';
import type { StickerMetadata } from '../native/NativeStickerKit';
import { EMPTY_METADATA, EMOJI_SUGGESTIONS, metadataError, parseEmojis } from '../metadata';
import { colors, fonts } from '../theme';
import { Button } from './Controls';
import { Body, Label } from './Text';

export function MetadataFields({ value, onChange, onSaveDefaults, disabled = false }: {
  value: StickerMetadata;
  onChange: (value: StickerMetadata) => void;
  onSaveDefaults?: () => void;
  disabled?: boolean;
}) {
  const [advanced, setAdvanced] = useState(false);
  const [emojiText, setEmojiText] = useState(value.emojis.join(' '));
  useEffect(() => {
    setEmojiText((text) => parseEmojis(text).join(' ') === value.emojis.join(' ') ? text : value.emojis.join(' '));
  }, [value.emojis]);
  const error = metadataError(value);
  const field = (key: Exclude<keyof StickerMetadata, 'emojis'>, label: string, placeholder: string, maxLength: number, keyboardType?: KeyboardTypeOptions) => (
    <View style={styles.field} key={key}>
      <Label>{label}</Label>
      <TextInput
        value={value[key]}
        onChangeText={(text) => onChange({ ...value, [key]: text })}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        accessibilityLabel={label}
        maxLength={maxLength}
        keyboardType={keyboardType}
        autoCapitalize={keyboardType || key === 'packId' ? 'none' : 'sentences'}
        autoCorrect={!keyboardType && key !== 'packId'}
        multiline={key === 'accessibilityText'}
        editable={!disabled}
        style={[styles.input, key === 'accessibilityText' && styles.multiline]}
      />
    </View>
  );
  return (
    <View style={styles.form}>
      {field('packName', 'Nombre del paquete', 'Ej. Reacciones', 128)}
      {field('publisher', 'Autor', 'Tu nombre o marca', 128)}
      <View style={styles.field}>
        <Label>Emojis · hasta 3</Label>
        <TextInput
          value={emojiText}
          onChangeText={(text) => { setEmojiText(text); onChange({ ...value, emojis: parseEmojis(text) }); }}
          placeholder="🔊 😂 ❤️"
          placeholderTextColor={colors.muted}
          accessibilityLabel="Emojis separados por espacios"
          autoCorrect={false}
          editable={!disabled}
          maxLength={128}
          style={styles.input}
        />
        <View style={styles.emojis}>
          {EMOJI_SUGGESTIONS.map((emoji) => {
            const selected = value.emojis.includes(emoji);
            return (
              <Pressable key={emoji} accessibilityRole="checkbox" accessibilityLabel={emoji} accessibilityState={{ checked: selected, disabled: disabled || (!selected && value.emojis.length >= 3) }}
                disabled={disabled || (!selected && value.emojis.length >= 3)}
                onPress={() => onChange({ ...value, emojis: selected ? value.emojis.filter((e) => e !== emoji) : [...value.emojis, emoji] })}
                style={[styles.emoji, selected && styles.selected]}>
                <Body style={styles.emojiText}>{emoji}</Body>
              </Pressable>
            );
          })}
        </View>
        <Body muted style={styles.hint}>Elegí los que describan el sticker o escribilos separados por espacios.</Body>
      </View>
      {field('accessibilityText', 'Descripción accesible', 'Describí la imagen y lo que se escucha', 250)}
      <Button title={advanced ? 'Ocultar datos adicionales' : 'Datos adicionales del paquete'} kind="text" onPress={() => setAdvanced(!advanced)} />
      {advanced && (
        <View style={styles.form}>
          {field('packId', 'Identificador del paquete', 'Automático según el nombre y el autor', 128)}
          <Body muted style={styles.hint}>Usá el mismo identificador para agrupar stickers de un paquete.</Body>
          {field('publisherEmail', 'Correo del autor', 'nombre@ejemplo.com', 254, 'email-address')}
          {field('publisherWebsite', 'Sitio del autor', 'https://ejemplo.com', 2048, 'url')}
          {field('privacyPolicyWebsite', 'Política de privacidad', 'https://ejemplo.com/privacidad', 2048, 'url')}
          {field('licenseAgreementWebsite', 'Licencia', 'https://ejemplo.com/licencia', 2048, 'url')}
          <Body muted style={styles.hint}>Estos datos viajan dentro del archivo y del JSON. La app de destino decide cuáles mostrar.</Body>
        </View>
      )}
      {error && <Body style={styles.error} accessibilityLiveRegion="polite">{error}</Body>}
      {onSaveDefaults && <Button title="Recordar datos del paquete" onPress={onSaveDefaults} disabled={disabled || !!error} />}
      <Button title="Limpiar datos" kind="text" disabled={disabled} onPress={() => onChange({ ...EMPTY_METADATA, emojis: [] })} />
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: 16 },
  field: { gap: 8 },
  input: { minHeight: 52, borderRadius: 14, backgroundColor: colors.surface, paddingHorizontal: 16, paddingVertical: 14, fontFamily: fonts.body, fontSize: 16, color: colors.text },
  multiline: { minHeight: 90, textAlignVertical: 'top' },
  emojis: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  emoji: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 12, borderWidth: 1, borderColor: colors.line },
  selected: { borderColor: colors.text, backgroundColor: colors.surface },
  emojiText: { fontSize: 22, lineHeight: 28 },
  hint: { fontSize: 13, lineHeight: 18 },
  error: { color: colors.danger, fontSize: 14 },
});
