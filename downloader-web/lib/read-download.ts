// Lee la respuesta de POST /api/download (ver lib/protocol.ts): eventos JSON por línea y,
// después del evento `file`, los bytes del video.

import type { ServerEvent } from "@/lib/protocol";

type FileEvent = Extract<ServerEvent, { type: "file" }>;

export type DownloadHandlers = {
  onEvent: (event: Exclude<ServerEvent, FileEvent>) => void;
  onBytes: (received: number, total: number) => void;
};

/** Devuelve el video, o null si el servidor terminó sin enviarlo (ya avisó con un evento `error`). */
export async function readDownload(
  response: Response,
  { onEvent, onBytes }: DownloadHandlers,
): Promise<{ blob: Blob; name: string } | null> {
  if (!response.body) return null;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = new Uint8Array(0);
  let file: FileEvent | null = null;
  const parts: Uint8Array[] = [];
  let received = 0;

  const take = (bytes: Uint8Array) => {
    if (!bytes.length || !file) return;
    parts.push(bytes);
    received += bytes.length;
    onBytes(received, file.size);
  };

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (file) {
      take(value);
      continue;
    }
    const joined = new Uint8Array(pending.length + value.length);
    joined.set(pending);
    joined.set(value, pending.length);
    pending = joined;

    let newline;
    while (!file && (newline = pending.indexOf(10)) >= 0) {
      const line = decoder.decode(pending.subarray(0, newline));
      pending = pending.subarray(newline + 1);
      if (!line) continue;
      const event = JSON.parse(line) as ServerEvent;
      if (event.type === "file") {
        file = event;
        onBytes(0, file.size);
        take(pending);
        pending = new Uint8Array(0);
      } else {
        onEvent(event);
      }
    }
  }

  if (!file) return null;
  if (received !== file.size) throw new Error("incomplete");
  return { blob: new Blob(parts as BlobPart[], { type: "video/mp4" }), name: file.name };
}
