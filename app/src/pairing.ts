/**
 * Vinculación con la extensión de WhatsApp Web. El QR que muestra la extensión es
 *   audiostickers://pair?u=<relay https>&r=<sala, 22 caracteres>&k=<clave AES-256 en base64url>
 */
export type Pairing = { relayUrl: string; room: string; key: string };

const ROOM_RE = /^[A-Za-z0-9_-]{22}$/;
const KEY_RE = /^[A-Za-z0-9_-]{43}$/;

function param(query: string, name: string): string | null {
  for (const part of query.split('&')) {
    const [k, v = ''] = part.split('=');
    if (k === name) {
      try {
        return decodeURIComponent(v.replace(/\+/g, ' '));
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function parsePairing(text: string | null | undefined): Pairing | null {
  if (!text) return null;
  const match = /^audiostickers:\/\/pair\?(.*)$/.exec(text.trim());
  if (!match) return null;
  const relayUrl = param(match[1], 'u')?.replace(/\/+$/, '') ?? '';
  const room = param(match[1], 'r') ?? '';
  const key = param(match[1], 'k') ?? '';
  if (!/^https:\/\/[^\s/?#]+(\/[^\s?#]*)?$/.test(relayUrl) || !ROOM_RE.test(room) || !KEY_RE.test(key)) {
    return null;
  }
  return { relayUrl, room, key };
}
