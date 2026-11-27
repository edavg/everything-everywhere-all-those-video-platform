import type { Sticker, StickerMetadata } from './native/NativeStickerKit';

export const EMPTY_METADATA: StickerMetadata = {
  packId: '', packName: '', publisher: '', emojis: ['🔊'], accessibilityText: '',
  publisherEmail: '', publisherWebsite: '', privacyPolicyWebsite: '', licenseAgreementWebsite: '',
};

export const EMOJI_SUGGESTIONS = ['🔊', '😂', '🤣', '😍', '❤️', '😎', '😭', '😡', '👋', '🎉', '🔥', '👏'];

export function metadataFrom(value: Partial<StickerMetadata>): StickerMetadata {
  const result = { ...EMPTY_METADATA };
  for (const key of Object.keys(EMPTY_METADATA) as (keyof StickerMetadata)[]) {
    if (key === 'emojis') continue;
    if (typeof value[key] === 'string') result[key] = value[key];
  }
  result.emojis = Array.isArray(value.emojis) ? [...value.emojis] : ['🔊'];
  return result;
}

/** No separa por puntos de código: preserva familias, banderas y tonos de piel. */
export function parseEmojis(text: string): string[] {
  return [...new Set(text.trim().split(/[\s,]+/u).filter(Boolean))];
}

export function metadataError(value: StickerMetadata): string | null {
  if (value.packName.trim().length > 128 || value.publisher.trim().length > 128) return 'El paquete y el autor admiten hasta 128 caracteres.';
  if (value.packId.trim().length > 128) return 'El identificador admite hasta 128 caracteres.';
  if (value.accessibilityText.trim().length > 250) return 'La descripción admite hasta 250 caracteres.';
  if (value.emojis.length > 3) return 'Elegí hasta 3 emojis, separados por espacios.';
  if (value.emojis.some((emoji) => emoji.length > 32 || !/\p{Extended_Pictographic}|\p{Regional_Indicator}|[0-9#*]\uFE0F?\u20E3/u.test(emoji) || /\p{L}/u.test(emoji))) {
    return 'Usá emojis como etiquetas, separados por espacios.';
  }
  if (value.publisherEmail.trim() && (value.publisherEmail.trim().length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.publisherEmail.trim()))) return 'Revisá el correo del autor.';
  for (const [key, label] of [
    ['publisherWebsite', 'sitio del autor'], ['privacyPolicyWebsite', 'enlace de privacidad'], ['licenseAgreementWebsite', 'enlace de licencia'],
  ] as const) {
    const url = value[key].trim();
    if (url && (url.length > 2048 || !/^https?:\/\/[^\s/?#]+(?:[/?#][^\s]*)?$/i.test(url))) return `El ${label} debe ser una dirección completa con https:// o http://.`;
  }
  return null;
}

export function prepareMetadata(value: StickerMetadata): StickerMetadata {
  const result = metadataFrom(value);
  for (const key of Object.keys(result) as (keyof StickerMetadata)[]) {
    if (key !== 'emojis') result[key] = result[key].trim();
  }
  result.emojis = [...new Set(result.emojis.map((s) => s.trim()).filter(Boolean))];
  return result;
}

export function metadataReport(sticker: Sticker): string {
  let exif: unknown;
  try { exif = JSON.parse(sticker.metadataJson); } catch { exif = {}; }
  return JSON.stringify({
    schemaVersion: 1,
    sticker: {
      id: sticker.id, createdAt: new Date(sticker.createdAt).toISOString(),
      updatedAt: new Date(sticker.updatedAt || sticker.createdAt).toISOString(),
      image: { format: 'image/webp', width: 512, height: 512, bytes: sticker.webpBytes, fps: sticker.fps, quality: sticker.quality },
      audio: { format: 'audio/ogg; codecs=opus', bytes: sticker.oggBytes, durationMs: sticker.audioMs, sampleRate: 48000, channels: 1, sha256: sticker.soundSha256 },
    },
    exif,
  }, null, 2);
}

export function matchesMetadata(sticker: Sticker, query: string): boolean {
  const normalize = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase();
  const text = normalize([sticker.packName, sticker.publisher, sticker.packId, sticker.accessibilityText, ...(sticker.emojis ?? [])].join(' '));
  return normalize(query).trim().split(/\s+/).every((term) => text.includes(term));
}
