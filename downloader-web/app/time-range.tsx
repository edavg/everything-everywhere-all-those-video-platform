"use client";

import { useEffect, useRef, useState } from "react";
import { clamp } from "@/lib/crop";
import { frameAt, type FrameStrip } from "@/lib/frames";
import {
  MAX_CLIP_SECONDS,
  MIN_CLIP_SECONDS,
  formatTime,
  wholeSeconds,
  type TimeRange,
} from "@/lib/time-range";
import styles from "./time-range.module.css";

type Mode = "start" | "end" | "move";

// Cada borde se mueve sin cruzar el otro y sin que el tramo pase de MAX_CLIP_SECONDS.
function adjust(start: TimeRange, mode: Mode, delta: number, total: number): TimeRange {
  const { start: s, end: e } = start;
  if (mode === "start") {
    return { start: clamp(s + delta, Math.max(0, e - MAX_CLIP_SECONDS), e - MIN_CLIP_SECONDS), end: e };
  }
  if (mode === "end") {
    return { start: s, end: clamp(e + delta, s + MIN_CLIP_SECONDS, Math.min(total, s + MAX_CLIP_SECONDS)) };
  }
  const moved = clamp(s + delta, 0, total - (e - s));
  return { start: moved, end: moved + (e - s) };
}

/** Un cuadro de la hoja: la imagen se desplaza dentro de un marco con la proporción del cuadro. */
function Frame({ strip, seconds, className }: { strip: FrameStrip; seconds: number; className?: string }) {
  const { sheet, column, row } = frameAt(strip, seconds);
  return (
    <span
      className={`${styles.frame} ${className ?? ""}`}
      style={{ "--ratio": strip.width / strip.height } as React.CSSProperties}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- hojas de cuadros (storyboard o data URL) */}
      <img
        src={sheet}
        alt=""
        draggable={false}
        // `top` en % se mide sobre el alto del marco: así sirve aunque la última hoja tenga menos filas.
        style={{ width: `${strip.columns * 100}%`, left: `${-column * 100}%`, top: `${-row * 100}%` }}
      />
    </span>
  );
}

/** Tira de cuadros a lo largo del riel: tantos como entren con su proporción. */
function Filmstrip({ strip, total }: { strip: FrameStrip; total: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [count, setCount] = useState(0);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      const frameWidth = (height * strip.width) / strip.height;
      setCount(frameWidth > 0 ? Math.max(1, Math.ceil(width / frameWidth)) : 0);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [strip.width, strip.height]);

  return (
    <div ref={ref} className={styles.filmstrip} aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <span key={i} className={styles.filmCell}>
          <Frame strip={strip} seconds={((i + 0.5) / count) * total} className={styles.filmFrame} />
        </span>
      ))}
    </div>
  );
}

type Props = {
  /** Duración del video en segundos. */
  duration: number;
  range: TimeRange;
  /** null si no hay cuadros: el riel queda liso. */
  frames: FrameStrip | null;
  /** true si el usuario cambió el tramo inicial. */
  edited: boolean;
  disabled: boolean;
  onChange: (range: TimeRange | null) => void;
};

