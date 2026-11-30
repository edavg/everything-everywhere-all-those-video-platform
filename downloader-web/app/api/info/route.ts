import type { PreviewInfo } from "@/lib/protocol";
import { errorResponse, readJson, rejectBots, videoUrl } from "@/lib/server/http";
import { fetchInfo, MediaError, thumbnailDataUrl, videoFrames } from "@/lib/server/media";

// Vista previa para el editor de recorte y el de tramo: título, duración, tamaño, miniatura y cuadros.
// No rechaza videos largos: el usuario elige un tramo de hasta MAX_CLIP_SECONDS.
export const maxDuration = 60;

export async function POST(request: Request) {
  const blocked = await rejectBots();
  if (blocked) return blocked;
  const body = await readJson(request);
  if (!body) return errorResponse("invalid_request", 400);
  const url = videoUrl(body.url);
  if (url instanceof Response) return url;

  try {
    const info = await fetchInfo(url, request.signal);
    if (info.isLive) throw new MediaError("live");

    const [thumbnail, frames] = await Promise.all([
      thumbnailDataUrl(info.thumbnails, request.signal),
      videoFrames(info, request.signal),
    ]);
    const preview: PreviewInfo = {
      title: info.title,
      duration: info.duration,
      width: info.width,
      height: info.height,
      thumbnail,
      frames,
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
