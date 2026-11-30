import { withBotId } from "botid/next/config";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // /api/info y /api/download ejecutan yt-dlp y ffmpeg como procesos: hay que empaquetarlos con sus funciones.
  outputFileTracingIncludes: {
    "/api/*": ["./bin/**/*"],
  },
};

export default withBotId(nextConfig);
