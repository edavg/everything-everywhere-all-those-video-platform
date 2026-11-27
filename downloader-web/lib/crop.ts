// Recorte: tipos compartidos por cliente y servidor, validación y geometría.
// Las coordenadas son fracciones (0–1) del cuadro original, así no dependen de la resolución
// con la que se muestra la vista previa ni de la que se descarga el video.

export type Rect = { x: number; y: number; w: number; h: number };

export type CropSpec =
  | { kind: "none" }
  /** El rectángulo más grande con esa proporción (ancho/alto), centrado. */
  | { kind: "aspect"; ratio: number }
  | { kind: "rect"; rect: Rect };

export const ASPECTS = [
  { id: "1:1", label: "1:1", ratio: 1 },
  { id: "9:16", label: "9:16", ratio: 9 / 16 },
  { id: "4:5", label: "4:5", ratio: 4 / 5 },
  { id: "16:9", label: "16:9", ratio: 16 / 9 },
  { id: "free", label: "Libre", ratio: null },
  { id: "original", label: "Original", ratio: null },
] as const;

export type AspectId = (typeof ASPECTS)[number]["id"];

export function aspectRatio(id: AspectId): number | null {
  return ASPECTS.find((a) => a.id === id)?.ratio ?? null;
}

/** Lado mínimo del recorte, como fracción del cuadro. */
export const MIN_SIDE = 0.05;

export const FULL_FRAME: Rect = { x: 0, y: 0, w: 1, h: 1 };

export const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), max);

/** Rectángulo centrado más grande con proporción `ratio` (en píxeles) dentro de un cuadro `frameAspect`. */
export function centeredRect(ratio: number, frameAspect: number): Rect {
  // En fracciones del cuadro, la proporción ancho/alto pasa a ser ratio / frameAspect.
  const r = ratio / frameAspect;
  const w = r <= 1 ? r : 1;
  const h = r <= 1 ? 1 : 1 / r;
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}

/** Tamaño en píxeles del video final (lados pares, como exige H.264). */
export function outputSize(rect: Rect, width: number, height: number) {
  const even = (n: number) => Math.max(2, Math.floor(n / 2) * 2);
  return { width: even(width * rect.w), height: even(height * rect.h) };
}

const EPSILON = 1e-6;
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Valida lo que manda el cliente. Devuelve null si no es un recorte válido. */
export function parseCrop(value: unknown): CropSpec | null {
  if (!value || typeof value !== "object") return null;
  const spec = value as { kind?: unknown; ratio?: unknown; rect?: unknown };

  if (spec.kind === "none") return { kind: "none" };
  if (spec.kind === "aspect" && isNumber(spec.ratio) && spec.ratio >= 0.1 && spec.ratio <= 10) {
    return { kind: "aspect", ratio: spec.ratio };
  }
  if (spec.kind === "rect" && spec.rect && typeof spec.rect === "object") {
    const { x, y, w, h } = spec.rect as Record<string, unknown>;
    if (
      isNumber(x) && isNumber(y) && isNumber(w) && isNumber(h) &&
      x >= 0 && y >= 0 &&
      w >= MIN_SIDE - EPSILON && h >= MIN_SIDE - EPSILON &&
      x + w <= 1 + EPSILON && y + h <= 1 + EPSILON
    ) {
      return { kind: "rect", rect: { x, y, w: Math.min(w, 1 - x), h: Math.min(h, 1 - y) } };
    }
  }
  return null;
}
