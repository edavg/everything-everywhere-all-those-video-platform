import { DurableObject } from "cloudflare:workers";

/**
 * Relay entre la app y la extensión de WhatsApp Web.
 *
 * Cada vinculación es una sala (Durable Object) con un id aleatorio de 128 bits que solo
 * conocen la extensión y el teléfono (viaja en el QR). Los stickers llegan cifrados con
 * AES-GCM y una clave que el relay nunca ve: acá solo se guardan bytes opacos un rato.
 *
 *   GET  /rooms/:room/ws             la extensión se conecta (WebSocket) y registra la sala
 *   POST /rooms/:room/stickers       el teléfono sube un sticker cifrado → 202 { id }
 *   GET  /rooms/:room/stickers/:id   la extensión lo descarga una sola vez (se borra al leer)
 */

const ROOM_RE = /^[A-Za-z0-9_-]{22}$/;
const ITEM_RE = /^[0-9a-f]{32}$/;
/** Sticker (~1 MB) + audio (≤ 1 MB) + cabecera y cifrado. */
const MAX_BODY = 2_200_000;
const MAX_PENDING = 5;
const ITEM_TTL_MS = 15 * 60_000;
/** Una sala sin conexiones de la extensión deja de aceptar stickers después de esto. */
const ROOM_TTL_MS = 30 * 24 * 60 * 60_000;

export class Room extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, created INTEGER NOT NULL, data BLOB NOT NULL);
        CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL);
      `);
    });
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") return new Response("Expected WebSocket", { status: 426 });
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    this.ctx.storage.sql.exec("INSERT OR REPLACE INTO meta (k, v) VALUES ('seen', ?)", Date.now());
    // Lo que llegó mientras la extensión estaba cerrada.
    for (const { id } of this.ctx.storage.sql.exec<{ id: string }>("SELECT id FROM items ORDER BY created")) {
      pair[1].send(JSON.stringify({ type: "sticker", id }));
    }
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async put(data: ArrayBuffer): Promise<{ id: string } | { error: string; status: number }> {
    const seen = this.ctx.storage.sql.exec<{ v: number }>("SELECT v FROM meta WHERE k = 'seen'").toArray()[0]?.v;
    const live = this.ctx.getWebSockets().length > 0;
    if (!live && (!seen || Date.now() - seen > ROOM_TTL_MS)) {
      return { error: "Abrí WhatsApp Web con la extensión y volvé a vincular el teléfono", status: 404 };
    }
    const id = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
    const now = Date.now();
    const sql = this.ctx.storage.sql;
    sql.exec("INSERT INTO items (id, created, data) VALUES (?, ?, ?)", id, now, data);
    sql.exec(
      "DELETE FROM items WHERE id NOT IN (SELECT id FROM items ORDER BY created DESC LIMIT ?)",
      MAX_PENDING,
    );
    await this.ctx.storage.setAlarm(now + ITEM_TTL_MS);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(JSON.stringify({ type: "sticker", id }));
      } catch {
        // socket cerrándose; lo verá al reconectar
      }
    }
    return { id };
  }

  async take(id: string): Promise<ArrayBuffer | null> {
    const row = this.ctx.storage.sql
      .exec<{ data: ArrayBuffer }>("SELECT data FROM items WHERE id = ?", id)
      .toArray()[0];
    if (!row) return null;
    this.ctx.storage.sql.exec("DELETE FROM items WHERE id = ?", id);
    return row.data;
  }

  async alarm(): Promise<void> {
    const sql = this.ctx.storage.sql;
    sql.exec("DELETE FROM items WHERE created < ?", Date.now() - ITEM_TTL_MS);
    const next = sql.exec<{ c: number | null }>("SELECT MIN(created) AS c FROM items").one().c;
    if (next !== null) await this.ctx.storage.setAlarm(next + ITEM_TTL_MS);
  }

  async webSocketMessage(): Promise<void> {
    // La extensión solo manda "ping" (respuesta automática). Ignorar el resto.
  }

  async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    try {
      ws.close(code === 1005 ? 1000 : code, "bye");
    } catch {
      // ya cerrado
    }
  }
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts.length === 0) return new Response("audio-stickers-relay");
    if (parts[0] !== "rooms" || !parts[1] || !ROOM_RE.test(parts[1])) return json({ error: "not found" }, 404);
    const room = env.ROOMS.getByName(parts[1]);

    if (parts.length === 3 && parts[2] === "ws" && request.method === "GET") {
      return room.fetch(request);
    }

    if (parts.length === 3 && parts[2] === "stickers" && request.method === "POST") {
      const declared = Number(request.headers.get("Content-Length") ?? "0");
      if (declared > MAX_BODY) return json({ error: "too large" }, 413);
      const data = await request.arrayBuffer();
      if (data.byteLength === 0) return json({ error: "empty" }, 400);
      if (data.byteLength > MAX_BODY) return json({ error: "too large" }, 413);
      const res = await room.put(data);
      return "id" in res ? json(res, 202) : json({ error: res.error }, res.status);
    }

    if (parts.length === 4 && parts[2] === "stickers" && ITEM_RE.test(parts[3]) && request.method === "GET") {
      const data = await room.take(parts[3]);
      if (!data) return json({ error: "not found" }, 404);
      return new Response(data, {
        headers: {
          "Content-Type": "application/octet-stream",
          "Cache-Control": "no-store",
          // La extensión descarga desde su service worker; el contenido va cifrado.
          "Access-Control-Allow-Origin": "*",
        },
      });
    }

    return json({ error: "not found" }, 404);
  },
} satisfies ExportedHandler<Env>;
