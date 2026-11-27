// Prueba de punta a punta contra `wrangler dev` (local, sin cuenta de Cloudflare).
import { spawn } from "node:child_process";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const PORT = 8799;
const BASE = `http://127.0.0.1:${PORT}`;
let dev;

before(async () => {
  dev = spawn("npx", ["wrangler", "dev", "--port", String(PORT), "--ip", "127.0.0.1"], {
    cwd: new URL("..", import.meta.url).pathname,
    stdio: "ignore",
  });
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(BASE)).ok) return;
    } catch {
      // arrancando
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("wrangler dev no arrancó");
});

after(() => dev?.kill());

const room = () => Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url");

function connect(r) {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/rooms/${r}/ws`);
  const messages = [];
  const waiters = [];
  ws.addEventListener("message", (e) => {
    messages.push(e.data);
    waiters.splice(0).forEach((w) => w());
  });
  const next = async () => {
    while (!messages.length) await new Promise((res) => waiters.push(res));
    return JSON.parse(messages.shift());
  };
  return new Promise((resolve, reject) => {
    ws.addEventListener("open", () => resolve({ ws, next }));
    ws.addEventListener("error", reject);
  });
}

test("rechaza salas mal formadas", async () => {
  assert.equal((await fetch(`${BASE}/rooms/abc/stickers`, { method: "POST", body: "x" })).status, 404);
});

test("no acepta stickers en una sala que la extensión nunca abrió", async () => {
  const res = await fetch(`${BASE}/rooms/${room()}/stickers`, { method: "POST", body: "x" });
  assert.equal(res.status, 404);
});

test("entrega el sticker por WebSocket y se descarga una sola vez", async () => {
  const r = room();
  const { ws, next } = await connect(r);
  const payload = new Uint8Array(randomBytes(1_200_000));
  const res = await fetch(`${BASE}/rooms/${r}/stickers`, { method: "POST", body: payload });
  assert.equal(res.status, 202);
  const { id } = await res.json();
  assert.deepEqual(await next(), { type: "sticker", id });

  const got = await fetch(`${BASE}/rooms/${r}/stickers/${id}`);
  assert.equal(got.status, 200);
  assert.deepEqual(new Uint8Array(await got.arrayBuffer()), payload);
  assert.equal((await fetch(`${BASE}/rooms/${r}/stickers/${id}`)).status, 404);
  ws.close();
});

test("avisa al reconectar lo que llegó con la extensión cerrada", async () => {
  const r = room();
  const first = await connect(r);
  first.ws.close();
  await new Promise((res) => setTimeout(res, 300));
  const res = await fetch(`${BASE}/rooms/${r}/stickers`, { method: "POST", body: "hola" });
  assert.equal(res.status, 202);
  const { id } = await res.json();
  const second = await connect(r);
  assert.deepEqual(await second.next(), { type: "sticker", id });
  second.ws.close();
});

test("rechaza cuerpos demasiado grandes", async () => {
  const r = room();
  const { ws } = await connect(r);
  const res = await fetch(`${BASE}/rooms/${r}/stickers`, { method: "POST", body: new Uint8Array(2_300_000) });
  assert.equal(res.status, 413);
  ws.close();
});
