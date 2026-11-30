// Protocolo entre el cliente y las rutas /api/info y /api/download.
//
// /api/info responde JSON (PreviewInfo) para la vista previa y el editor de recorte.
// /api/download responde un solo stream: líneas JSON (ServerEvent) con el avance del servidor
// y, tras un evento `file`, exactamente `size` bytes del video. Así el progreso y el archivo
// viajan en la misma invocación de la función, sin almacenamiento intermedio.

import type { CropSpec } from "@/lib/crop";
import type { FrameStrip } from "@/lib/frames";
import { PLATFORM_NAMES } from "@/lib/platforms";
import { MAX_CLIP_SECONDS, type TimeRange } from "@/lib/time-range";

export type Stage = "info" | "download" | "crop" | "send";

export type ErrorCode =
  | "invalid_request"
  | "unsupported"
  | "not_a_video"
  | "blocked"
  | "private"
  | "unavailable"
  | "login_required"
  | "age_restricted"
  | "live"
  | "too_long"
  | "failed";

export type PreviewInfo = {
  title: string;
  duration: number | null;
  /** Tamaño del video que se va a bajar; null si la plataforma no lo informa. */
  width: number | null;
  height: number | null;
  /** Miniatura como data URL (la sirve el servidor para evitar bloqueos de hotlinking). */
  thumbnail: string | null;
  /** Cuadros para elegir el tramo; null si la plataforma no los da y no se pudieron armar. */
  frames: FrameStrip | null;
};

export type ServerEvent =
  | { type: "info"; title: string; duration: number | null }
  | { type: "progress"; stage: Stage; percent: number | null }
  | { type: "error"; code: ErrorCode; message: string }
  | { type: "file"; name: string; size: number };

export type InfoRequest = { url: string };
/** `range` null: el video completo (solo se acepta si dura hasta MAX_CLIP_SECONDS). */
export type DownloadRequest = { url: string; crop: CropSpec; range: TimeRange | null };
export type ErrorBody = { code: ErrorCode; message: string };

export const ERROR_MESSAGES: Record<ErrorCode, string> = {
  invalid_request: "La solicitud no es válida. Recarga la página e intenta de nuevo.",
  unsupported: `Ese enlace no es de un video de ${PLATFORM_NAMES}.`,
  not_a_video: "Ese enlace no apunta a un solo video (¿es una lista o un carrusel?).",
  blocked: "La plataforma bloqueó la descarga por ahora. Intenta de nuevo en unos minutos.",
  private: "Este video es privado.",
  unavailable: "Este video no está disponible o fue eliminado.",
  login_required: "Este video solo se puede ver iniciando sesión.",
  age_restricted: "Este video tiene restricción de edad.",
  live: "No se pueden descargar transmisiones en vivo.",
  too_long: `El video dura más de ${MAX_CLIP_SECONDS / 60} minutos: elige un tramo de hasta ${MAX_CLIP_SECONDS / 60} minutos.`,
  failed: "No se pudo descargar el video. Intenta de nuevo.",
};

/** Errores que se repetirían al descargar: con ellos no tiene sentido intentarlo. */
export const BLOCKING_ERRORS: ReadonlySet<ErrorCode> = new Set([
  "unsupported",
  "not_a_video",
  "private",
  "unavailable",
  "login_required",
  "age_restricted",
  "live",
]);
