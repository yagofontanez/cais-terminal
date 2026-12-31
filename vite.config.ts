import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 1437, strictPort: true, watch: { ignored: ["**/src-tauri/**", "**/site/**"] } },
  optimizeDeps: { entries: ["index.html"] }, // site/ is another project
  build: { target: "safari16", chunkSizeWarningLimit: 1200 },
});
