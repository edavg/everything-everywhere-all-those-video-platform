// Ejecuta yt-dlp y ffmpeg. Solo para el servidor (rutas /api/info y /api/download).

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { CropSpec } from "@/lib/crop";
import type { FrameStrip } from "@/lib/frames";
import type { ErrorCode } from "@/lib/protocol";
import type { TimeRange } from "@/lib/time-range";

// En Vercel: binarios Linux que scripts/fetch-binaries.mjs deja en bin/.
// En desarrollo: los del PATH (brew install yt-dlp ffmpeg).
function bundled(name: string): string | null {
  const path = join(process.cwd(), "bin", name);
  return existsSync(path) ? path : null;
}
const BUNDLED_FFMPEG = bundled("ffmpeg");
const YT_DLP = bundled("yt-dlp") ?? "yt-dlp";
const FFMPEG = BUNDLED_FFMPEG ?? "ffmpeg";

const YT_DLP_ARGS = [
  "--ignore-config",
  "--no-cache-dir",
  "--no-playlist",
  "--no-warnings",
  // Con la huella de Safari, TikTok responde 403 con mucha menos frecuencia.
  "--impersonate", "safari",
  // YouTube exige resolver un desafío JS; en Vercel no hay deno, pero sí este Node.
  "--js-runtimes", `node:${process.execPath}`,
  ...(BUNDLED_FFMPEG ? ["--ffmpeg-location", BUNDLED_FFMPEG] : []),
  // H.264 + AAC primero (se reproduce en todos lados); hasta 720p: la mitad de bytes y de CPU que
  // 1080p, que es lo que Vercel cobra (transferencia y tiempo de función).
  "-S", "vcodec:h264,res:720,acodec:aac",
  "--merge-output-format", "mp4",
];

const ATTEMPTS = 3;

export class MediaError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, detail?: string) {
    super(detail ?? code);
    this.code = code;
  }
}

// El orden importa: el aviso de bot de YouTube menciona "cookies", y no es un video que pida sesión.
const ERROR_RULES: [RegExp, ErrorCode][] = [
  [/not a bot|sign in to confirm|HTTP Error (403|429)|too many requests|rate.?limit/i, "blocked"],
  [/private/i, "private"],
  [/confirm your age|age.?restricted|inappropriate for some users/i, "age_restricted"],
  [/log ?in|registered users|cookies/i, "login_required"],
  // X: el tweet existe pero no tiene video.
  [/no video could be found/i, "not_a_video"],
  [/unavailable|not available|removed|deleted|does not exist|no video found|HTTP Error 404/i, "unavailable"],
  [/unsupported url/i, "unsupported"],
];

function classify(stderr: string): ErrorCode {
  return ERROR_RULES.find(([pattern]) => pattern.test(stderr))?.[1] ?? "failed";
}

type RunResult = { code: number; stdout: string; stderr: string };

// Ejecuta sin shell. Con `onLine` entrega cada línea de stdout y stderr en vez de acumular stdout.
function run(
  cmd: string,
  args: string[],
  signal: AbortSignal,
  onLine?: (line: string) => void,
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { signal, killSignal: "SIGKILL", stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const splitter = () => {
      let buffer = "";
      return (chunk: string) => {
        buffer += chunk;
        let index;
        while ((index = buffer.indexOf("\n")) >= 0) {
          onLine?.(buffer.slice(0, index).trimEnd());
          buffer = buffer.slice(index + 1);
        }
      };
    };
    const outLines = splitter();
    const errLines = splitter();
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      if (onLine) outLines(chunk);
      else stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-20_000);
      if (onLine) errLines(chunk);
    });
    child.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") reject(new MediaError("failed", `No se encontró ${cmd}`));
      else reject(err);
    });
    child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

// El aviso de bot de YouTube no cambia al reintentar desde la misma IP: reintentarlo solo gasta minutos de función.
const PERSISTENT_BLOCK = /not a bot|sign in to confirm/i;

// TikTok rechaza con 403 de forma intermitente: reintentar los errores que pueden ser pasajeros.
async function withRetries(signal: AbortSignal, attempt: () => Promise<RunResult>): Promise<RunResult> {
  let result: RunResult | undefined;
  for (let i = 1; i <= ATTEMPTS; i++) {
    if (i > 1) await sleep(1500 * i, undefined, { signal });
    result = await attempt();
    if (result.code === 0) return result;
    const code = classify(result.stderr);
    console.error(`[yt-dlp] intento ${i}/${ATTEMPTS} (${code}):`, result.stderr.trim().split("\n").slice(-3).join("\n"));
    const transient = code === "failed" || (code === "blocked" && !PERSISTENT_BLOCK.test(result.stderr));
    if (!transient) break;
  }
  throw new MediaError(classify(result!.stderr), result!.stderr);
}

