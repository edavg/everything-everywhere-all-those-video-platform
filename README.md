# Audio Stickers

App para crear **stickers con sonido** de WhatsApp a partir de un video o una foto, con el
mismo sistema que ABC Empleos y ABC Color: React Native 0.88 (CLI, nueva arquitectura) con
el trabajo pesado en módulos nativos Swift y Kotlin.

Cómo funciona y por qué hay una extensión: [docs/arquitectura.md](docs/arquitectura.md).

| Carpeta | Qué es |
| --- | --- |
| `app/` | App iOS + Android. Motor nativo `StickerKit` en `ios/AudioStickers/StickerKit` y `android/…/stickerkit` |
| `extension/` | Extensión de Chrome para web.whatsapp.com: recibe el sticker y lo envía con sonido |
| `relay/` | Cloudflare Worker + Durable Object que pasa el sticker cifrado del teléfono a la extensión |
| `design/` | Ícono ilustrado actual y variantes anteriores |
| `downloader/` | CLI para descargar videos de TikTok, YouTube, Instagram y Facebook (`yt-dlp`) |
| `downloader-web/` | Web (Next.js, para Vercel) con la misma función: detecta la plataforma, editor de recorte y progreso |

## Estado

| Parte | Estado |
| --- | --- |
| Motor iOS (WebP + Opus + EXIF + cifrado) | Probado: arnés en macOS validado con `webpinfo`/`ffprobe`, y creación de punta a punta en el simulador |
| App iOS | Compila en Release para simulador e iPhone; actualización instalada con ícono y metadatos |
| Metadatos Android | Motor Kotlin compilado y probado en JVM: lectura/edición de EXIF, migración y validaciones |
| App Android | Código e ícono actualizados; compilación completa pendiente porque falta Android SDK |
| Relay | Pruebas de punta a punta contra `wrangler dev` |
| Extensión | Protocolo probado (abre el sobre que arma Swift). El envío por WhatsApp Web (`wa.js`) **no se probó** con una cuenta real |

## Metadatos

- Al crear: paquete, autor, hasta 3 emojis, descripción accesible, identificador de paquete,
  correo, sitio web y enlaces de privacidad y licencia.
- **Recordar datos del paquete** aplica esos valores a los próximos stickers; la descripción
  se completa en cada uno.
- Al abrir un sticker: editar o limpiar sus datos, consultar la ficha técnica y el EXIF real,
  copiar el JSON o exportarlo como archivo `.json` desde la hoja de compartir del sistema.
- La edición modifica el EXIF sin volver a comprimir imagen o sonido. Conserva el hash del
  audio, las claves desconocidas del JSON y los stickers creados por versiones anteriores.
- La biblioteca permite buscar por paquete, autor, descripción, identificador o emojis.
- La extensión recibe los emojis y la descripción elegidos. WhatsApp decide cuáles mostrar;
  los datos de contacto se conservan bajo `audio-stickers` dentro del EXIF y en el JSON.
- Ícono actual: `design/icon-illustrated-1024.png`, instalado en los recursos de iOS y Android.

## Requisitos

Igual que ABC Empleos: Node ≥ 22.11, Xcode + CocoaPods, Android Studio + JDK 17.

## App

```bash
cd app
npm install
cd ios && pod install && cd ..

npm start          # Metro (si 8081 está ocupado: npm start -- --port 8082)
npm run ios
npm run android

npm test -- --runInBand --watchman=false && npm run lint && npm run typecheck
```

- Mínimos: **iOS 17** y **Android 11** (API 30: codificador WebP con pérdida del sistema).
- ID de app provisorio: `com.audiostickers` (iOS y Android). Cambiarlo antes de publicar.
- Archivos nativos nuevos en iOS: `scripts/xcode-add-files.sh StickerKit <archivos…>`.
- Fuentes (Montserrat para títulos, Lato para texto): `npx react-native-asset` tras agregar
  archivos a `src/assets/fonts`.

### Pruebas del formato de metadatos (macOS)

```bash
cd app
xcrun swiftc ios/AudioStickers/StickerKit/WhatsAppFormat.swift tests/native/MetadataTests.swift -o /tmp/audio-sticker-metadata-tests
/tmp/audio-sticker-metadata-tests
```

Verifica lectura TIFF big/little endian, edición sin alterar cuadros, conservación de campos
ajenos y del hash de audio, migración, limpieza, entradas truncadas y límite de 1 MB.
El equivalente Kotlin está en `app/tests/native/MetadataTests.kt`; se puede compilar con
`WhatsAppFormat.kt`, Kotlin/JVM y una implementación de `org.json` en el classpath, sin emulador.

## Relay

```bash
cd relay
npm install
npm test             # levanta wrangler dev y prueba el flujo completo
npx wrangler deploy  # imprime la URL https://audio-stickers-relay.<subdominio>.workers.dev
```

## Extensión

1. Poner la URL del relay en `extension/src/config.js`.
2. `chrome://extensions` → Modo de desarrollador → **Cargar descomprimida** → carpeta `extension/`.
3. Abrir web.whatsapp.com → botón ✦ abajo a la derecha → escanear el QR desde la app
   (WhatsApp Web → Escanear código).

```bash
cd extension && npm test
```

## Descargar videos

Requiere `yt-dlp` y `ffmpeg` (`brew install yt-dlp ffmpeg`).

```bash
node downloader/download.mjs <url> [url...]          # guarda en ~/Downloads
node downloader/download.mjs --out ~/Movies <url>    # otra carpeta
node downloader/download.mjs --no-crop <url>         # sin recorte, encuadre original
node downloader/download.mjs --cookies-from-browser chrome <url>  # videos que piden iniciar sesión
```

Por defecto recorta el video a 1:1 tomando el cuadrado central (recodifica en H.264, el audio
se copia sin tocar). Acepta TikTok, YouTube, Instagram y Facebook. Descarga MP4 en H.264 + AAC (la mejor resolución disponible en ese
códec, hasta 1080p en YouTube) y, con un enlace de lista de YouTube, solo el video indicado.
