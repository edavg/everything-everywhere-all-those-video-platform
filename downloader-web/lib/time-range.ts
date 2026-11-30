// Tramo del video que se descarga, en segundos enteros. Compartido por cliente y servidor.
// El tope mantiene cada descarga dentro de los 300 s de función de Vercel Hobby (ver README).

export const MAX_CLIP_SECONDS = 5 * 60;
export const MIN_CLIP_SECONDS = 1;

export type TimeRange = { start: number; end: number };

/** Duración en segundos enteros (el final del último segundo, aunque esté incompleto). */
export const wholeSeconds = (duration: number) => Math.max(MIN_CLIP_SECONDS, Math.ceil(duration));

/** Tramo inicial: desde el principio, hasta el final o el máximo permitido. */
export function defaultRange(duration: number): TimeRange {
  return { start: 0, end: Math.min(wholeSeconds(duration), MAX_CLIP_SECONDS) };
}

/** true si el tramo abarca todo el video (no hace falta cortarlo). */
export function coversAll(range: TimeRange, duration: number) {
  return range.start === 0 && range.end >= wholeSeconds(duration);
}

/** Valida lo que manda el cliente. Devuelve null si no es un tramo válido. */
export function parseRange(value: unknown): TimeRange | null {
  if (!value || typeof value !== "object") return null;
  const { start, end } = value as Record<string, unknown>;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return null;
  const range = { start: start as number, end: end as number };
  const length = range.end - range.start;
  return range.start >= 0 && length >= MIN_CLIP_SECONDS && length <= MAX_CLIP_SECONDS ? range : null;
}

/** "4:05" o, si pasa de una hora, "1:04:05". */
export function formatTime(seconds: number) {
  const s = Math.round(seconds);
  const pad = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}
