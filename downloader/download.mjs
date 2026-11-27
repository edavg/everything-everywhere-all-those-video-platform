#!/usr/bin/env node
// Descarga videos de TikTok, YouTube, Instagram y Facebook con yt-dlp y los recorta a 1:1 al centro con ffmpeg.
// Uso: node downloader/download.mjs [--out <carpeta>] [--no-crop] [--cookies-from-browser <navegador>] <url> [url...]

import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, parse, resolve } from 'node:path';

// Plataforma → dominios aceptados (incluye subdominios: www., m., vm., music., …).
const PLATFORMS = {
  TikTok: ['tiktok.com'],
  YouTube: ['youtube.com', 'youtu.be'],
  Instagram: ['instagram.com', 'instagr.am'],
  Facebook: ['facebook.com', 'fb.watch', 'fb.com'],
};

const USAGE = `Uso: node downloader/download.mjs [--out <carpeta>] [--no-crop] [--cookies-from-browser <navegador>] <url> [url...]

Plataformas: ${Object.keys(PLATFORMS).join(', ')}
Por defecto guarda en ~/Downloads y recorta el video a 1:1 al centro.
  -o, --out <carpeta>  Guardar en otra carpeta
  --no-crop            Conservar el encuadre original
  --cookies-from-browser <navegador>
                       Usar la sesión de chrome, safari, firefox, brave, edge…
                       (videos con restricción de edad o que piden iniciar sesión)`;

function platformOf(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase();
  for (const [name, domains] of Object.entries(PLATFORMS)) {
    if (domains.some(d => host === d || host.endsWith(`.${d}`))) return name;
  }
  return null;
}

function parseArgs(argv) {
  let out = join(homedir(), 'Downloads');
  let crop = true;
  let browser = null;
  const urls = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      console.log(USAGE);
      process.exit(0);
    } else if (arg === '-o' || arg === '--out') {
      if (!argv[i + 1]) fail('Falta la carpeta después de --out');
      out = resolve(argv[++i]);
    } else if (arg === '--no-crop') {
      crop = false;
    } else if (arg === '--cookies-from-browser') {
      if (!argv[i + 1]) fail('Falta el navegador después de --cookies-from-browser');
      browser = argv[++i];
    } else if (arg.startsWith('-')) {
      fail(`Opción desconocida: ${arg}`);
    } else {
      urls.push(arg);
    }
  }
  if (urls.length === 0) fail('Falta al menos una URL');
  const unsupported = urls.filter(u => !platformOf(u));
  if (unsupported.length) fail(`URL no soportada:\n  ${unsupported.join('\n  ')}`);
  return { out, crop, browser, urls };
}

function fail(message) {
  console.error(`${message}\n\n${USAGE}`);
  process.exit(2);
}

// Ejecuta un comando sin shell; resuelve con el código de salida.
function run(cmd, args) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(cmd, args, { stdio: 'inherit' });
    child.on('error', err => {
      if (err.code === 'ENOENT') err.message = `No se encontró ${cmd}. Instálalo con: brew install ${cmd}`;
      reject(err);
    });
    child.on('close', code => resolvePromise(code ?? 1));
  });
}

// Recorta al cuadrado más grande centrado (lado par, requisito de H.264) y reemplaza el archivo.
async function cropSquare(file) {
  const { dir, name, ext } = parse(file);
  const tmp = join(dir, `${name}.recorte-tmp${ext}`);
  const code = await run('ffmpeg', [
    '-v', 'error', '-y',
    '-i', file,
    '-vf', 'crop=trunc(min(iw\\,ih)/2)*2:trunc(min(iw\\,ih)/2)*2,setsar=1',
    '-c:v', 'libx264', '-crf', '18', '-preset', 'medium', '-pix_fmt', 'yuv420p',
    '-c:a', 'copy',
    '-movflags', '+faststart',
    tmp,
  ]);
  if (code !== 0) {
    await rm(tmp, { force: true });
    return false;
  }
  await rename(tmp, file);
  return true;
}

// TikTok rechaza la página con 403 de forma intermitente; reintentar suele bastar.
const ATTEMPTS = 3;

async function download(url, out, list, browser) {
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    if (attempt > 1) {
      console.error(`Reintentando (${attempt}/${ATTEMPTS})…`);
      await new Promise(r => setTimeout(r, 2000 * attempt));
    }
    const code = await run('yt-dlp', [
      '--no-playlist',
      // Con la huella de Safari, TikTok responde 403 con mucha menos frecuencia.
      '--impersonate', 'safari',
      // H.264 + AAC primero: se reproduce en QuickTime, WhatsApp y teléfonos sin recodificar.
      '-S', 'vcodec:h264,res,acodec:aac',
      '--merge-output-format', 'mp4',
      '-P', out,
      '-o', '%(title).80B [%(id)s].%(ext)s',
      '--print-to-file', 'after_move:filepath', list,
      ...(browser ? ['--cookies-from-browser', browser] : []),
      '--',
      url,
    ]);
    if (code === 0) return true;
  }
  return false;
}

async function main() {
  const { out, crop, browser, urls } = parseArgs(process.argv.slice(2));
  // yt-dlp anota aquí la ruta final de cada video descargado.
  const work = await mkdtemp(join(tmpdir(), 'video-dl-'));
  const list = join(work, 'archivos.txt');
  try {
    let failed = false;
    for (const url of urls) {
      if (!(await download(url, out, list, browser))) {
        console.error(`No se pudo descargar: ${url}`);
        failed = true;
      }
    }
    const files = (await readFile(list, 'utf8').catch(() => '')).split('\n').filter(Boolean);

    if (crop) {
      for (const file of files) {
        console.log(`[recorte] 1:1 centrado: ${file}`);
        if (!(await cropSquare(file))) {
          console.error(`[recorte] Falló; se conserva el original: ${file}`);
          failed = true;
        }
      }
    }
    if (files.length) console.log(`\nListo:\n  ${files.join('\n  ')}`);
    process.exitCode = failed ? 1 : 0;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

main().catch(err => {
  console.error(err.message);
  process.exit(1);
});
