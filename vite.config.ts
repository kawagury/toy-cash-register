import { readFileSync } from "node:fs";
import { defineConfig } from "vite";

// GitHub Pages: set base to "/toy-cash-register/" when deploying from project pages.
// Override with VITE_BASE=/ for custom domain or local absolute paths.
const base = process.env.VITE_BASE ?? "/toy-cash-register/";

const { version } = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf-8"),
) as { version: string };

export default defineConfig({
  base,
  define: {
    // ビルド／dev とも package.json の semver を静的に埋め込む
    __APP_VERSION__: JSON.stringify(version),
  },
  build: {
    outDir: "dist",
    sourcemap: true,
  },
  server: {
    host: true,
    port: 5173,
  },
});
