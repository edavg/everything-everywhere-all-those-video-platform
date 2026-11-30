import { initBotId } from "botid/client/core";

// Marca las peticiones del navegador para que las rutas de la API puedan rechazar bots (checkBotId).
initBotId({
  protect: [
    { path: "/api/info", method: "POST" },
    { path: "/api/download", method: "POST" },
  ],
});
