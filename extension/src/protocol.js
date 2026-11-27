// Protocolo compartido con la app (ver docs/arquitectura.md):
// - vinculación: QR con  audiostickers://pair?u=<relay>&r=<sala>&k=<clave>
// - sobre:  "STK1" | nonce(12) | AES-256-GCM( u32be largo | cabecera JSON | webp | ogg ) | tag(16)
//   con "STK1" como dato autenticado.

const MAGIC = new TextEncoder().encode("STK1");

export function toBase64Url(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(text) {
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** Sala de 128 bits y clave AES de 256 bits, nuevas en cada vinculación. */
export function createPairing() {
  return {
    room: toBase64Url(crypto.getRandomValues(new Uint8Array(16))),
    key: toBase64Url(crypto.getRandomValues(new Uint8Array(32))),
  };
}

export function pairingUri(relayUrl, { room, key }) {
  const q = new URLSearchParams({ u: relayUrl, r: room, k: key });
  return `audiostickers://pair?${q}`;
}

export async function openEnvelope(bytes, keyB64Url) {
  if (bytes.length < 4 + 12 + 16 || MAGIC.some((b, i) => bytes[i] !== b)) throw new Error("Sobre inválido");
  const key = await crypto.subtle.importKey("raw", fromBase64Url(keyB64Url), "AES-GCM", false, ["decrypt"]);
  const plain = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: bytes.subarray(4, 16), additionalData: MAGIC },
      key,
      bytes.subarray(16),
    ),
  );
  const view = new DataView(plain.buffer, plain.byteOffset, plain.byteLength);
  const headerLength = view.getUint32(0);
  const header = JSON.parse(new TextDecoder().decode(plain.subarray(4, 4 + headerLength)));
  if (header.v !== 1) throw new Error("Versión de sticker no soportada");
  const start = 4 + headerLength;
  const webp = plain.slice(start, start + header.webpBytes);
  const ogg = plain.slice(start + header.webpBytes, start + header.webpBytes + header.oggBytes);
  if (webp.length !== header.webpBytes || ogg.length !== header.oggBytes) throw new Error("Sobre incompleto");
  return { header, webp, ogg };
}
