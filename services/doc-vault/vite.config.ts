import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss(), cloudflare()],
  server: { allowedHosts: [".localhost"] },
  preview: { allowedHosts: [".localhost"] },
  environments: {
    client: {
      build: {
        rollupOptions: {
          input: { app: "index.html", "viewer-md": "viewer/md.html", "viewer-epub": "viewer/epub.html" },
        },
      },
    },
  },
});
