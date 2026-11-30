"use client";

import { useEffect, useId, useRef, useState } from "react";
import { aspectRatio, type AspectId, type CropSpec, type Rect } from "@/lib/crop";
import { detect, PLATFORM_NAMES, PLATFORMS, type Detection, type Platform } from "@/lib/platforms";
import {
  BLOCKING_ERRORS,
  ERROR_MESSAGES,
  type DownloadRequest,
  type ErrorBody,
  type ErrorCode,
  type InfoRequest,
  type PreviewInfo,
  type Stage,
} from "@/lib/protocol";
import { readDownload } from "@/lib/read-download";
import { coversAll, defaultRange, type TimeRange } from "@/lib/time-range";
import { CropEditor } from "./crop-editor";
import { LinkIcon, PlatformLogo } from "./logos";
import { TimeRangeEditor } from "./time-range";
import styles from "./downloader.module.css";

type Status =
  | { kind: "idle" }
  | {
      kind: "working";
      platform: Platform;
      cropping: boolean;
      stage: Stage;
      stagePercent: number | null;
      title: string | null;
    }
  | { kind: "done"; platform: Platform; name: string; size: number; href: string }
  | { kind: "error"; message: string };

/** Vista previa de un enlace; mientras no hay una para el enlace actual, está cargando. */
type Preview =
  | { url: string; kind: "ready"; info: PreviewInfo }
  | { url: string; kind: "error"; code: ErrorCode; message: string };

const STAGES: Stage[] = ["info", "download", "crop", "send"];

// Peso de cada etapa en la barra total. Sin recorte, esa etapa no existe.
function overallPercent(stage: Stage, stagePercent: number | null, cropping: boolean) {
  const weights: Record<Stage, number> = cropping
    ? { info: 6, download: 52, crop: 27, send: 15 }
    : { info: 6, download: 74, crop: 0, send: 20 };
  let before = 0;
  for (const s of STAGES) {
    if (s === stage) return Math.floor(before + (weights[s] * (stagePercent ?? 0)) / 100);
    before += weights[s];
  }
  return 100;
}

function stageLabel(stage: Stage, platform: Platform) {
  switch (stage) {
    case "info":
      return `Buscando el video en ${platform.name}`;
    case "download":
      return `Descargando de ${platform.name}`;
    case "crop":
      return "Recortando";
    case "send":
      return "Enviando a tu equipo";
  }
}

/** "YouTube, TikTok, Instagram, Facebook y X (Twitter)" */
const ALL_PLATFORMS = new Intl.ListFormat("es", { type: "conjunction" }).format(PLATFORMS.map((p) => p.name));

function hint(detection: Detection) {
  switch (detection.kind) {
    case "empty":
      return `Funciona con ${ALL_PLATFORMS}.`;
    case "invalid":
      return "Eso no parece un enlace.";
    case "unsupported":
      return `${detection.host} todavía no es compatible. Usa un enlace de ${PLATFORM_NAMES}.`;
    case "supported":
      return `Enlace de ${detection.platform.name} detectado.`;
  }
}

function cropSpec(aspect: AspectId, rect: Rect | null): CropSpec {
  if (aspect === "original") return { kind: "none" };
  if (rect) return { kind: "rect", rect };
  const ratio = aspectRatio(aspect);
  return ratio ? { kind: "aspect", ratio } : { kind: "none" };
}

const sizeFormat = new Intl.NumberFormat("es", { maximumFractionDigits: 1 });
function formatSize(bytes: number) {
  return bytes >= 1e6
    ? `${sizeFormat.format(bytes / 1e6)} MB`
    : `${sizeFormat.format(bytes / 1e3)} KB`;
}

function save(href: string, name: string) {
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  a.click();
}

/** Error con un mensaje que ya se puede mostrar tal cual. */
class ShownError extends Error {}

