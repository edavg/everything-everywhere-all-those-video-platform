import { createReadStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { parseCrop } from "@/lib/crop";
import { ERROR_MESSAGES, type ServerEvent } from "@/lib/protocol";
import { errorResponse, readJson, rejectBots, videoUrl } from "@/lib/server/http";
import { MAX_CLIP_SECONDS, parseRange, wholeSeconds, type TimeRange } from "@/lib/time-range";
import { cropVideo, downloadVideo, fetchInfo, fileName, MediaError } from "@/lib/server/media";

// Bajar (solo el tramo pedido), recortar y enviar ocurre en esta misma invocación (Hobby en Vercel: máximo 300 s).
export const maxDuration = 300;

export async function POST(request: Request) {
  const blocked = await rejectBots();
  if (blocked) return blocked;
  const body = await readJson(request);
  if (!body) return errorResponse("invalid_request", 400);
  const url = videoUrl(body.url);
  if (url instanceof Response) return url;
  const crop = parseCrop(body.crop);
  if (!crop) return errorResponse("invalid_request", 400);
  let range: TimeRange | null = null;
  if (body.range != null) {
    range = parseRange(body.range);
    if (!range) return errorResponse("invalid_request", 400);
  }

  // Se aborta si el cliente cancela o se desconecta: mata yt-dlp/ffmpeg y limpia /tmp.
  const abort = new AbortController();
  request.signal.addEventListener("abort", () => abort.abort());

  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  writer.closed.catch(() => abort.abort());
  const encoder = new TextEncoder();
  const send = (event: ServerEvent) => {
    writer.write(encoder.encode(`${JSON.stringify(event)}\n`)).catch(() => {});
  };

  void (async () => {
    const dir = await mkdtemp(join(tmpdir(), "video-dl-"));
    const signal = abort.signal;
    try {
      send({ type: "progress", stage: "info", percent: null });
      const info = await fetchInfo(url, signal);
      send({ type: "info", title: info.title, duration: info.duration });
      if (info.isLive) throw new MediaError("live");
      if (info.duration) {
        if (range && range.end > wholeSeconds(info.duration)) throw new MediaError("invalid_request");
        if (!range && info.duration > MAX_CLIP_SECONDS) throw new MediaError("too_long");
      }

      send({ type: "progress", stage: "download", percent: 0 });
      let file = await downloadVideo(info, range, dir, signal, (percent) =>
        send({ type: "progress", stage: "download", percent }),
      );
      if (crop.kind !== "none") {
        send({ type: "progress", stage: "crop", percent: 0 });
        const length = range ? range.end - range.start : info.duration;
        file = await cropVideo(file, dir, crop, length, signal, (percent) =>
          send({ type: "progress", stage: "crop", percent }),
        );
      }

      const { size } = await stat(file);
      send({ type: "file", name: fileName(info, extname(file)), size });
      for await (const chunk of createReadStream(file)) {
        await writer.ready;
        await writer.write(chunk);
      }
      await writer.close();
    } catch (err) {
      if (signal.aborted) {
        // El cliente ya no escucha: cerrar sin error evita ruido en los logs.
        await writer.close().catch(() => {});
        return;
      }
      const code = err instanceof MediaError ? err.code : "failed";
      // Los errores esperados (MediaError) se registran sin stack: su detalle es la salida de yt-dlp/ffmpeg.
      console.error(`[download] ${url} → ${code}:`, err instanceof MediaError ? err.message.trim() : err);
      send({ type: "error", code, message: ERROR_MESSAGES[code] });
      await writer.close().catch(() => {});
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  })();

  return new Response(readable, {
    headers: {
      "Content-Type": "application/x-ndjson",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
    },
  });
}
