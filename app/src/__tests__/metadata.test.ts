import { EMPTY_METADATA, matchesMetadata, metadataError, metadataFrom, metadataReport, parseEmojis, prepareMetadata } from '../metadata';
import type { Sticker } from '../native/NativeStickerKit';

const sticker: Sticker = {
  ...EMPTY_METADATA,
  id: 'test', packId: 'pack-1', packName: 'Reacción', publisher: 'Eduardo', emojis: ['😂', '🔊'],
  accessibilityText: 'Un gato que se ríe', webpUri: 'file:///private/sticker.webp', previewAudioUri: 'file:///private/preview.wav',
  webpBytes: 1500, oggBytes: 2000, audioMs: 3000, fps: 15, quality: 80,
  createdAt: 1700000000000, updatedAt: 1700000001000, soundSha256: 'hash',
  metadataJson: '{"sticker-pack-id":"pack-1","emojis":["😂","🔊"],"sound-sha256":"hash"}',
};

test('conserva emojis compuestos y elimina duplicados sin romper familias o banderas', () => {
  expect(parseEmojis(' 👨‍👩‍👧‍👦, 🇵🇾 👨‍👩‍👧‍👦 👍🏽 ')).toEqual(['👨‍👩‍👧‍👦', '🇵🇾', '👍🏽']);
  expect(metadataError({ ...EMPTY_METADATA, emojis: ['👨‍👩‍👧‍👦', '🇵🇾', '👍🏽'] })).toBeNull();
  expect(metadataError({ ...EMPTY_METADATA, emojis: ['1️⃣'] })).toBeNull();
});

test('limita etiquetas a tres emojis y rechaza texto o valores desmedidos', () => {
  expect(metadataError({ ...EMPTY_METADATA, emojis: ['😂', '🔊', '❤️', '🔥'] })).toContain('3 emojis');
  expect(metadataError({ ...EMPTY_METADATA, emojis: ['hola'] })).toContain('Usá emojis');
  expect(metadataError({ ...EMPTY_METADATA, emojis: ['привет😂'] })).toContain('Usá emojis');
  expect(metadataError({ ...EMPTY_METADATA, packName: 'a'.repeat(129) })).toContain('128');
  expect(metadataError({ ...EMPTY_METADATA, accessibilityText: 'a'.repeat(251) })).toContain('250');
});

test('valida contactos y permite campos opcionales vacíos', () => {
  expect(metadataError(EMPTY_METADATA)).toBeNull();
  expect(metadataError({ ...EMPTY_METADATA, publisherEmail: 'mal@' })).toContain('correo');
  expect(metadataError({ ...EMPTY_METADATA, publisherWebsite: 'file:///private/example' })).toContain('https://');
  expect(metadataError({ ...EMPTY_METADATA, privacyPolicyWebsite: 'ejemplo.com' })).toContain('https://');
  expect(metadataError({ ...EMPTY_METADATA, publisherWebsite: 'https://ejemplo.com/a?b=c', publisherEmail: 'autor@ejemplo.com' })).toBeNull();
});

test('normaliza los datos y permite vaciar todos los campos editables', () => {
  expect(prepareMetadata({ ...EMPTY_METADATA, publisher: ' Autor ', emojis: ['🔊', ' 🔊 ', ''] })).toEqual({ ...EMPTY_METADATA, publisher: 'Autor' });
  expect(metadataFrom({ packName: 'Anterior' })).toEqual({ ...EMPTY_METADATA, packName: 'Anterior' });
  expect(metadataFrom({ emojis: [] }).emojis).toEqual([]);
  const copy = metadataFrom(EMPTY_METADATA);
  copy.emojis.push('😂');
  expect(EMPTY_METADATA.emojis).toEqual(['🔊']);
});

test('busca sin distinguir acentos y combina paquete, autor, descripción y emojis', () => {
  expect(matchesMetadata(sticker, 'reaccion EDUARDO 😂')).toBe(true);
  expect(matchesMetadata(sticker, 'gato rie')).toBe(true);
  expect(matchesMetadata(sticker, 'pack-1')).toBe(true);
  expect(matchesMetadata(sticker, 'perro')).toBe(false);
  expect(matchesMetadata(sticker, '  ')).toBe(true);
});

test('exporta el EXIF real y la ficha técnica sin rutas del teléfono', () => {
  const report = metadataReport(sticker);
  const json = JSON.parse(report);
  expect(json.exif).toEqual(JSON.parse(sticker.metadataJson));
  expect(json.sticker.audio.sha256).toBe('hash');
  expect(json.sticker.image.bytes).toBe(1500);
  expect(report).not.toContain('file:///');
  expect(report).not.toContain('previewAudioUri');
  expect(json.sticker.updatedAt).toBe(new Date(sticker.updatedAt).toISOString());
});