export type VideoInfo = {
  id: string;
  title: string;
  duration: number | null;
  isLive: boolean;
  width: number | null;
  height: number | null;
  /** URLs de miniaturas, la mejor primero. */
  thumbnails: string[];
  /** Formatos que se van a bajar (video + audio por separado en YouTube) con su tamaño estimado. */
  formats: { id: string; size: number }[];
  /** Cuadros que publica la plataforma (YouTube); null si no hay. */
  storyboard: FrameStrip | null;
  /** Salida de `yt-dlp -J`, para que la descarga no vuelva a extraer la página. */
  json: string;
};

type RawFormat = { format_id?: string; filesize?: number | null; filesize_approx?: number | null };
type RawStoryboard = {
  format_id?: string;
  width?: number;
  height?: number;
  rows?: number;
  columns?: number;
  fps?: number;
  fragments?: { url?: string }[];
};
type RawInfo = RawFormat & {
  _type?: string;
  id?: string;
  title?: string;
  duration?: number;
  is_live?: boolean;
  width?: number;
  height?: number;
  thumbnail?: string;
  thumbnails?: { url?: string }[];
  requested_formats?: RawFormat[];
  formats?: RawStoryboard[];
};

const positive = (n: unknown) => (typeof n === "number" && n > 0 ? n : null);

// yt-dlp lista los storyboards de YouTube como formatos "sb0", "sb1"…: se usa el de cuadros más grandes.
function storyboard(raw: RawInfo, duration: number | null): FrameStrip | null {
  const best = (raw.formats ?? [])
    .filter((f) => f.format_id?.startsWith("sb"))
    .sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0];
  if (!best || !duration) return null;
  const [width, height, rows, columns, fps] = [best.width, best.height, best.rows, best.columns, best.fps].map(positive);
  const sheets = (best.fragments ?? []).map((f) => f.url).filter((u): u is string => !!u?.startsWith("https://"));
  if (!width || !height || !rows || !columns || !fps || !sheets.length) return null;
  const count = Math.min(sheets.length * rows * columns, Math.ceil(duration * fps));
  return { interval: 1 / fps, count, width, height, columns, rows, sheets };
}

export async function fetchInfo(url: string, signal: AbortSignal): Promise<VideoInfo> {
  const { stdout } = await withRetries(signal, () => run(YT_DLP, [...YT_DLP_ARGS, "-J", "--", url], signal));
  const raw = JSON.parse(stdout) as RawInfo;
  if (raw._type === "playlist" || !raw.id) throw new MediaError("not_a_video");
  const duration = positive(raw.duration);

  const thumbnails = [raw.thumbnail, ...(raw.thumbnails ?? []).map((t) => t.url).reverse()].filter(
    (u, i, all): u is string => typeof u === "string" && u.startsWith("https://") && all.indexOf(u) === i,
  );
  return {
    id: raw.id,
    title: raw.title || raw.id,
    duration,
    isLive: raw.is_live === true,
    width: positive(raw.width),
    height: positive(raw.height),
    thumbnails,
    formats: (raw.requested_formats ?? [raw]).map((f) => ({
      id: String(f.format_id),
      size: f.filesize ?? f.filesize_approx ?? 0,
    })),
    storyboard: storyboard(raw, duration),
    json: stdout,
  };
}

// Formatos que cualquier navegador muestra (las portadas de TikTok a veces vienen en HEIC).
const BROWSER_IMAGES = /^image\/(jpeg|png|webp|gif|avif)/;

/** Baja una miniatura y la devuelve como data URL; null si ninguna sirve. */
export async function thumbnailDataUrl(urls: string[], signal: AbortSignal): Promise<string | null> {
  for (const url of urls.slice(0, 3)) {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
        headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15" },
      });
      const type = res.headers.get("content-type") ?? "";
      if (!res.ok || !BROWSER_IMAGES.test(type)) continue;
      const data = Buffer.from(await res.arrayBuffer());
      if (data.length > 3_000_000) continue;
      return `data:${type.split(";")[0]};base64,${data.toString("base64")}`;
    } catch {
      if (signal.aborted) throw signal.reason;
    }
  }
  return null;
}

const YOUTUBE_ID = /^[\w-]{11}$/;

/**
 * Miniaturas de un video de YouTube armadas desde el enlace, sin yt-dlp (la mejor primero).
 * [] si el enlace no es de YouTube o no trae el id. El CDN de imágenes no aplica el bloqueo
 * anti-bots que YouTube pone a las IPs de centros de datos.
 */
