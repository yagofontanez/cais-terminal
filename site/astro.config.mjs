import { fileURLToPath } from "node:url";
import { defineConfig } from "astro/config";

// The sky and the city are the app's own code. Only what listens to the music needs the app, so it stays still here.
const pulse = fileURLToPath(new URL("./src/lib/pulse.ts", import.meta.url));

export default defineConfig({
  site: "https://caisterminal.online",
  server: { port: 4321 },
  devToolbar: { enabled: false },
  vite: {
    plugins: [{ name: "without-the-app", enforce: "pre", resolveId: (id) => (id === "./pulse" ? pulse : null) }],
    server: { fs: { allow: [".."] } },
  },
});
