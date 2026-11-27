# Descargador web

Web para bajar videos de YouTube, TikTok, Instagram, Facebook y X (Twitter) en MP4, con recorte a elección. Next.js
16 con App Router: la página es un componente de servidor prerenderizado y solo el formulario
(`app/downloader.tsx`) corre en el cliente.

## Cómo funciona

1. Al pegar, `lib/platforms.ts` detecta la plataforma y muestra su logo. Acepta el texto que
   comparten las apps ("Mira este video… https://vm.tiktok.com/…").
2. `POST /api/info` trae título, duración, tamaño y miniatura para el editor de recorte
   (`app/crop-editor.tsx`): proporciones 1:1, 9:16, 4:5, 16:9, libre u original; el área se
   mueve y redimensiona con mouse, toque o teclado (flechas mueven, Shift + flechas cambian el
   tamaño). Si el video es privado, muy largo, etc., avisa antes de descargar.
3. `POST /api/download` valida el enlace y el recorte (`lib/crop.ts`: fracciones 0–1 del cuadro,
   o una proporción centrada si la vista previa no cargó) y ejecuta `yt-dlp` y `ffmpeg` en `/tmp`.
4. La respuesta es un solo stream (ver `lib/protocol.ts`): eventos JSON por línea (etapa,
   porcentaje, título, error) y, al final, los bytes del video. El cliente lo arma en un Blob y
   lo guarda. No se usa almacenamiento intermedio.
5. Si el usuario cancela o cierra la pestaña, el servidor mata los procesos y borra `/tmp`.

Límites: videos de hasta 5 minutos (`MAX_VIDEO_SECONDS`) y 1080p, para que bajar, recortar y
enviar quepa en los 300 s que permite Vercel Hobby.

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
  you're not a bot") e Instagram/Facebook limitan a los visitantes sin sesión. La web lo muestra
  como "La plataforma bloqueó la descarga" o "solo se puede ver iniciando sesión". Si pasa
  seguido, la salida es pasar cookies o un proxy a yt-dlp, o alojar la API fuera de Vercel.
- El endpoint es público: cualquiera con la URL puede usarlo y consumir tus minutos de función.
