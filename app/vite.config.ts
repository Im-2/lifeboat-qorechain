import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Fully static: the app talks to the public diana endpoints (EVM JSON-RPC, REST and
// Comet RPC all send CORS headers), so there is no proxy and no backend.
// `base` is relative so the build works from any path (GitHub Pages, IPFS, a file server).
export default defineConfig({
  base: "./",
  plugins: [react()],
  server: { port: 5173, fs: { allow: [".."] } },
  build: { target: "es2022", chunkSizeWarningLimit: 4000 },
});