export function TimeRangeEditor({ duration, range, frames, edited, disabled, onChange }: Props) {
  const railRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ mode: Mode; x: number; start: TimeRange } | null>(null);
  const [dragging, setDragging] = useState<Mode | null>(null);
  const total = wholeSeconds(duration);
  const length = range.end - range.start;
  const percent = (seconds: number) => `${(seconds / total) * 100}%`;

  function begin(event: React.PointerEvent, mode: Mode) {
    if (disabled) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { mode, x: event.clientX, start: range };
    setDragging(mode);
  }

  function move(event: React.PointerEvent) {
    const d = drag.current;
    const rail = railRef.current?.getBoundingClientRect();
    if (!d || !rail) return;
    const delta = Math.round(((event.clientX - d.x) / rail.width) * total);
    onChange(adjust(d.start, d.mode, delta, total));
  }

  function end() {
    drag.current = null;
    setDragging(null);
  }

  // Flechas: 1 s. Shift o Re Pág/Av Pág: 10 s. Inicio/Fin: hasta el límite.
  function onKeyDown(event: React.KeyboardEvent, mode: Mode) {
    if (disabled) return;
    const big = event.shiftKey ? 10 : 1;
    const steps: Record<string, number> = {
      ArrowLeft: -big,
      ArrowDown: -big,
      ArrowRight: big,
      ArrowUp: big,
      PageDown: -10,
      PageUp: 10,
      Home: -total,
      End: total,
    };
    const delta = steps[event.key];
    if (delta === undefined) return;
    event.preventDefault();
    // Las asas están dentro del tramo: sin esto, la tecla también lo movería entero.
    event.stopPropagation();
    onChange(adjust(range, mode, delta, total));
  }

  const handle = (mode: "start" | "end") => {
    const lo = mode === "start" ? Math.max(0, range.end - MAX_CLIP_SECONDS) : range.start + MIN_CLIP_SECONDS;
    const hi = mode === "start" ? range.end - MIN_CLIP_SECONDS : Math.min(total, range.start + MAX_CLIP_SECONDS);
    const value = range[mode];
    return (
      <span
        className={styles.handle}
        data-edge={mode}
        data-active={dragging === mode}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={mode === "start" ? "Inicio del tramo" : "Fin del tramo"}
        aria-valuemin={lo}
        aria-valuemax={hi}
        aria-valuenow={value}
        aria-valuetext={formatTime(value)}
        aria-disabled={disabled}
        // El movimiento y el fin del arrastre llegan al tramo por propagación.
        onPointerDown={(e) => begin(e, mode)}
        onKeyDown={(e) => onKeyDown(e, mode)}
      />
    );
  };

  const edge = (mode: "start" | "end") => (
    <figure className={styles.edge} data-active={dragging === mode || dragging === "move"}>
      {frames && <Frame strip={frames} seconds={range[mode]} className={styles.edgeFrame} />}
      <figcaption>
        {mode === "start" ? "Inicio" : "Fin"} <span className={styles.edgeTime}>{formatTime(range[mode])}</span>
      </figcaption>
    </figure>
  );

  return (
    <section className={styles.panel} aria-label="Tramo" data-disabled={disabled}>
      <div className={styles.head}>
        <p className={styles.label}>Tramo</p>
        <p className={styles.summary} aria-live="polite">
          {formatTime(range.start)} – {formatTime(range.end)}
          <span className={styles.length} data-max={length === MAX_CLIP_SECONDS}>
            {formatTime(length)}
            {length === MAX_CLIP_SECONDS && " (máx.)"}
          </span>
        </p>
      </div>

      {frames && (
        <div className={styles.edges}>
          {edge("start")}
          {edge("end")}
        </div>
      )}

      <div className={styles.slider}>
        <div ref={railRef} className={styles.rail} data-frames={Boolean(frames)}>
          {frames && (
            <div className={styles.track}>
              <Filmstrip strip={frames} total={total} />
              {/* Lo que queda fuera del tramo se oscurece. */}
              <span className={styles.shade} style={{ left: 0, width: percent(range.start) }} />
              <span className={styles.shade} style={{ left: percent(range.end), right: 0 }} />
            </div>
          )}
          <div
            className={styles.window}
            style={{ left: percent(range.start), width: percent(length) }}
            data-dragging={dragging !== null}
            tabIndex={disabled ? -1 : 0}
            role="group"
            aria-roledescription="tramo"
            aria-label="Tramo elegido. Flechas para moverlo."
            onPointerDown={(e) => begin(e, "move")}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
            onKeyDown={(e) => onKeyDown(e, "move")}
          >
            {handle("start")}
            {handle("end")}
          </div>
        </div>
      </div>

      <div className={styles.scale} aria-hidden="true">
        <span>0:00</span>
        <span>{formatTime(total)}</span>
      </div>

      <div className={styles.foot}>
        <p className={styles.hint}>
          {total > MAX_CLIP_SECONDS
            ? `Arrastra los bordes para alargarlo o acortarlo, hasta ${MAX_CLIP_SECONDS / 60} minutos.`
            : "Arrastra los bordes para acortarlo, o el tramo para moverlo."}
          {frames && frames.interval >= 2 && ` Los cuadros son aproximados (uno cada ${Math.round(frames.interval)} s).`}
        </p>
        {edited && !disabled && (
          <button type="button" className={styles.reset} onClick={() => onChange(null)}>
            Restablecer
          </button>
        )}
      </div>
    </section>
  );
}