export function youtubeThumbnails(url: string): string[] {
  const { hostname, pathname, searchParams } = new URL(url);
  const host = hostname.toLowerCase();
  const id =
    host === "youtu.be" || host.endsWith(".youtu.be")
      ? pathname.split("/")[1]
      : host === "youtube.com" || host.endsWith(".youtube.com")
        ? (searchParams.get("v") ?? /^\/(?:shorts|embed|live|v)\/([^/]+)/.exec(pathname)?.[1])
        : null;
  if (!id || !YOUTUBE_ID.test(id)) return [];
  // maxresdefault no existe en todos los videos; hqdefault sí (4:3 con franjas).
  return ["maxresdefault", "hqdefault"].map((name) => `https://i.ytimg.com/vi/${id}/${name}.jpg`);
}

/** Hasta esta duración se arman cuadros cuando la plataforma no los publica (se baja una copia chica). */
const MAX_GENERATED_FRAMES_SECONDS = 10 * 60;
const MAX_FRAMES = 60;
/** Lado corto de cada cuadro generado, en píxeles. */
const FRAME_SHORT_SIDE = 90;

/**
 * Cuadros del video: los de la plataforma si los publica; si no, una hoja armada con ffmpeg a
 * partir de una copia de baja calidad. null si no se pudo (la vista previa sigue sin ellos).
 */
