// node --test: el sobre que arma la app (Swift/Kotlin) se abre con el código de la extensión.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createHash, webcrypto } from "node:crypto";
import { createPairing, fromBase64Url, openEnvelope, pairingUri, toBase64Url } from "../src/protocol.js";

const MAGIC = new TextEncoder().encode("STK1");

async function seal({ webp, ogg, header }, keyBytes) {
  const json = new TextEncoder().encode(JSON.stringify({ ...header, v: 1, webpBytes: webp.length, oggBytes: ogg.length }));
  const plain = new Uint8Array(4 + json.length + webp.length + ogg.length);
  new DataView(plain.buffer).setUint32(0, json.length);
  plain.set(json, 4);
  plain.set(webp, 4 + json.length);
  plain.set(ogg, 4 + json.length + webp.length);
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const key = await webcrypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(await webcrypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: MAGIC }, key, plain));
  return Uint8Array.from([...MAGIC, ...iv, ...ct]);
}

test("base64url ida y vuelta", () => {
  const bytes = webcrypto.getRandomValues(new Uint8Array(33));
  assert.deepEqual(fromBase64Url(toBase64Url(bytes)), bytes);
});

test("vinculación: sala de 22 caracteres y clave de 32 bytes", () => {
  const p = createPairing();
  assert.match(p.room, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(fromBase64Url(p.key).length, 32);
  const uri = new URL(pairingUri("https://relay.example.com", p));
  assert.equal(uri.protocol, "audiostickers:");
  assert.equal(uri.searchParams.get("r"), p.room);
});

test("abre un sobre y rechaza uno alterado", async () => {
  const { key } = createPairing();
  const webp = Uint8Array.from([1, 2, 3]);
  const ogg = Uint8Array.from([4, 5]);
  const env = await seal({ webp, ogg, header: { seconds: 2 } }, fromBase64Url(key));
  const out = await openEnvelope(env, key);
  assert.deepEqual(out.webp, webp);
  assert.deepEqual(out.ogg, ogg);
  assert.equal(out.header.seconds, 2);
  env[env.length - 1] ^= 1;
  await assert.rejects(openEnvelope(env, key));
});

// Sobre generado por el código Swift de la app (arnés de macOS), clave 00 01 … 1f.
const fromSwift = process.env.SWIFT_ENVELOPE;
test("abre el sobre que arma la app iOS", { skip: !fromSwift || !existsSync(fromSwift) }, async () => {
  const key = toBase64Url(Uint8Array.from({ length: 32 }, (_, i) => i));
  const { header, webp, ogg } = await openEnvelope(new Uint8Array(readFileSync(fromSwift)), key);
  assert.equal(new TextDecoder().decode(webp.subarray(0, 4)), "RIFF");
  assert.equal(new TextDecoder().decode(ogg.subarray(0, 4)), "OggS");
  assert.equal(header.animated, true);
  // El EXIF del WebP lleva el SHA-256 del Ogg.
  const text = new TextDecoder().decode(webp);
  const sha = createHash("sha256").update(ogg).digest("base64");
  assert.ok(text.includes(`"sound-sha256":"${sha}"`));
});