export function Downloader() {
  const [text, setText] = useState("");
  const [aspect, setAspect] = useState<AspectId>("1:1");
  // El recorte ajustado a mano pertenece a un enlace: al cambiar de video vuelve al centrado.
  const [customRect, setCustomRect] = useState<{ url: string; rect: Rect } | null>(null);
  // Igual con el tramo elegido a mano.
  const [customRange, setCustomRange] = useState<{ url: string; range: TimeRange } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const abortRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputId = useId();
  const hintId = useId();
  const dialogTitleId = useId();

  const detection = detect(text);
  const url = detection.kind === "supported" ? detection.url : null;
  const currentPreview = preview && preview.url === url ? preview : null;
  const previewInfo = currentPreview?.kind === "ready" ? currentPreview.info : null;
  const blockingError =
    currentPreview?.kind === "error" && BLOCKING_ERRORS.has(currentPreview.code) ? currentPreview.message : null;
  const rect = customRect && customRect.url === url ? customRect.rect : null;
  // Sin duración (Instagram no la informa) no hay tramo que elegir: se baja completo.
  const duration = previewInfo?.duration ?? null;
  const editedRange = customRange && customRange.url === url ? customRange.range : null;
  const range = duration ? (editedRange ?? defaultRange(duration)) : null;
  const working = status.kind === "working";
  const ready = url !== null && !working && !blockingError;
  const dialogOpen = status.kind !== "idle";

  // Vista previa del enlace pegado (con una pequeña espera por si se sigue escribiendo).
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const request: InfoRequest = { url };
        const res = await fetch("/api/info", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(request),
          signal: controller.signal,
        });
        const body = (await res.json()) as PreviewInfo | ErrorBody;
        if (res.ok) setPreview({ url, kind: "ready", info: body as PreviewInfo });
        else {
          const { code, message } = body as ErrorBody;
          setPreview({ url, kind: "error", code, message });
        }
      } catch {
        if (!controller.signal.aborted) {
          setPreview({ url, kind: "error", code: "failed", message: ERROR_MESSAGES.failed });
        }
      }
    }, 350);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [url]);

  // El video vive en memoria como Blob: se libera al salir del estado "listo".
  useEffect(() => {
    if (status.kind !== "done") return;
    const { href } = status;
    return () => URL.revokeObjectURL(href);
  }, [status]);

  useEffect(() => () => abortRef.current?.abort(), []);

  // Pegar en cualquier parte de la página (sin enfocar el campo) reemplaza el enlace.
  // Con el modal abierto no: la página detrás es inerte.
  useEffect(() => {
    if (dialogOpen) return;
    function onPaste(e: ClipboardEvent) {
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])")) return;
      const pasted = e.clipboardData?.getData("text").trim();
      if (!pasted) return;
      e.preventDefault();
      setText(pasted);
      inputRef.current?.focus();
    }
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [dialogOpen]);

  // Progreso y resultado van en un modal: en el teléfono no hay que bajar a buscarlos.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (dialogOpen && !dialog.open) dialog.showModal();
    else if (!dialogOpen && dialog.open) dialog.close();
  }, [dialogOpen]);

  async function start() {
    if (detection.kind !== "supported" || !ready) return;
    const { platform } = detection;
    const crop = cropSpec(aspect, rect);
    const cropping = crop.kind !== "none";
    const controller = new AbortController();
    abortRef.current = controller;

    let title = previewInfo?.title ?? null;
    let lastSendPercent = -1;
    const update = (stage: Stage, stagePercent: number | null) =>
      setStatus({ kind: "working", platform, cropping, stage, stagePercent, title });
    update("info", null);

    try {
      const request: DownloadRequest = {
        url: detection.url,
        crop,
        range: range && duration && !coversAll(range, duration) ? range : null,
      };
      const response = await fetch("/api/download", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
        signal: controller.signal,
      }).catch((err) => {
        if (controller.signal.aborted) throw err;
        throw new ShownError("No hay conexión con el servidor. Revisa tu internet e intenta de nuevo.");
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as ErrorBody | null;
        throw new ShownError(body?.message ?? "El servidor no pudo procesar el enlace.");
      }

      let serverError: string | null = null;
      const result = await readDownload(response, {
        onEvent(event) {
          if (event.type === "info") {
            title = event.title;
            setStatus((s) => (s.kind === "working" ? { ...s, title } : s));
          } else if (event.type === "progress") {
            update(event.stage, event.percent);
          } else {
            serverError = event.message;
          }
        },
        onBytes(received, total) {
          const percent = total ? Math.floor((received / total) * 100) : 0;
          if (percent === lastSendPercent) return;
          lastSendPercent = percent;
          update("send", percent);
        },
      }).catch((err) => {
        if (controller.signal.aborted) throw err;
        throw new ShownError("La conexión se cortó antes de terminar. Intenta de nuevo.");
      });

      if (serverError) throw new ShownError(serverError);
      if (!result) throw new ShownError("El servidor terminó sin enviar el video. Intenta de nuevo.");

      const href = URL.createObjectURL(result.blob);
      save(href, result.name);
      setStatus({ kind: "done", platform, name: result.name, size: result.blob.size, href });
    } catch (err) {
      if (controller.signal.aborted) {
        setStatus({ kind: "idle" });
        return;
      }
      setStatus({
        kind: "error",
        message: err instanceof ShownError ? err.message : "Algo salió mal. Intenta de nuevo.",
      });
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  }

  // Cerrar el modal (Escape, el fondo o la X) cancela la descarga en curso o descarta el resultado.
  function dismiss() {
    if (abortRef.current) abortRef.current.abort();
    else setStatus({ kind: "idle" });
  }

  function reset() {
    // Cerrar antes de enfocar: con el modal abierto el campo es inerte y no recibe el foco.
    dialogRef.current?.close();
    setStatus({ kind: "idle" });
    setText("");
    inputRef.current?.focus();
  }

  const announcement =
    status.kind === "working"
      ? stageLabel(status.stage, status.platform)
      : status.kind === "done"
        ? `Video descargado: ${status.name}`
        : status.kind === "error"
          ? `No se pudo descargar. ${status.message}`
          : "";

  const closeButton = (
    <button type="button" className={`${styles.clear} ${styles.dismiss}`} onClick={dismiss} aria-label="Cerrar">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M6 6l12 12M18 6 6 18" />
      </svg>
    </button>
  );

  return (
    <div className={styles.root}>
      <form
        className={styles.form}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void start();
        }}
      >
        <label htmlFor={inputId} className={styles.srOnly}>
          Enlace del video
        </label>
        <div className={styles.field} data-detection={detection.kind}>
          <span className={styles.logo} aria-hidden="true">
            {detection.kind === "supported" ? (
              <PlatformLogo
                key={detection.platform.id}
                platform={detection.platform.id}
                className={styles.logoIcon}
              />
            ) : (
              <LinkIcon key="link" className={styles.logoIcon} />
            )}
          </span>
          <input
            ref={inputRef}
            id={inputId}
            className={styles.input}
            type="text"
            inputMode="url"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="Pega aquí el enlace"
            value={text}
            onChange={(e) => setText(e.target.value)}
            disabled={working}
            aria-describedby={hintId}
            aria-invalid={detection.kind === "invalid" || detection.kind === "unsupported" || Boolean(blockingError)}
          />
          {text && !working && (
            <button
              type="button"
              className={styles.clear}
              onClick={reset}
              aria-label="Borrar el enlace"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          )}
        </div>
        <p
          id={hintId}
          className={styles.hint}
          data-detection={detection.kind}
          data-blocked={Boolean(blockingError)}
        >
          {blockingError ?? hint(detection)}
        </p>

        {url && !blockingError && (
          <CropEditor
            preview={previewInfo}
            loading={!currentPreview}
            aspect={aspect}
            rect={rect}
            disabled={working}
            onAspectChange={(next) => {
              setAspect(next);
              setCustomRect(null);
            }}
            onRectChange={(next) => setCustomRect(next ? { url, rect: next } : null)}
          />
        )}
        {url && !blockingError && duration && range && (
          <TimeRangeEditor
            duration={duration}
            range={range}
            frames={previewInfo?.frames ?? null}
            edited={editedRange !== null}
            disabled={working}
            onChange={(next) => setCustomRange(next ? { url, range: next } : null)}
          />
        )}
        {currentPreview?.kind === "error" && !blockingError && (
          <p className={styles.note}>No se pudo cargar la vista previa; igual puedes intentar descargar.</p>
        )}

        <div className={styles.actions}>
          <button type="submit" className={styles.submit} disabled={!ready} data-working={working}>
            {working ? "Descargando…" : "Descargar"}
          </button>
        </div>
      </form>

      <p className={styles.srOnly} aria-live="polite">
        {dialogOpen ? "" : (blockingError ?? "")}
      </p>

      <dialog
        ref={dialogRef}
        className={styles.dialog}
        aria-labelledby={dialogTitleId}
        onClose={dismiss}
        onClick={(e) => {
          // Un toque en el fondo cierra el resultado, pero nunca corta una descarga por accidente.
          if (e.target === e.currentTarget && !working) e.currentTarget.close();
        }}
      >
        {/* Fuera del modal todo es inerte: los avisos para lectores de pantalla van aquí dentro. */}
        <p className={styles.srOnly} aria-live="polite">
          {announcement}
        </p>

        {status.kind === "working" && (
          <Progress status={status} titleId={dialogTitleId} onCancel={() => abortRef.current?.abort()} />
        )}

        {status.kind === "done" && (
          <div className={styles.card} data-kind="done">
            <span className={styles.success} aria-hidden="true">
              <span className={styles.burst}>
                {Array.from({ length: 8 }, (_, i) => (
                  <i key={i} style={{ "--i": i } as React.CSSProperties} />
                ))}
              </span>
              <svg viewBox="0 0 24 24">
                <path d="m5 12.5 4.5 4.5L19 7.5" />
              </svg>
            </span>
            <div className={styles.cardBody}>
              <p className={styles.cardTitle} id={dialogTitleId}>
                Video descargado
              </p>
              <p className={styles.meta}>
                <span className={styles.fileName}>{status.name}</span>
                <span>{formatSize(status.size)}</span>
              </p>
            </div>
            <div className={styles.cardActions}>
              <button
                type="button"
                className={styles.secondary}
                onClick={() => save(status.href, status.name)}
                autoFocus
              >
                Guardar otra vez
              </button>
              <button type="button" className={styles.textButton} onClick={reset}>
                Descargar otro
              </button>
            </div>
            {closeButton}
          </div>
        )}

        {status.kind === "error" && (
          <div className={styles.card} data-kind="error">
            <span className={styles.errorIcon} aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <path d="M12 7.5v5.5M12 16.5v.01" />
              </svg>
            </span>
            <div className={styles.cardBody}>
              <p className={styles.cardTitle} id={dialogTitleId}>
                No se pudo descargar
              </p>
              <p className={styles.meta}>{status.message}</p>
            </div>
            <div className={styles.cardActions}>
              <button
                type="button"
                className={styles.secondary}
                onClick={() => void start()}
                disabled={!ready}
                autoFocus
              >
                Reintentar
              </button>
            </div>
            {closeButton}
          </div>
        )}
      </dialog>
    </div>
  );
}