export async function videoFrames(info: VideoInfo, signal: AbortSignal): Promise<FrameStrip | null> {
  if (info.storyboard) return info.storyboard;
  const { duration, width, height } = info;
  if (!duration || duration > MAX_GENERATED_FRAMES_SECONDS || !width || !height) return null;

  const interval = Math.max(1, duration / MAX_FRAMES);
  const count = Math.ceil(duration / interval);
  const columns = Math.min(10, count);
  const rows = Math.ceil(count / columns);
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  const frameWidth = width >= height ? even((FRAME_SHORT_SIDE * width) / height) : FRAME_SHORT_SIDE;
  const frameHeight = width >= height ? FRAME_SHORT_SIDE : even((FRAME_SHORT_SIDE * height) / width);

  const dir = await mkdtemp(join(tmpdir(), "video-frames-"));
  try {
    const infoPath = join(dir, "info.json");
    const pathFile = join(dir, "filepath.txt");
    await writeFile(infoPath, info.json);
    // Un solo intento: sin cuadros la página igual funciona. Se filtra por el lado corto (alto, o
    // ancho en videos verticales); `?` acepta formatos sin tamaño conocido. 720p es el respaldo
    // para plataformas sin versiones chicas (TikTok empieza en 540p).
    const download = await run(
      YT_DLP,
      [
        ...YT_DLP_ARGS,
        "--load-info-json", infoPath,
        "-f", "bv*[height<=?360]/bv*[width<=?360]/bv*[height<=?720]/bv*[width<=?720]",
        "-P", dir,
        "-o", "frames-src.%(ext)s",
        "--quiet",
        "--print-to-file", "after_move:filepath", pathFile,
      ],
      signal,
    );
    if (download.code !== 0) throw new MediaError(classify(download.stderr), download.stderr);
    const source = (await readFile(pathFile, "utf8")).split("\n")[0]?.trim();
    if (!source) throw new MediaError("failed", "yt-dlp no reportó el archivo");

    const sheet = join(dir, "frames.jpg");
    const { code, stderr } = await run(
      FFMPEG,
      [
        "-hide_banner", "-nostats", "-y",
        "-an", "-sn", "-i", source,
        "-vf", `fps=${(1 / interval).toFixed(6)},scale=${frameWidth}:${frameHeight},setsar=1,tile=${columns}x${rows}`,
        "-frames:v", "1", "-q:v", "6",
        sheet,
      ],
      signal,
    );
    if (code !== 0) throw new MediaError("failed", `ffmpeg: ${stderr.trim().split("\n").slice(-3).join(" ")}`);
    const data = await readFile(sheet);
    return {
      interval,
      count,
      width: frameWidth,
      height: frameHeight,
      columns,
      rows,
      sheets: [`data:image/jpeg;base64,${data.toString("base64")}`],
    };
  } catch (err) {
    if (signal.aborted) throw err;
    console.error(`[frames] ${info.id}:`, err instanceof Error ? err.message.trim().slice(-500) : err);
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const PROGRESS = /^PROGRESS (\S+) (\S+) (\S+) (\S+)$/;
const toNumber = (value: string) => (Number.isFinite(Number(value)) ? Number(value) : 0);

/**
 * Baja el video (o solo `range`) y devuelve su ruta. `onPercent(null)` cuando no se conoce el avance.
 * Con tramo, yt-dlp delega en ffmpeg, que pide solo esa parte y no informa porcentaje.
 */
export async function downloadVideo(
  info: VideoInfo,
  range: TimeRange | null,
  dir: string,
  signal: AbortSignal,
  onPercent: (percent: number | null) => void,
): Promise<string> {
  const infoPath = join(dir, "info.json");
  const pathFile = join(dir, "filepath.txt");
  await writeFile(infoPath, info.json);

  const totals = new Map(info.formats.map((f) => [f.id, f.size]));
  const done = new Map<string, number>();
  let last: number | null | undefined;

  if (range) onPercent(null);
  const onLine = (line: string) => {
    const match = !range && PROGRESS.exec(line);
    if (!match) return;
    const [, id, downloaded, total, estimate] = match;
    done.set(id, toNumber(downloaded));
    const size = toNumber(total) || toNumber(estimate);
    if (size) totals.set(id, size);

    const sizes = [...totals.values()];
    let percent: number | null = null;
    if (sizes.every((s) => s > 0)) {
      const sum = (values: Iterable<number>) => [...values].reduce((a, b) => a + b, 0);
      percent = Math.min(99, Math.floor((sum(done.values()) / sum(sizes)) * 100));
    }
    if (percent !== last) {
      last = percent;
      onPercent(percent);
    }
  };

  await withRetries(signal, () =>
    run(
      YT_DLP,
      [
        ...YT_DLP_ARGS,
        "--load-info-json", infoPath,
        ...(range ? ["--download-sections", `*${range.start}-${range.end}`] : []),
        "-P", dir,
        "-o", "video.%(ext)s",
        "--quiet", "--progress", "--newline", "--progress-delta", "0.3",
        "--progress-template",
        "download:PROGRESS %(info.format_id)s %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s",
        "--print-to-file", "after_move:filepath", pathFile,
      ],
      signal,
      onLine,
    ),
  );
  const file = (await readFile(pathFile, "utf8")).split("\n")[0]?.trim();
  if (!file) throw new MediaError("failed", "yt-dlp no reportó el archivo");
  return file;
}

// Filtro de ffmpeg para el recorte. Los lados se redondean a par (requisito de H.264) y, como
// x + w ≤ 1, el recorte nunca se sale del cuadro.
function cropFilter(spec: Exclude<CropSpec, { kind: "none" }>): string {
  const even = (expr: string) => `trunc(${expr}/2)*2`;
  const n = (value: number) => value.toFixed(6);
  if (spec.kind === "aspect") {
    const r = n(spec.ratio);
    return `crop=${even(`min(iw\\,ih*${r})`)}:${even(`min(ih\\,iw/${r})`)},setsar=1`;
  }
  const { x, y, w, h } = spec.rect;
  return `crop=${even(`iw*${n(w)}`)}:${even(`ih*${n(h)}`)}:trunc(iw*${n(x)}):trunc(ih*${n(y)}),setsar=1`;
}

const DURATION = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/;

/** Aplica el recorte y devuelve la ruta del nuevo archivo. */
export async function cropVideo(
  input: string,
  dir: string,
  spec: Exclude<CropSpec, { kind: "none" }>,
  duration: number | null,
  signal: AbortSignal,
  onPercent: (percent: number | null) => void,
): Promise<string> {
  const output = join(dir, "cropped.mp4");
  // Instagram no informa la duración: se toma la que ffmpeg imprime al abrir el archivo.
  let total = duration;
  let last: number | undefined;
  const onLine = (line: string) => {
    const found = !total && DURATION.exec(line);
    if (found) total = Number(found[1]) * 3600 + Number(found[2]) * 60 + Number(found[3]);
    const match = /^out_time_us=(\d+)$/.exec(line);
    if (!match || !total) return;
    const percent = Math.min(99, Math.floor((Number(match[1]) / 1e6 / total) * 100));
    if (percent !== last) {
      last = percent;
      onPercent(percent);
    }
  };
  const { code, stderr } = await run(
    FFMPEG,
    [
      "-hide_banner", "-nostats", "-y",
      "-i", input,
      "-vf", cropFilter(spec),
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
      "-c:a", "copy",
      "-movflags", "+faststart",
      "-progress", "pipe:1",
      output,
    ],
    signal,
    onLine,
  );
  if (code !== 0) throw new MediaError("failed", `ffmpeg: ${stderr.trim().split("\n").slice(-3).join(" ")}`);
  return output;
}

/** Nombre para guardar: "Título [id].mp4", sin caracteres que los sistemas de archivos rechazan. */
export function fileName(info: VideoInfo, ext: string): string {
  const title =
    info.title
      .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80) || "video";
  return `${title} [${info.id}]${ext}`;
}
