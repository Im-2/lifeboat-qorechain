import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { docsPlugin } from "./scripts/docsPlugin";

// Fully static, served from "/" (Vercel; vercel.json rewrites every route to index.html).
// The app talks only to the public diana endpoints (EVM JSON-RPC, REST and Comet RPC all
// send CORS headers): no proxy, no backend, no secrets, no .env.
export default defineConfig({
  base: "/",
  plugins: [docsPlugin(), react()],
  server: { port: 5173 },
  build: { target: "es2022", chunkSizeWarningLimit: 4000 },
});
