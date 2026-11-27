// Descarga en bin/ los binarios Linux x64 que la función de Vercel ejecuta (yt-dlp y ffmpeg).
// Versiones fijas y verificadas por SHA-256. Fuera de Linux x64 (desarrollo en macOS) no hace
// nada: la app usa yt-dlp y ffmpeg del PATH.

import { createHash } from 'node:crypto';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';

const BINARIES = [
  {
    name: 'yt-dlp',
    url: 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.11.23/yt-dlp_linux',
    sha256: '249ddb058234276bc449b9cd9492aad9f133bda5923c61a9e39983ae114ef17d',
  },
  {
    name: 'ffmpeg',
    url: 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/ffmpeg-linux-x64.gz',
    sha256: 'bfe8a8fc511530457b528c48d77b5737527b504a3797a9bc4866aeca69c2dffa',
    gzip: true,
  },
];

if (process.platform !== 'linux' || process.arch !== 'x64') {
  console.log('[binarios] No es Linux x64: se usarán yt-dlp y ffmpeg del PATH.');
  process.exit(0);
}

const dir = new URL('../bin/', import.meta.url);
await mkdir(dir, { recursive: true });

for (const { name, url, sha256, gzip } of BINARIES) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`[binarios] ${name}: HTTP ${res.status} al descargar ${url}`);
  const data = Buffer.from(await res.arrayBuffer());
  const actual = createHash('sha256').update(data).digest('hex');
  if (actual !== sha256) throw new Error(`[binarios] ${name}: SHA-256 ${actual}, se esperaba ${sha256}`);
  const target = new URL(name, dir);
  await writeFile(target, gzip ? gunzipSync(data) : data);
  await chmod(target, 0o755);
  console.log(`[binarios] ${name} listo`);
}
