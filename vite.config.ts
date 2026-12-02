import { defineConfig } from "vite";

// GitHub Pages: set base to "/toy-cash-register/" when deploying from project pages.
// Override with VITE_BASE=/ for custom domain or local absolute paths.
const base = process.env.VITE_BASE ?? "/toy-cash-register/";

export default defineConfig({
  base,
  build: {
    outDir: "dist",
    sourcemap: true,
  },
  server: {
    host: true,
    port: 5173,
  },
});
