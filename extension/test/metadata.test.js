import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

async function send(header) {
  let prepared;
  let listener;
  let result;
  const chat = { canSend: true };
  const modules = {
    WAWebABProps: { getABPropConfigValue: () => true },
    WAWebSoundStickerGating: {},
    WAWebChatCollection: { ChatCollection: { getActive: () => chat } },
    WAWebMmsMediaTypes: { MEDIA_TYPES: { AUDIO: 'audio' } },
    WAWebCreateMediaUploadMetrics: () => ({}),
    WAWebUploadManagerMainThread: { encryptAndUpload: async () => ({ directPath: '/audio', mediaKey: 'key', encFilehash: 'hash' }) },
    WAWebMediaOpaqueData: { createFromData: async (blob) => blob },
    WAWebMediaPrep: class {
      constructor(type, data) { this.data = data; }
      async sendToChat({ options }) {
        prepared = await this.data;
        assert.ok(options.stickerAudio.directPath, 'Mantiene el sonido al enviar metadatos');
        return { messageSendResult: 'OK' };
      }
    },
    WAWebSendMsgResultAction: { SendMsgResult: { OK: 'OK' } },
  };
  const window = {
    require: (name) => {
      if (!(name in modules)) throw new Error(name);
      return modules[name];
    },
    addEventListener: (type, callback) => { listener = callback; },
    postMessage: (message) => { result = message; },
  };
  vm.runInNewContext(readFileSync(new URL('../src/wa.js', import.meta.url), 'utf8'), {
    window, location: { origin: 'https://web.whatsapp.com' }, console, crypto: webcrypto,
    Uint8Array, ArrayBuffer, Blob, AbortController, btoa,
  });
  await listener({ source: window, data: {
    source: 'audio-stickers', type: 'send', target: 'open', requestId: 'test',
    webp: new Uint8Array([1]), ogg: new Uint8Array([2]), header,
  } });
  assert.equal(result.ok, true, result.error);
  return prepared;
}

test('envía los emojis y la descripción elegidos junto al audio', async () => {
  const prepared = await send({ emojis: ['😂', '🇵🇾'], accessibilityText: 'Un gato que se ríe', packId: 'pack-1', packName: 'Reacciones', publisher: 'Autor' });
  assert.deepEqual(Array.from(prepared.emojis), ['😂', '🇵🇾']);
  assert.equal(prepared.accessibilityLabel, 'Un gato que se ríe');
  assert.equal(prepared.stickerPackId, 'pack-1');
  assert.equal(prepared.stickerPackName, 'Reacciones');
  assert.equal(prepared.stickerPackPublisher, 'Autor');
});

test('mantiene compatibilidad con stickers anteriores sin cabecera de metadatos', async () => {
  assert.deepEqual(Array.from((await send({})).emojis), ['🔊']);
  assert.deepEqual(Array.from((await send({ emojis: [] })).emojis), []);
});
