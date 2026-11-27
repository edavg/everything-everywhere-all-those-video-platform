// Validación de entrada y respuestas de error compartidas por las rutas de la API.

import { detect } from "@/lib/platforms";
import { ERROR_MESSAGES, type ErrorBody, type ErrorCode } from "@/lib/protocol";

export function errorResponse(code: ErrorCode, status: number) {
  const body: ErrorBody = { code, message: ERROR_MESSAGES[code] };
  return Response.json(body, { status });
}

/** Lee el JSON del cuerpo; null si no es JSON. */
export async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await request.json();
    return body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Devuelve la URL normalizada si es de una plataforma soportada; si no, la respuesta de error. */
export function videoUrl(value: unknown): string | Response {
  if (typeof value !== "string" || value.length > 2048) return errorResponse("invalid_request", 400);
  const detection = detect(value);
  return detection.kind === "supported" ? detection.url : errorResponse("unsupported", 400);
}
