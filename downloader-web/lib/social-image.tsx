import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";

// Se leen al cargar el módulo y no dentro de la función: así Next.js genera las imágenes en el build
// y las sirve estáticas desde la CDN, en vez de ejecutar una función en cada visita de un bot de redes.
const [logo, regular, bold] = await Promise.all([
  readFile(join(process.cwd(), "app/icon.svg")),
  readFile(join(process.cwd(), "assets/fonts/montserrat-regular.ttf")),
  readFile(join(process.cwd(), "assets/fonts/montserrat-bold.ttf")),
]);
const logoSrc = `data:image/svg+xml;base64,${logo.toString("base64")}`;

export function createSocialImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 24,
          background: "#fbfafb",
          color: "#151418",
          fontFamily: "Montserrat",
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={logoSrc} alt="" width={128} height={128} />
        <span style={{ fontSize: 64, fontWeight: 700, letterSpacing: -2 }}>
          Descarga videos
        </span>
        <span style={{ fontSize: 25, color: "#6e6b75", fontWeight: 400 }}>
          Pega un enlace, elige el recorte y guarda tu video en MP4.
        </span>
      </div>
    ),
    {
      width: 1200,
      height: 630,
      fonts: [
        { name: "Montserrat", data: regular, weight: 400, style: "normal" },
        { name: "Montserrat", data: bold, weight: 700, style: "normal" },
      ],
    },
  );
}