function Progress({
  status,
  titleId,
  onCancel,
}: {
  status: Extract<Status, { kind: "working" }>;
  titleId: string;
  onCancel: () => void;
}) {
  const { platform, cropping, stage, stagePercent, title } = status;
  const overall = overallPercent(stage, stagePercent, cropping);
  return (
    <div className={styles.card} data-kind="working">
      <div className={styles.progressHead}>
        <PlatformLogo platform={platform.id} className={styles.progressLogo} />
        <p className={styles.cardTitle} id={titleId} title={title ?? undefined}>
          {title ?? "Preparando…"}
        </p>
        <span className={styles.percent}>{overall}%</span>
      </div>
      <div
        className={styles.track}
        role="progressbar"
        aria-label="Progreso de la descarga"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={overall}
        data-indeterminate={stagePercent === null}
      >
        <div className={styles.fill} style={{ width: `${Math.max(overall, 2)}%` }} />
      </div>
      <div className={styles.progressFoot}>
        <p className={styles.stage}>
          {stageLabel(stage, platform)}
          {stagePercent !== null && <span className={styles.stagePercent}> · {stagePercent}%</span>}
        </p>
        <button type="button" className={styles.textButton} onClick={onCancel}>
          Cancelar
        </button>
      </div>
    </div>
  );
}
