import type { Metadata, Viewport } from "next";
import { Lato, Montserrat } from "next/font/google";
import "./globals.css";

const montserrat = Montserrat({
  variable: "--font-montserrat",
  subsets: ["latin"],
});

const lato = Lato({
  variable: "--font-lato",
  subsets: ["latin"],
  weight: ["400", "700"],
});

const title = "Descarga videos de YouTube, TikTok e Instagram en MP4";
const description =
  "Descarga videos de YouTube, TikTok, Instagram, Facebook y X (Twitter). Pega el enlace, elige el recorte y guarda tu video en MP4.";

export const metadata: Metadata = {
  title,
  description,
  applicationName: "Descarga videos",
  openGraph: {
    type: "website",
    locale: "es_ES",
    siteName: "Descarga videos",
    title,
    description,
  },
  twitter: {
    card: "summary_large_image",
    title,
    description,
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
    },
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fbfafb" },
    { media: "(prefers-color-scheme: dark)", color: "#0f0e11" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="es" className={`${montserrat.variable} ${lato.variable}`}>
      <body>{children}</body>
    </html>
  );
}
