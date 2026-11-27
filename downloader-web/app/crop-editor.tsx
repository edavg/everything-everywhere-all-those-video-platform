"use client";

import { useRef, useState } from "react";
import {
  ASPECTS,
  aspectRatio,
  centeredRect,
  clamp,
  FULL_FRAME,
  MIN_SIDE,
  outputSize,
  type AspectId,
  type Rect,
} from "@/lib/crop";
import type { PreviewInfo } from "@/lib/protocol";
import styles from "./crop-editor.module.css";

type Corner = "nw" | "ne" | "sw" | "se";
const CORNERS: Corner[] = ["nw", "ne", "sw", "se"];

function moveRect(start: Rect, dx: number, dy: number): Rect {
  return {
    ...start,
    x: clamp(start.x + dx, 0, 1 - start.w),
    y: clamp(start.y + dy, 0, 1 - start.h),
  };
}

// La esquina opuesta a la que se arrastra queda fija. `locked` es la proporción ancho/alto en
// fracciones del cuadro (null = libre).
function resizeRect(start: Rect, corner: Corner, dx: number, dy: number, locked: number | null): Rect {
  const right = corner.endsWith("e");
  const bottom = corner.startsWith("s");
  const anchorX = right ? start.x : start.x + start.w;
  const anchorY = bottom ? start.y : start.y + start.h;
  const maxW = right ? 1 - anchorX : anchorX;
  const maxH = bottom ? 1 - anchorY : anchorY;
  const rawW = right ? start.w + dx : start.w - dx;
  const rawH = bottom ? start.h + dy : start.h - dy;

  let w: number;
  let h: number;
  if (locked) {
    // Manda el eje que más se movió; luego se ajusta para no salir del cuadro.
    const wanted = Math.abs(dx) >= Math.abs(dy) ? rawW : rawH * locked;
    w = clamp(wanted, Math.max(MIN_SIDE, MIN_SIDE * locked), Math.min(maxW, maxH * locked));
    h = w / locked;
  } else {
    w = clamp(rawW, MIN_SIDE, maxW);
    h = clamp(rawH, MIN_SIDE, maxH);
  }
  return { x: right ? anchorX : anchorX - w, y: bottom ? anchorY : anchorY - h, w, h };
}

function formatDuration(seconds: number) {
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

type Props = {
  /** null mientras carga o si no hubo vista previa. */
  preview: PreviewInfo | null;
  loading: boolean;
  aspect: AspectId;
  /** null = recorte centrado por defecto de la proporción elegida. */
  rect: Rect | null;
  disabled: boolean;
  onAspectChange: (aspect: AspectId) => void;
  onRectChange: (rect: Rect | null) => void;
};

export function CropEditor({ preview, loading, aspect, rect, disabled, onAspectChange, onRectChange }: Props) {
  const stageRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ mode: "move" | Corner; x: number; y: number; start: Rect } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [naturalAspect, setNaturalAspect] = useState<number | null>(null);

  const knownSize = preview?.width && preview?.height ? { width: preview.width, height: preview.height } : null;
  const frameAspect = knownSize ? knownSize.width / knownSize.height : (naturalAspect ?? 16 / 9);
  const ratio = aspectRatio(aspect);
  const locked = ratio ? ratio / frameAspect : null;
  const shown: Rect | null =
    aspect === "original" ? null : (rect ?? (ratio ? centeredRect(ratio, frameAspect) : FULL_FRAME));
  const editable = Boolean(preview) && !disabled;

  function begin(event: React.PointerEvent, mode: "move" | Corner) {
    if (!editable || !shown) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { mode, x: event.clientX, y: event.clientY, start: shown };
    setDragging(true);
  }

  function move(event: React.PointerEvent) {
    const d = drag.current;
    const stage = stageRef.current?.getBoundingClientRect();
    if (!d || !stage) return;
    const dx = (event.clientX - d.x) / stage.width;
    const dy = (event.clientY - d.y) / stage.height;
    onRectChange(d.mode === "move" ? moveRect(d.start, dx, dy) : resizeRect(d.start, d.mode, dx, dy, locked));
  }

  function end() {
    drag.current = null;
    setDragging(false);
  }

  // Flechas: mover. Shift + flechas: cambiar el tamaño. Alt: pasos finos.
  function onKeyDown(event: React.KeyboardEvent) {
    const keys: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const dir = keys[event.key];
    if (!dir || !shown || !editable) return;
    event.preventDefault();
    const step = event.altKey ? 0.004 : 0.02;
    const [dx, dy] = [dir[0] * step, dir[1] * step];
    onRectChange(event.shiftKey ? resizeRect(shown, "se", dx, dy, locked) : moveRect(shown, dx, dy));
  }

  const size = knownSize && (shown ? outputSize(shown, knownSize.width, knownSize.height) : knownSize);

  return (
    <section className={styles.panel} aria-label="Recorte">
      <div className={styles.aspects}>
        {ASPECTS.map((option) => (
          <button
            key={option.id}
            type="button"
            className={styles.aspect}
            aria-pressed={option.id === aspect}
            disabled={disabled || (option.id === "free" && !preview)}
            onClick={() => onAspectChange(option.id)}
          >
            {option.label}
          </button>
        ))}
      </div>

      <div
        ref={stageRef}
        className={styles.stage}
        style={{ "--aspect": frameAspect } as React.CSSProperties}
        data-loading={loading}
        data-disabled={disabled}
      >
        {preview?.thumbnail ? (
          // eslint-disable-next-line @next/next/no-img-element -- data URL generada por el servidor
          <img
            className={styles.frame}
            src={preview.thumbnail}
            alt=""
            draggable={false}
            onLoad={(e) => setNaturalAspect(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
          />
        ) : (
          <span className={styles.placeholder}>{loading ? "" : "Sin vista previa"}</span>
        )}

        {shown && (
          <div
            className={styles.box}
            style={{
              left: `${shown.x * 100}%`,
              top: `${shown.y * 100}%`,
              width: `${shown.w * 100}%`,
              height: `${shown.h * 100}%`,
            }}
            data-dragging={dragging}
            data-editable={editable}
            tabIndex={editable ? 0 : -1}
            role="group"
            aria-roledescription="área de recorte"
            aria-label="Área de recorte. Flechas para moverla, Shift más flechas para cambiar su tamaño."
            onPointerDown={(e) => begin(e, "move")}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
            onKeyDown={onKeyDown}
          >
            {editable &&
              CORNERS.map((corner) => (
                <span
                  key={corner}
                  className={styles.handle}
                  data-corner={corner}
                  onPointerDown={(e) => begin(e, corner)}
                />
              ))}
          </div>
        )}
      </div>

      <div className={styles.footer}>
        <p className={styles.meta}>
          {loading ? (
            "Cargando vista previa…"
          ) : preview ? (
            <>
              <span className={styles.title} title={preview.title}>
                {preview.title}
              </span>
              {preview.duration !== null && <span>{formatDuration(preview.duration)}</span>}
              {size && (
                <span className={styles.size}>
                  {size.width} × {size.height}
                </span>
              )}
            </>
          ) : (
            "Se recortará al centro."
          )}
        </p>
        {rect && !disabled && (
          <button type="button" className={styles.reset} onClick={() => onRectChange(null)}>
            Centrar
          </button>
        )}
      </div>
    </section>
  );
}
