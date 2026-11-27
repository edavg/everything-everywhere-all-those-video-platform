// Plataformas soportadas y detección a partir de lo que se pega. La usan el cliente (para
// mostrar el logo al instante) y el servidor (para validar antes de ejecutar yt-dlp).

export const PLATFORMS = [
  { id: "youtube", name: "YouTube", domains: ["youtube.com", "youtu.be"] },
  { id: "tiktok", name: "TikTok", domains: ["tiktok.com"] },
  { id: "instagram", name: "Instagram", domains: ["instagram.com", "instagr.am"] },
  { id: "facebook", name: "Facebook", domains: ["facebook.com", "fb.watch", "fb.com"] },
  // Sin t.co: es un acortador que puede redirigir a cualquier sitio.
  { id: "x", name: "X (Twitter)", domains: ["x.com", "twitter.com"] },
] as const;

export type Platform = (typeof PLATFORMS)[number];
export type PlatformId = Platform["id"];

/** "YouTube, TikTok, Instagram, Facebook o X (Twitter)" */
export const PLATFORM_NAMES = new Intl.ListFormat("es", { type: "disjunction" }).format(
  PLATFORMS.map((p) => p.name),
);

export type Detection =
  | { kind: "empty" }
  | { kind: "invalid" }
  | { kind: "unsupported"; host: string }
  | { kind: "supported"; platform: Platform; url: string };

// Las apps comparten texto + enlace ("Mira este video… https://vm.tiktok.com/…").
const URL_IN_TEXT = /https?:\/\/[^\s<>"']+/i;

export function detect(text: string): Detection {
  const trimmed = text.trim();
  if (!trimmed) return { kind: "empty" };

  const candidate = trimmed.match(URL_IN_TEXT)?.[0] ?? trimmed;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`);
  } catch {
    return { kind: "invalid" };
  }
  const host = url.hostname.toLowerCase();
  if (!host.includes(".")) return { kind: "invalid" };

  const platform = PLATFORMS.find((p) =>
    p.domains.some((d) => host === d || host.endsWith(`.${d}`)),
  );
  return platform
    ? { kind: "supported", platform, url: url.href }
    : { kind: "unsupported", host };
}
