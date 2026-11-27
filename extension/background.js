// Fondo: mantiene la vinculación, la conexión con el relay y la bandeja de stickers recibidos.
//
// Estado en chrome.storage:
//   local.pairing     { room, key }          vinculación con el teléfono (se rehace con "Vincular de nuevo")
//   session.status    "connecting" | "online" | "offline" | "unconfigured"
//   session.inbox     [{ id, header, webp, ogg, receivedAt }]  (webp/ogg en base64)
import { RELAY_URL } from "./src/config.js";
import { createPairing, openEnvelope, pairingUri } from "./src/protocol.js";

const WA_URL = "https://web.whatsapp.com/";
const MAX_INBOX = 3;
const configured = /^https:\/\//.test(RELAY_URL) && !RELAY_URL.includes("YOUR-SUBDOMAIN");

let socket = null;
let pingTimer = null;
let retryMs = 1000;

chrome.storage.session.setAccessLevel({ accessLevel: "TRUSTED_AND_UNTRUSTED_CONTEXTS" });

async function getPairing() {
  const { pairing } = await chrome.storage.local.get("pairing");
  if (pairing) return pairing;
  const fresh = createPairing();
  await chrome.storage.local.set({ pairing: fresh });
  return fresh;
}

const setStatus = (status) => chrome.storage.session.set({ status });

async function waTabs() {
  return chrome.tabs.query({ url: WA_URL + "*" });
}

async function connect() {
  if (!configured) return setStatus("unconfigured");
  if (socket && socket.readyState <= WebSocket.OPEN) return;
  const { room } = await getPairing();
  const ws = new WebSocket(`${RELAY_URL.replace(/^http/, "ws")}/rooms/${room}/ws`);
  socket = ws;
  setStatus("connecting");
  ws.onopen = () => {
    retryMs = 1000;
    setStatus("online");
    // Un mensaje cada 20 s mantiene vivo el service worker (Chrome 116+) y la conexión.
    pingTimer = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send("ping"), 20_000);
  };
  ws.onmessage = (event) => {
    if (event.data === "pong") return;
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }
    if (msg.type === "sticker" && /^[0-9a-f]{32}$/.test(msg.id)) receive(msg.id).catch((e) => console.warn("sticker", e));
  };
  ws.onclose = async () => {
    clearInterval(pingTimer);
    if (socket !== ws) return;
    socket = null;
    setStatus("offline");
    // Reconectar solo mientras haya una pestaña de WhatsApp Web abierta.
    if ((await waTabs()).length) {
      setTimeout(connect, retryMs);
      retryMs = Math.min(retryMs * 2, 30_000);
    }
  };
}

function toBase64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function receive(id) {
  const { room, key } = await getPairing();
  const res = await fetch(`${RELAY_URL}/rooms/${room}/stickers/${id}`, { cache: "no-store" });
  if (!res.ok) return; // ya descargado o vencido
  const { header, webp, ogg } = await openEnvelope(new Uint8Array(await res.arrayBuffer()), key);
  const { inbox = [] } = await chrome.storage.session.get("inbox");
  const item = { id, header, webp: toBase64(webp), ogg: toBase64(ogg), receivedAt: Date.now() };
  await chrome.storage.session.set({ inbox: [item, ...inbox.filter((i) => i.id !== id)].slice(0, MAX_INBOX) });
  for (const tab of await waTabs()) chrome.tabs.sendMessage(tab.id, { type: "open-panel" }).catch(() => {});
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type === "hello") {
    connect();
    getPairing().then((p) => reply({ configured, uri: pairingUri(RELAY_URL, p) }));
    return true;
  }
  if (msg?.type === "repair") {
    (async () => {
      await chrome.storage.local.set({ pairing: createPairing() });
      const old = socket;
      socket = null;
      old?.close();
      await connect();
      reply({ configured, uri: pairingUri(RELAY_URL, await getPairing()) });
    })();
    return true;
  }
});

chrome.action.onClicked.addListener(async (tab) => {
  if (tab?.url?.startsWith(WA_URL)) {
    chrome.tabs.sendMessage(tab.id, { type: "toggle-panel" }).catch(() => chrome.tabs.reload(tab.id));
    return;
  }
  const [wa] = await waTabs();
  if (wa) {
    await chrome.tabs.update(wa.id, { active: true });
    await chrome.windows.update(wa.windowId, { focused: true });
    chrome.tabs.sendMessage(wa.id, { type: "open-panel" }).catch(() => {});
  } else {
    chrome.tabs.create({ url: WA_URL });
  }
});
