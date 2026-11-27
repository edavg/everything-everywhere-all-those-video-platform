// Mundo MAIN de WhatsApp Web: envía un sticker con sonido usando los módulos internos de la web
// (no hay API pública). Si WhatsApp cambia esos módulos, este archivo es lo único que hay que tocar.
//
// Un sticker con sonido = el WebP subido como "sticker" + el audio subido aparte como "audio",
// unidos en el mismo mensaje (stickerAudio). Ver docs/arquitectura.md.
(() => {
  const TAG = "audio-stickers";
  const SOUND_PROPS = [
    "sound_stickers_consumption_enabled",
    "sound_stickers_creation_enabled",
    "sound_stickers_audio_playing_enabled",
  ];

  function mod(name) {
    if (typeof window.importNamespace === "function") {
      try {
        const m = window.importNamespace(name);
        if (m) return m;
      } catch {
        // probar require
      }
    }
    if (typeof window.require !== "function") throw new Error("WhatsApp Web todavía está cargando");
    return window.require(name);
  }
  const fn = (name) => {
    const m = mod(name);
    return m && m.default !== undefined ? m.default : m;
  };

  // WhatsApp habilita la función por cuenta. Si la creación está apagada, la web descarta el audio
  // al enviar: se fuerza solo en esta pestaña.
  let enabled = false;
  function enableSoundStickers() {
    if (enabled) return;
    try {
      const ab = mod("WAWebABProps");
      const original = ab.getABPropConfigValue;
      ab.getABPropConfigValue = function (name) {
        return SOUND_PROPS.includes(name) ? true : original.apply(this, arguments);
      };
    } catch (e) {
      console.warn("[audio-stickers] WAWebABProps", e);
    }
    try {
      const gating = mod("WAWebSoundStickerGating");
      gating.isSoundStickerConsumptionEnabled = () => true;
      gating.isSoundStickerCreationEnabled = () => true;
      gating.isSoundStickerPlaybackEnabled = () => true;
    } catch (e) {
      console.warn("[audio-stickers] WAWebSoundStickerGating", e);
    }
    enabled = true;
  }

  const toBase64 = (value) => {
    if (value == null || typeof value === "string") return value;
    const bytes = value instanceof ArrayBuffer ? new Uint8Array(value) : new Uint8Array(value.buffer ?? value);
    let s = "";
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  };

  async function sha256Base64(bytes) {
    return toBase64(await crypto.subtle.digest("SHA-256", bytes));
  }

  async function chatFor(target) {
    const chats = mod("WAWebChatCollection").ChatCollection;
    if (target === "open") {
      const chat = chats.getActive();
      if (!chat) throw new Error("Abrí un chat primero");
      return chat;
    }
    // "Mensajes para mí": desde ahí se marca como favorito y queda en el teléfono.
    const me = mod("WAWebUserPrefsMeUser");
    for (const getter of ["getMaybeMePnUser", "getMeUserOrThrow", "getMaybeMeLidUser"]) {
      try {
        const wid = me[getter]?.();
        if (!wid) continue;
        const chat = chats.get(wid) ?? chats.get(String(wid._serialized ?? wid));
        if (chat) return chat;
        const found = await mod("WAWebFindChatAction").findOrCreateLatestChat(wid, "forwardSelectedModals");
        if (found) return found.chat ?? found;
      } catch {
        // probar el siguiente
      }
    }
    throw new Error("No se encontró tu chat propio");
  }

  async function uploadAudio(ogg, seconds, chat) {
    const blob = new Blob([ogg], { type: "audio/ogg; codecs=opus" });
    let uploadOrigin = 1;
    try {
      uploadOrigin = fn("WAWebMediaGetUploadOriginForChat")(chat);
    } catch {
      // valor por defecto
    }
    const params = {
      blob,
      type: mod("WAWebMmsMediaTypes").MEDIA_TYPES.AUDIO,
      signal: new AbortController().signal,
      uploadQpl: new Proxy({}, { get: () => () => undefined }),
      uploadOrigin,
      fileOrigin: undefined,
      userUploadAttemptCount: 0,
      forwardedFromWeb: false,
      isViewOnce: false,
      isHdPhoto: false,
    };
    let res;
    try {
      res = await fn("WAWebUploadManagerMainThread").encryptAndUpload(params, fn("WAWebCreateMediaUploadMetrics")(params));
    } catch {
      res = await fn("WAWebUploadManager").encryptAndUpload(params);
    }
    const stickerAudio = {
      deprecatedMms3Url: res.url || undefined,
      directPath: res.directPath,
      mediaKey: toBase64(res.mediaKey),
      mediaKeyTimestamp: res.mediaKeyTimestamp,
      filehash: await sha256Base64(ogg),
      encFilehash: toBase64(res.encFilehash),
      size: ogg.length,
      mimetype: "audio/ogg; codecs=opus",
      duration: seconds,
    };
    let complete = false;
    try {
      complete = mod("WAWebSoundStickerUtils").isCompleteStickerAudio(stickerAudio) === true;
    } catch {
      complete = !!(stickerAudio.directPath && stickerAudio.mediaKey && stickerAudio.encFilehash);
    }
    if (!complete) throw new Error("WhatsApp rechazó el audio subido");
    return stickerAudio;
  }

  async function sendSticker(chat, webp, header, stickerAudio) {
    const blob = new Blob([webp], { type: "image/webp" });
    const opaque = await fn("WAWebMediaOpaqueData").createFromData(blob, "image/webp");
    const MediaPrep = fn("WAWebMediaPrep");
    const prep = new MediaPrep(
      "sticker",
      Promise.resolve({
        type: "sticker",
        mediaBlob: opaque,
        mimetype: "image/webp",
        size: blob.size,
        fullWidth: header.side || 512,
        fullHeight: header.side || 512,
        isAnimated: header.animated !== false,
        emojis: Array.isArray(header.emojis) ? header.emojis.slice(0, 3) : ["🔊"],
        accessibilityLabel: typeof header.accessibilityText === "string" ? header.accessibilityText.slice(0, 250) : undefined,
        stickerPackId: header.packId || undefined,
        stickerPackName: header.packName || undefined,
        stickerPackPublisher: header.publisher || undefined,
      }),
    );
    const res = await prep.sendToChat({ chat, options: { stickerAudio } });
    const ok = mod("WAWebSendMsgResultAction").SendMsgResult.OK;
    if (res?.messageSendResult !== ok) throw new Error(`WhatsApp no pudo enviar el sticker (${res?.messageSendResult})`);
  }

  async function send({ target, webp, ogg, header }) {
    enableSoundStickers();
    const chat = await chatFor(target);
    if (chat.isReadOnly || chat.canSend === false) throw new Error("No podés enviar mensajes en este chat");
    const seconds = Math.max(1, Math.round((header.audioMs || 1000) / 1000));
    const stickerAudio = await uploadAudio(ogg, seconds, chat);
    await sendSticker(chat, webp, header, stickerAudio);
  }

  window.addEventListener("message", async (event) => {
    const msg = event.data;
    if (event.source !== window || msg?.source !== TAG || msg.type !== "send") return;
    try {
      await send(msg);
      window.postMessage({ source: TAG, type: "result", requestId: msg.requestId, ok: true }, location.origin);
    } catch (e) {
      console.warn("[audio-stickers]", e);
      window.postMessage(
        { source: TAG, type: "result", requestId: msg.requestId, ok: false, error: String(e?.message ?? e) },
        location.origin,
      );
    }
  });
})();
