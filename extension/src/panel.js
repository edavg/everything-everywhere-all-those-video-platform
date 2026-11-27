// Panel dentro de WhatsApp Web (mundo aislado): QR de vinculación, estado y bandeja de stickers.
// El envío lo hace src/wa.js en el mundo de la página.
(() => {
  if (window.__audioStickersPanel) return;
  window.__audioStickersPanel = true;
  const TAG = "audio-stickers";

  // Fuentes de la app. FontFace con bytes no depende del CSP de la página.
  for (const [family, file, weight] of [
    ["Montserrat", "Montserrat-Bold.ttf", "700"],
    ["Lato", "Lato-Regular.ttf", "400"],
    ["Lato", "Lato-Bold.ttf", "700"],
  ]) {
    fetch(chrome.runtime.getURL(`fonts/${file}`))
      .then((r) => r.arrayBuffer())
      .then((data) => new FontFace(family, data, { weight }).load())
      .then((face) => document.fonts.add(face))
      .catch(() => {});
  }

  const host = document.createElement("div");
  host.style.cssText = "position:fixed;right:20px;bottom:20px;z-index:2147483000";
  const root = host.attachShadow({ mode: "closed" });
  root.innerHTML = `
    <style>
      :host { all: initial; }
      * { box-sizing: border-box; }
      .fab { width: 52px; height: 52px; border-radius: 26px; border: 0; cursor: pointer; color: #fff;
        background: linear-gradient(120deg, #c2006b, #ff2d95, #a23cff, #ff2d95, #c2006b); background-size: 300% 100%;
        animation: flow 6s linear infinite; box-shadow: 0 6px 24px rgba(255, 45, 149, .45); display: grid; place-items: center; }
      .fab svg { width: 24px; height: 24px; animation: twinkle 2.4s ease-in-out infinite; }
      .panel { position: absolute; right: 0; bottom: 64px; width: 340px; max-height: 70vh; overflow: auto;
        background: #fff; color: #0a0a0a; border-radius: 20px; box-shadow: 0 12px 48px rgba(0,0,0,.18);
        border: 1px solid #ececec; padding: 20px; font: 14px/1.45 Lato, system-ui, sans-serif; display: none; }
      .panel.open { display: block; animation: rise .28s cubic-bezier(.2,.9,.3,1.2); }
      h1 { font: 700 18px/1.2 Montserrat, system-ui, sans-serif; margin: 0 0 4px; letter-spacing: -.01em; }
      .muted { color: #6b6b6b; margin: 0; }
      .status { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: #6b6b6b; margin: 10px 0 14px; }
      .dot { width: 8px; height: 8px; border-radius: 4px; background: #bbb; }
      .dot.online { background: #ff2d95; box-shadow: 0 0 0 4px rgba(255,45,149,.15); }
      .qr { display: grid; place-items: center; padding: 12px; border: 1px solid #ececec; border-radius: 16px; }
      .qr svg { width: 200px; height: 200px; }
      .card { border: 1px solid #ececec; border-radius: 16px; padding: 14px; margin-top: 12px; }
      .card img { width: 128px; height: 128px; display: block; margin: 0 auto 10px; }
      .row { display: flex; gap: 8px; margin-top: 8px; }
      button { font: 700 14px Lato, system-ui, sans-serif; cursor: pointer; border-radius: 999px; }
      .magic { position: relative; flex: 1; border: 0; color: #fff; padding: 12px 16px; overflow: hidden;
        background: linear-gradient(120deg, #c2006b, #ff2d95, #a23cff, #ff2d95, #c2006b); background-size: 300% 100%;
        animation: flow 6s linear infinite; }
      .magic::after { content: ""; position: absolute; inset: 0; transform: translateX(-120%);
        background: linear-gradient(100deg, transparent 30%, rgba(255,255,255,.55) 50%, transparent 70%);
        animation: shine 2.6s ease-in-out infinite; }
      .magic:disabled { opacity: .6; cursor: default; }
      .ghost { border: 1px solid #0a0a0a; background: #fff; color: #0a0a0a; padding: 11px 14px; }
      .link { border: 0; background: none; color: #0a0a0a; text-decoration: underline; padding: 0; font-weight: 400; margin-top: 12px; }
      .msg { font-size: 12px; margin-top: 8px; min-height: 1em; }
      .msg.error { color: #c00; }
      @keyframes flow { to { background-position: 300% 0; } }
      @keyframes shine { 0% { transform: translateX(-120%); } 60%, 100% { transform: translateX(120%); } }
      @keyframes twinkle { 0%, 100% { transform: scale(1) rotate(0); } 50% { transform: scale(1.15) rotate(12deg); } }
      @keyframes rise { from { opacity: 0; transform: translateY(12px) scale(.97); } }
      @media (prefers-reduced-motion: reduce) { .fab, .fab svg, .magic, .magic::after, .panel.open { animation: none; } }
    </style>
    <div class="panel" role="dialog" aria-label="Stickers con sonido">
      <h1>Stickers con sonido</h1>
      <p class="muted" id="subtitle"></p>
      <div class="status"><span class="dot"></span><span id="status-text"></span></div>
      <div id="inbox"></div>
      <div id="pair"></div>
      <button class="link" id="repair">Vincular otro teléfono</button>
    </div>
    <button class="fab" aria-label="Stickers con sonido">
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M12 2l1.9 5.6L19.5 9.5l-5.6 1.9L12 17l-1.9-5.6L4.5 9.5l5.6-1.9z"/>
        <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>
      </svg>
    </button>`;
  document.documentElement.appendChild(host);

  const $ = (sel) => root.querySelector(sel);
  const panel = $(".panel");
  let pairingUri = "";
  let configured = true;
  const objectUrls = [];

  const toggle = (open = !panel.classList.contains("open")) => panel.classList.toggle("open", open);
  $(".fab").addEventListener("click", () => toggle());

  const STATUS = {
    online: "Conectado: lo que envíes desde la app aparece acá",
    connecting: "Conectando…",
    offline: "Sin conexión con el teléfono",
    unconfigured: "Falta configurar el relay (src/config.js)",
  };

  function renderStatus(status = "connecting") {
    $(".dot").classList.toggle("online", status === "online");
    $("#status-text").textContent = STATUS[status] ?? status;
  }

  function renderPair(show) {
    const box = $("#pair");
    box.replaceChildren();
    if (!show || !pairingUri || !configured) return;
    const qr = qrcode(0, "M");
    qr.addData(pairingUri);
    qr.make();
    const wrap = document.createElement("div");
    wrap.className = "qr";
    wrap.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
    const hint = document.createElement("p");
    hint.className = "muted";
    hint.style.marginTop = "10px";
    hint.textContent = "En la app: Vincular WhatsApp Web → escaneá este código.";
    box.append(wrap, hint);
  }

  const fromBase64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

  function sendToPage(item, target) {
    const requestId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const onMessage = (event) => {
        const msg = event.data;
        if (event.source !== window || msg?.source !== TAG || msg.type !== "result" || msg.requestId !== requestId) return;
        window.removeEventListener("message", onMessage);
        msg.ok ? resolve() : reject(new Error(msg.error));
      };
      window.addEventListener("message", onMessage);
      window.postMessage(
        { source: TAG, type: "send", requestId, target, header: item.header, webp: fromBase64(item.webp), ogg: fromBase64(item.ogg) },
        location.origin,
      );
    });
  }

  async function removeFromInbox(id) {
    const { inbox = [] } = await chrome.storage.session.get("inbox");
    await chrome.storage.session.set({ inbox: inbox.filter((i) => i.id !== id) });
  }

  function renderInbox(inbox = []) {
    objectUrls.splice(0).forEach((u) => URL.revokeObjectURL(u));
    const box = $("#inbox");
    box.replaceChildren();
    $("#subtitle").textContent = inbox.length
      ? "Llegó desde tu teléfono. Abrí un chat y envialo con sonido."
      : "Creá un sticker en la app y tocá “Enviar con sonido”.";
    for (const item of inbox) {
      const card = document.createElement("div");
      card.className = "card";
      const webpUrl = URL.createObjectURL(new Blob([fromBase64(item.webp)], { type: "image/webp" }));
      const oggUrl = URL.createObjectURL(new Blob([fromBase64(item.ogg)], { type: "audio/ogg" }));
      objectUrls.push(webpUrl, oggUrl);
      card.innerHTML = `
        <img alt="Sticker">
        <div class="row"><button class="magic" data-target="open">✦ Enviar al chat abierto</button></div>
        <div class="row">
          <button class="ghost" data-play>▶ Escuchar</button>
          <button class="ghost" data-target="self">A mi chat</button>
          <button class="ghost" data-discard aria-label="Descartar">✕</button>
        </div>
        <div class="msg" role="status"></div>`;
      card.querySelector("img").src = webpUrl;
      const audio = new Audio(oggUrl);
      const msg = card.querySelector(".msg");
      card.querySelector("[data-play]").addEventListener("click", () => {
        audio.currentTime = 0;
        audio.play().catch(() => {});
      });
      card.querySelector("[data-discard]").addEventListener("click", () => removeFromInbox(item.id));
      for (const button of card.querySelectorAll("[data-target]")) {
        button.addEventListener("click", async () => {
          const buttons = card.querySelectorAll("button");
          buttons.forEach((b) => (b.disabled = true));
          msg.className = "msg";
          msg.textContent = "Enviando con sonido…";
          try {
            await sendToPage(item, button.dataset.target);
            msg.textContent = "¡Enviado!";
            setTimeout(() => removeFromInbox(item.id), 1200);
          } catch (e) {
            msg.className = "msg error";
            msg.textContent = e.message;
            buttons.forEach((b) => (b.disabled = false));
          }
        });
      }
      box.append(card);
    }
    renderPair(inbox.length === 0);
  }

  $("#repair").addEventListener("click", async () => {
    const res = await chrome.runtime.sendMessage({ type: "repair" });
    pairingUri = res.uri;
    configured = res.configured;
    renderPair(true);
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "session") return;
    if (changes.status) renderStatus(changes.status.newValue);
    if (changes.inbox) renderInbox(changes.inbox.newValue);
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === "toggle-panel") toggle();
    if (msg?.type === "open-panel") toggle(true);
  });

  (async () => {
    const res = await chrome.runtime.sendMessage({ type: "hello" });
    pairingUri = res.uri;
    configured = res.configured;
    const { status, inbox } = await chrome.storage.session.get(["status", "inbox"]);
    renderStatus(configured ? status : "unconfigured");
    renderInbox(inbox);
  })();
  // Despierta al fondo si Chrome lo suspendió (reconecta con el relay).
  setInterval(() => chrome.runtime.sendMessage({ type: "hello" }).catch(() => {}), 60_000);
})();
