import type { PreviewInfo } from "@/lib/protocol";
import { MAX_VIDEO_SECONDS } from "@/lib/protocol";
import { errorResponse, readJson, videoUrl } from "@/lib/server/http";
import { fetchInfo, MediaError, thumbnailDataUrl } from "@/lib/server/media";

// Vista previa para el editor de recorte: título, duración, tamaño y miniatura.
export const maxDuration = 60;

export async function POST(request: Request) {
  const body = await readJson(request);
  if (!body) return errorResponse("invalid_request", 400);
  const url = videoUrl(body.url);
  if (url instanceof Response) return url;

  try {
    const info = await fetchInfo(url, request.signal);
    if (info.isLive) throw new MediaError("live");
    if (info.duration && info.duration > MAX_VIDEO_SECONDS) throw new MediaError("too_long");

    const preview: PreviewInfo = {
      title: info.title,
      duration: info.duration,
      width: info.width,
      height: info.height,
      thumbnail: await thumbnailDataUrl(info.thumbnails, request.signal),
    };
    return Response.json(preview, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    // El cliente cambió de enlace o cerró la página: nadie lee la respuesta.
    if (request.signal.aborted) return new Response(null, { status: 499 });
    const code = err instanceof MediaError ? err.code : "failed";
    console.error(`[info] ${url} → ${code}:`, err instanceof MediaError ? err.message.trim() : err);
    return errorResponse(code, 422);
  }
}
