# Arquitectura

## Por qué hay un puente a WhatsApp Web

WhatsApp no tiene una API pública para que otra app importe stickers **con sonido** (en
[WhatsApp/stickers#1163](https://github.com/WhatsApp/stickers/issues/1163) dijeron el
24/11/2026 que está "en el roadmap"). Desde el celular solo se puede entregar la imagen.

La única vía que funciona hoy es la de [WA-audio-stickers](https://github.com/vish-4-1/WA-audio-stickers-en):
dentro de WhatsApp Web se usan sus módulos internos para subir el audio y mandar el sticker.
Por eso el sistema tiene tres piezas:

```
 Teléfono (app)                    Cloudflare (relay)                Chrome (extensión)
 ─────────────                     ──────────────────                ─────────────────
 crea WebP + Ogg  ──cifrado──►  POST /rooms/:sala/stickers  ──WS aviso──►  descarga y descifra
 (Swift / Kotlin)                 guarda ≤ 15 min, se borra              panel en web.whatsapp.com
                                  al leerlo                              envía con sonido (wa.js)
```

- **Pegar en WhatsApp** (acción por defecto, la más rápida): copia el WebP y abre WhatsApp.
  Sale **sin sonido** hasta que WhatsApp abra la API.
- **Enviar con sonido**: la app lo sube al relay; la extensión lo muestra en WhatsApp Web y
  con un toque lo manda al chat abierto o a "Mensajes para mí" (desde ahí se marca como
  favorito y queda disponible en el teléfono).

Cuando WhatsApp publique la API, se agrega como otra acción en `StickerScreen` sin tocar
la creación: el formato de los archivos ya es el de WhatsApp.

## Formato de un sticker con sonido

Dos archivos en el mismo mensaje:

| Archivo | Formato | Límite |
| --- | --- | --- |
| Sticker | WebP animado 512×512, cuadros ≥ 8 ms, EXIF con el JSON de WhatsApp | 1.000.000 bytes |
| Sonido | Ogg/Opus mono 48 kHz (~32 kbps) | 1.000.000 bytes |

El EXIF es un bloque TIFF big-endian con un único tag `0x5741` ("WA") que contiene:

```json
{ "sticker-pack-id": "…", "sticker-pack-name": "…", "sticker-pack-publisher": "…",
  "emojis": ["🔊"], "sound-sha256": "<SHA-256 en base64 del .ogg>" }
```

### Gestión de metadatos en la app

`StickerMetadata` es el contrato común del formulario y los motores nativos. La validación
se repite en Swift y Kotlin: paquete/autor/ID hasta 128 unidades UTF-16, descripción hasta
250, hasta 3 emojis únicos (sin dividir familias ni banderas), correo válido y URLs HTTP(S).
La cantidad de emojis sigue la [guía de WhatsApp](https://github.com/WhatsApp/stickers/wiki/Tag-your-stickers-with-Emojis).
Los campos de contacto y accesibilidad están inspirados en el
[manifiesto oficial de paquetes](https://github.com/WhatsApp/stickers/blob/main/Android/app/src/main/assets/contents.json);
no existe garantía de que WhatsApp muestre esos campos al recibir un WebP suelto.

Además de los campos ya indicados, el JSON EXIF puede incluir un objeto propio:

```json
{
  "audio-stickers": {
    "accessibilityText": "Un gato que se ríe",
    "publisherEmail": "autor@example.com",
    "publisherWebsite": "https://example.com",
    "privacyPolicyWebsite": "https://example.com/privacidad",
    "licenseAgreementWebsite": "https://example.com/licencia"
  }
}
```

No se copian GPS, identificadores del dispositivo ni datos EXIF del archivo de origen.
`info.json` guarda los datos normalizados y las fechas `createdAt`/`updatedAt`; al listar se
lee el EXIF del archivo real, por lo que los stickers anteriores adquieren los campos nuevos
sin regenerar la imagen. El identificador se genera por paquete/autor si no se indica uno,
y se conserva al editar los datos de un paquete sin cambiar su nombre y autor.

`updateStickerMetadata` reemplaza únicamente el chunk `EXIF`, actualiza el flag de `VP8X`,
recalcula el tamaño RIFF y conserva los demás chunks (cuadros, animación, perfiles y XMP).
También conserva claves JSON desconocidas, recalcula `sound-sha256` desde el Ogg original
y verifica el límite de 1 MB antes de escribir. Ambos archivos se escriben de forma atómica
individual; si falla `info.json`, se restaura el WebP anterior. No es una transacción frente
a un cierre del proceso entre ambas escrituras; el EXIF del WebP es la fuente de los datos
embebidos al leer de nuevo.

`copyMetadata` y `shareMetadata` exportan la misma estructura de informe que la app muestra:
`schemaVersion`, `sticker` (fechas y datos técnicos de imagen/audio) y `exif` (JSON real).
La exportación excluye rutas privadas y la vinculación con el relay. `shareMetadata` crea un
archivo temporal `.json`; en Android solo se comparte mediante un `FileProvider` con permiso
de lectura. Los valores predeterminados viven en UserDefaults / preferencias privadas;
la descripción no se reutiliza entre stickers.

La cabecera cifrada también lleva `packId`, `packName`, `publisher`, `emojis` y
`accessibilityText`. La extensión los entrega a la preparación del mensaje en lugar de
sobrescribir los emojis con la etiqueta fija de sonido. La compatibilidad final depende
de los módulos internos de WhatsApp Web.

El vínculo real entre imagen y sonido está en el mensaje (`audioStickerMessage` →
`stickerMessage.audioMessage`), que arma `extension/src/wa.js`.

## Vinculación y cifrado

- La extensión genera una **sala** (128 bits) y una **clave AES-256** y las muestra en un QR:
  `audiostickers://pair?u=<relay>&r=<sala>&k=<clave>`. "Vincular otro teléfono" las rehace.
- La app guarda el QR en el Keychain (iOS) / preferencias privadas sin backup (Android).
- Sobre: `"STK1" | nonce(12) | AES-256-GCM(u32be largo | cabecera JSON | webp | ogg) | tag(16)`,
  con `"STK1"` como dato autenticado. El relay solo ve bytes opacos.
- El relay solo acepta stickers en salas que la extensión abrió en los últimos 30 días,
  guarda como máximo 5 por sala, los borra a los 15 minutos o al descargarlos, y limita
  el cuerpo a 2,2 MB.

## Motor nativo (`StickerKit`)

Mismo patrón que abc-mobile-app: TurboModule con spec en `app/src/native/NativeStickerKit.ts`.

| | iOS (Swift) | Android (Kotlin) |
| --- | --- | --- |
| Cuadros de video | `AVAssetImageGenerator` (tolerancia 0) | `MediaMetadataRetriever.getScaledFrameAtTime` |
| Foto | ImageIO (respeta EXIF) | `ImageDecoder` |
| WebP animado | libwebp `WebPAnimEncoder` + `WebPMux` (EXIF) | `Bitmap.compress(WEBP_LOSSY)` por cuadro + contenedor propio |
| Audio | `AVAssetReader` (mezcla a mono, 48 kHz) → `AVAudioConverter` Opus | `MediaCodec` decoder → re-muestreo → `MediaCodec` Opus |
| Ogg | propio (`OggOpus`) | propio (`OggOpus`, mismo algoritmo) |
| Elegir archivos | `PHPicker` / `UIDocumentPicker` | Photo Picker / `GetContent` |
| QR | VisionKit `DataScannerViewController` | Google Code Scanner (sin permiso de cámara) |

Se capturan los cuadros a 15 fps una sola vez y se prueba de mejor a peor
(15 fps q80 → … → 6 fps q25) hasta que el WebP entra en 1 MB. Una foto se guarda como
animación de un cuadro que dura lo que el sonido (todos los stickers con sonido reales
observados son animados).

## Licencias

- La extensión de referencia es **PolyForm Noncommercial**: no se copió su código. Se
  reimplementó el formato y el envío a partir de su documentación técnica. Si el uso es
  comercial, conviene revisarlo legalmente igual, porque `wa.js` usa los mismos módulos
  internos de WhatsApp Web.
- Usar módulos internos de WhatsApp Web no está permitido por sus términos y puede dejar de
  funcionar con cualquier actualización.
- Montserrat y Lato: OFL (`app/src/assets/licenses`). qrcode-generator: MIT. libwebp: BSD.
