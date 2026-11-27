/**
 * Encuadre del sticker dentro del cuadrado de 512×512.
 *
 * La misma fórmula se repite en `StickerEncoder.render` (Swift y Kotlin), así que la
 * vista previa coincide con el resultado:
 *   escala = base(fit) × zoom      base: cubrir (cover) o entrar entera (contain)
 *   x      = (lado − ancho) / 2 + offsetX × lado
 *   y      = (lado − alto) / 2 + offsetY × lado      (y crece hacia abajo)
 */
export type Fit = 'cover' | 'contain';
export type Framing = { zoom: number; offsetX: number; offsetY: number };

export const CENTERED: Framing = { zoom: 1, offsetX: 0, offsetY: 0 };
export const MIN_ZOOM = 1;
export const MAX_ZOOM = 4;

const clampTo = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** Tamaño de la imagen relativo al lado del cuadrado (1 = mismo lado). */
export function relativeSize(width: number, height: number, fit: Fit, zoom: number) {
  if (width <= 0 || height <= 0) return { w: 1, h: 1 };
  const base = fit === 'cover' ? Math.max(1 / width, 1 / height) : Math.min(1 / width, 1 / height);
  return { w: width * base * zoom, h: height * base * zoom };
}

/**
 * Lleva el encuadre a un rango válido: en un eje donde la imagen es más grande que el
 * cuadrado no deja huecos; donde es más chica, no deja que se salga.
 */
export function clampFraming(f: Framing, width: number, height: number, fit: Fit): Framing {
  const zoom = clampTo(Number.isFinite(f.zoom) ? f.zoom : 1, MIN_ZOOM, MAX_ZOOM);
  const { w, h } = relativeSize(width, height, fit, zoom);
  const maxX = Math.abs(w - 1) / 2;
  const maxY = Math.abs(h - 1) / 2;
  // `+ 0` evita -0 en los extremos.
  return {
    zoom,
    offsetX: clampTo(Number.isFinite(f.offsetX) ? f.offsetX : 0, -maxX, maxX) + 0,
    offsetY: clampTo(Number.isFinite(f.offsetY) ? f.offsetY : 0, -maxY, maxY) + 0,
  };
}

/** Rectángulo de la imagen dentro de un cuadrado de `side` puntos. */
export function frameRect(width: number, height: number, fit: Fit, f: Framing, side: number) {
  const { w, h } = relativeSize(width, height, fit, f.zoom);
  return {
    width: w * side,
    height: h * side,
    left: ((1 - w) / 2 + f.offsetX) * side,
    top: ((1 - h) / 2 + f.offsetY) * side,
  };
}

/** Cambia el zoom manteniendo lo que se ve en el centro del cuadrado. */
export function zoomTo(f: Framing, zoom: number, width: number, height: number, fit: Fit): Framing {
  const next = clampTo(zoom, MIN_ZOOM, MAX_ZOOM);
  const k = next / f.zoom;
  return clampFraming({ zoom: next, offsetX: f.offsetX * k, offsetY: f.offsetY * k }, width, height, fit);
}

/** Mueve la imagen `dx`/`dy` lados del cuadrado. */
export const moveBy = (f: Framing, dx: number, dy: number, width: number, height: number, fit: Fit) =>
  clampFraming({ ...f, offsetX: f.offsetX + dx, offsetY: f.offsetY + dy }, width, height, fit);

export const isCentered = (f: Framing) => f.zoom === 1 && f.offsetX === 0 && f.offsetY === 0;

/** Descripción para lectores de pantalla. */
export function describeFraming(f: Framing) {
  const parts = [`Zoom ${Math.round(f.zoom * 100)} %`];
  const h = f.offsetX < -0.005 ? 'movida a la izquierda' : f.offsetX > 0.005 ? 'movida a la derecha' : '';
  const v = f.offsetY < -0.005 ? 'movida hacia arriba' : f.offsetY > 0.005 ? 'movida hacia abajo' : '';
  if (!h && !v) parts.push('centrada');
  else parts.push([h, v].filter(Boolean).join(' y '));
  return parts.join(', ');
}
