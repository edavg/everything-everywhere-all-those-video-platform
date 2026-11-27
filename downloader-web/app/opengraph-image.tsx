import { createSocialImage } from "@/lib/social-image";

export const alt =
  "Descarga videos. Logo minimalista de teléfono con flecha de descarga en fucsia.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return createSocialImage();
}
