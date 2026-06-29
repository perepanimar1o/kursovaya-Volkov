import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// В dev фронтенд на :5173, а Worker (API) — на :8787 через `wrangler dev`.
// Прокси перенаправляет /api на Worker, поэтому в коде всегда один путь — /api.
export default defineConfig({
  plugins: [react()],
  server: { proxy: { "/api": "http://localhost:8787" } },
});
