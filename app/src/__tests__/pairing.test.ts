import { parsePairing } from '../pairing';

const room = 'AbCdEfGhIjKlMnOpQrStUv';
const key = 'a'.repeat(43);
const uri = (u: string, r = room, k = key) =>
  `audiostickers://pair?u=${encodeURIComponent(u)}&r=${r}&k=${k}`;

test('acepta el QR de la extensión', () => {
  expect(parsePairing(uri('https://relay.example.workers.dev/'))).toEqual({
    relayUrl: 'https://relay.example.workers.dev',
    room,
    key,
  });
});

test('rechaza relays sin https, salas o claves inválidas y otros QR', () => {
  expect(parsePairing(uri('http://relay.example.com'))).toBeNull();
  expect(parsePairing(uri('https://relay.example.com', 'corta'))).toBeNull();
  expect(parsePairing(uri('https://relay.example.com', room, 'x'))).toBeNull();
  expect(parsePairing('https://web.whatsapp.com')).toBeNull();
  expect(parsePairing('')).toBeNull();
});
