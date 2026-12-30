import { defineConfig } from "astro/config";

export default defineConfig({
  output: "static",
  // A CSP só aceita scripts e estilos do próprio site: nada pode sair embutido no HTML.
  build: { inlineStylesheets: "never" },
  devToolbar: { enabled: false },
  vite: {
    build: { assetsInlineLimit: 0 },
    server: { proxy: { "/api": "http://localhost:8787" } },
  },
});
