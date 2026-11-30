import Image from "next/image";
import { PLATFORMS } from "@/lib/platforms";
import { MAX_CLIP_SECONDS } from "@/lib/time-range";
import { Downloader } from "./downloader";
import { PlatformLogo } from "./logos";
import styles from "./page.module.css";

// "YouTube, TikTok, Instagram, Facebook o X (Twitter)" con el logo delante de cada nombre. Las comas y la "o"
// salen de Intl, igual que en el resto de la app.
const platformList = new Intl.ListFormat("es", { type: "disjunction" })
  .formatToParts(PLATFORMS.map((p) => p.name))
  .map((part, i) => {
    if (part.type === "literal") return part.value;
    const platform = PLATFORMS.find((p) => p.name === part.value)!;
    return (
      <span key={i} className={styles.platform}>
        <PlatformLogo platform={platform.id} className={styles.platformLogo} />
        {platform.name}
      </span>
    );
  });

// Componente de servidor: el texto se prerenderiza; solo <Downloader> se hidrata en el cliente.
export default function Home() {
  return (
    <main className={styles.main}>
      <header className={styles.header}>
        <Image src="/icon.svg" alt="" width={64} height={64} className={styles.logo} priority />
        <h1 className={styles.title}>Descarga videos</h1>
        <p className={styles.subtitle}>
          Pega un enlace de {platformList}. Elige el recorte y el tramo, y te lo damos en MP4.
        </p>
      </header>

      <Downloader />

      <footer className={styles.footer}>
        Tramos de hasta {MAX_CLIP_SECONDS / 60} minutos. Descarga solo contenido que tengas
        derecho a usar.
      </footer>
    </main>
  );
}
