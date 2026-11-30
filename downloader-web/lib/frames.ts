// Cuadros del video para elegir el tramo: hojas (sprites) con los cuadros en filas.
// YouTube las publica (storyboards); para el resto las arma el servidor con ffmpeg.

import { clamp } from "@/lib/crop";

export type FrameStrip = {
  /** Segundos entre cuadros: el cuadro i muestra el segundo i * interval. */
  interval: number;
  count: number;
  /** Tamaño de cada cuadro en píxeles (solo importa su proporción). */
  width: number;
  height: number;
  /** Cuadros por hoja. La última hoja puede tener menos filas. */
  columns: number;
  rows: number;
  /** URL de cada hoja (https o data URL). */
  sheets: string[];
};

/** Cuadro más cercano por debajo del segundo pedido. */
export function frameAt(strip: FrameStrip, seconds: number) {
  const index = clamp(Math.floor(seconds / strip.interval), 0, strip.count - 1);
  const perSheet = strip.columns * strip.rows;
  const cell = index % perSheet;
  return {
    sheet: strip.sheets[Math.floor(index / perSheet)],
    column: cell % strip.columns,
    row: Math.floor(cell / strip.columns),
  };
}
