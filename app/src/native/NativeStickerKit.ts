import type { CodegenTypes, TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

/**
 * Motor nativo de stickers con sonido: iOS en Swift (`ios/AudioStickers/StickerKit`),
 * Android en Kotlin (`android/app/src/main/java/com/audiostickers/stickerkit`).
 *
 * Un sticker con sonido de WhatsApp son dos archivos: un WebP animado (512×512, ≤ 1 MB)
 * que lleva en su EXIF el SHA-256 del audio, y el audio en Ogg/Opus mono 48 kHz.
 */

export type MediaKind = 'video' | 'image' | 'audio';

export type PickedMedia = {
  uri: string;
  /** 'video' | 'image' | 'audio' */
  kind: string;
  durationMs: number;
  width: number;
  height: number;
  hasAudio: boolean;
};

export type StickerMetadata = {
  /** Vacío = generar a partir del paquete y autor. */
  packId: string;
  packName: string;
  publisher: string;
  emojis: string[];
  accessibilityText: string;
  publisherEmail: string;
  publisherWebsite: string;
  privacyPolicyWebsite: string;
  licenseAgreementWebsite: string;
};

export type StickerRequest = {
  sourceUri: string;
  /** 'video' | 'image' */
  sourceKind: string;
  /** Tramo del video (en una imagen se ignora). */
  startMs: number;
  durationMs: number;
  /** '' = el audio del mismo video y tramo. */
  audioUri: string;
  audioStartMs: number;
  audioDurationMs: number;
  /** 'contain' (entra entero, con transparencia) | 'cover' (recorta al cuadrado) */
  fit: string;
  /** Encuadre sobre `fit` (src/framing.ts): zoom 1…4 y desplazamiento en lados del cuadrado. */
  zoom: number;
  offsetX: number;
  offsetY: number;
  packName: string;
  publisher: string;
  packId: string;
  emojis: string[];
  accessibilityText: string;
  publisherEmail: string;
  publisherWebsite: string;
  privacyPolicyWebsite: string;
  licenseAgreementWebsite: string;
};

export type Sticker = {
  id: string;
  /** file:// del WebP animado (lo que se pega o se envía). */
  webpUri: string;
  /** file:// de un WAV para escuchar el sonido dentro de la app. */
  previewAudioUri: string;
  webpBytes: number;
  oggBytes: number;
  audioMs: number;
  fps: number;
  quality: number;
  packName: string;
  publisher: string;
  createdAt: number;
  updatedAt: number;
  packId: string;
  emojis: string[];
  accessibilityText: string;
  publisherEmail: string;
  publisherWebsite: string;
  privacyPolicyWebsite: string;
  licenseAgreementWebsite: string;
  /** JSON leído del EXIF real del WebP. */
  metadataJson: string;
  soundSha256: string;
};

export type ProgressEvent = {
  /**
   * Creación: 'frames' | 'audio' | 'encode' | 'done'.
   * 'import': `pickMedia` ya tiene la elección del usuario y está trayendo el archivo
   * (copia local o descarga de iCloud).
   */
  stage: string;
  /** 0…1; en 'import', -1 mientras no se conoce el avance. */
  progress: number;
};

export interface Spec extends TurboModule {
  /** Abre el selector del sistema. null si se cancela. Tras elegir, emite `onProgress` con stage 'import'. */
  pickMedia(kind: string): Promise<PickedMedia | null>;
  /** Cuadro del video en `timeMs` como imagen temporal (file://). */
  frameAt(uri: string, timeMs: number): Promise<string>;

  requestMicrophone(): Promise<boolean>;
  startRecording(): Promise<void>;
  /** Detiene la grabación; null si no había ninguna. */
  stopRecording(): Promise<PickedMedia | null>;

  createSticker(request: StickerRequest): Promise<Sticker>;
  listStickers(): Promise<Sticker[]>;
  deleteSticker(id: string): Promise<void>;
  /** Reemplaza solo el EXIF; conserva imagen y audio sin recodificar. */
  updateStickerMetadata(id: string, metadata: StickerMetadata): Promise<Sticker>;
  copyMetadata(id: string): Promise<void>;
  /** Comparte un archivo .json con EXIF y ficha técnica, sin rutas privadas. */
  shareMetadata(id: string): Promise<void>;
  getMetadataDefaults(): Promise<string>;
  setMetadataDefaults(value: string): Promise<void>;

  playAudio(uri: string): void;
  stopAudio(): void;

  /** Copia el WebP al portapapeles para pegarlo en WhatsApp (sale sin sonido). */
  copySticker(id: string): Promise<void>;
  /** Abre WhatsApp; false si no está instalado. */
  openWhatsApp(): Promise<boolean>;
  shareSticker(id: string): Promise<void>;

  /** Escáner de QR del sistema. null si se cancela. */
  scanCode(): Promise<string | null>;
  getPairing(): Promise<string>;
  setPairing(value: string): Promise<void>;
  /** Cifra el sticker (AES-GCM con `key`) y lo sube al relay para la extensión. */
  sendToBrowser(id: string, relayUrl: string, room: string, key: string): Promise<void>;

  readonly onProgress: CodegenTypes.EventEmitter<ProgressEvent>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('StickerKit');
