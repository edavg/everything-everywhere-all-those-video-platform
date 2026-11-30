# Descargador web

Web para bajar videos de YouTube, TikTok, Instagram, Facebook y X (Twitter) en MP4, con recorte y tramo a elección. Next.js
16 con App Router: la página es un componente de servidor prerenderizado y solo el formulario
(`app/downloader.tsx`) corre en el cliente.

## Cómo funciona

1. Al pegar, `lib/platforms.ts` detecta la plataforma y muestra su logo. Acepta el texto que
   comparten las apps ("Mira este video… https://vm.tiktok.com/…").
2. `POST /api/info` trae título, duración, tamaño, miniatura y cuadros del video para el editor de recorte
   (`app/crop-editor.tsx`): proporciones 1:1, 9:16, 4:5, 16:9, libre u original; el área se
   mueve y redimensiona con mouse, toque o teclado (flechas mueven, Shift + flechas cambian el
   tamaño). Debajo, `app/time-range.tsx` elige el tramo: se arrastran los bordes para alargarlo o
   acortarlo (hasta 5 minutos) o el tramo entero para moverlo; con teclado, flechas (1 s), Shift
   o Re Pág/Av Pág (10 s). Muestra el cuadro de inicio y el de fin del tramo, y una tira de
   cuadros sobre el riel (`lib/frames.ts`). YouTube los publica (storyboards, uno cada ~5 s) y el
   navegador los carga directo de `i.ytimg.com`, sin costo. En las demás plataformas, el servidor
   baja una copia chica (≤360p, o ≤720p si no hay) y arma una hoja de hasta 60 cuadros con ffmpeg,
   solo para videos de hasta 10 minutos. Si falla, el tramo funciona igual, sin cuadros.
   Si el video es privado, en vivo, etc., avisa antes de descargar.
3. `POST /api/download` valida el enlace, el recorte (`lib/crop.ts`: fracciones 0–1 del cuadro,
   o una proporción centrada si la vista previa no cargó) y el tramo (`lib/time-range.ts`, en
   segundos enteros; null = video completo) y ejecuta `yt-dlp` y `ffmpeg` en `/tmp`. Con tramo,
   `yt-dlp --download-sections` pide solo esa parte, así un video de una hora no se baja entero
   (a cambio, esa etapa no informa porcentaje y la barra queda indeterminada).
4. La respuesta es un solo stream (ver `lib/protocol.ts`): eventos JSON por línea (etapa,
   porcentaje, título, error) y, al final, los bytes del video. El cliente lo arma en un Blob y
   lo guarda. No se usa almacenamiento intermedio.
5. Si el usuario cancela o cierra la pestaña, el servidor mata los procesos y borra `/tmp`.

Límites: tramos de hasta 5 minutos (`MAX_CLIP_SECONDS`) y 720p, para que bajar, recortar y
enviar quepa en los 300 s que permite Vercel Hobby y cada descarga gaste poco (ver "Costos").
Los videos más largos se aceptan, pero hay que elegir un tramo. Si la plataforma no informa la
duración (Instagram), no se muestra el tramo y se baja completo.

## Desarrollo

Requiere `yt-dlp` y `ffmpeg` en el PATH (`brew install yt-dlp ffmpeg`).

```bash
npm install
npm run dev        # http://localhost:3000
npm run lint && npm run typecheck
```

## Logo y vista previa al compartir

- `app/icon.svg` es el logo: un teléfono minimalista con flecha de descarga en fucsia. También
  aparece en la cabecera y como icono del navegador. `app/favicon.ico` y `app/apple-icon.png`
  son sus versiones para navegadores e iPhone.
- `app/layout.tsx` define título, descripción y metadatos Open Graph y X en español.
- `/opengraph-image` y `/twitter-image` generan tarjetas PNG de 1200 × 630 con el logo,
  el título en negrita y una descripción breve sobre fondo claro. El diseño compartido está
  en `lib/social-image.tsx`; usa el SVG y las fuentes Montserrat de `assets/fonts/` (con su
  licencia OFL) sin solicitudes externas.
- No se fija ningún dominio ni enlace canónico; Next.js resuelve las URL de las imágenes
  según el entorno de ejecución.

## Despliegue en Vercel

- **Root Directory:** `downloader-web`. El resto se detecta solo (Next.js).
- `npm run build` ejecuta primero `scripts/fetch-binaries.mjs`, que en Linux x64 baja `yt-dlp`
  y `ffmpeg` a `bin/` (versiones fijas, verificadas por SHA-256). `next.config.ts` los incluye
  en las funciones de `/api/info` y `/api/download`. Para actualizar yt-dlp, cambia la URL y el hash del script.
- **Riesgo conocido:** YouTube suele bloquear IPs de centros de datos ("Sign in to confirm
  you're not a bot"), aunque de forma intermitente: yt-dlp reintenta hasta 3 veces. Instagram/Facebook limitan a los visitantes sin sesión. La web lo muestra
  como "La plataforma bloqueó la descarga" o "solo se puede ver iniciando sesión". Con YouTube
  bloqueado, la vista previa muestra solo la miniatura (de `i.ytimg.com`, que no bloquea), sin
  título, duración ni tramo; la descarga vuelve a intentarlo desde cero. Si pasa
  seguido, la salida es pasar cookies o un proxy a yt-dlp, o alojar la API fuera de Vercel.
- El endpoint es público. Para que los bots no gasten tus minutos de función, `/api/info` y
  `/api/download` pasan por [BotID](https://vercel.com/docs/botid): `instrumentation-client.ts`
  marca las peticiones del navegador y `checkBotId()` rechaza las automatizadas con 403. En
  desarrollo no bloquea nada. Para más protección, activa *Deep Analysis* en Firewall → Configure
  (tiene costo por verificación).

## Costos

Casi todo el gasto en Vercel viene de cada descarga: el video entra y sale de la función
(transferencia) y ffmpeg lo recodifica al recortar (CPU). Lo que lo mantiene bajo:

- Tope de 720p y tramos de 5 minutos (de un video largo se baja solo el tramo).
- BotID en las rutas de la API (ver arriba).
- Los cuadros de YouTube no pasan por el servidor. En las demás plataformas, cada vista previa
  baja una copia chica del video (pocos MB; unos segundos de función más).
- La página y las imágenes para compartir son estáticas: se sirven desde la CDN sin ejecutar funciones.

En el panel de Vercel, pon un límite de gasto (*Settings → Billing → Spend Management*) para que
un pico de tráfico pause el proyecto en vez de cobrarte.
