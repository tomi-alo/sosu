import { defineConfig } from "vite";

export default defineConfig({
  server: {
    host: "127.0.0.1",
    port: 8080,
    strictPort: true,
    fs: { allow: [".."] }, // let the page use code one folder up (spikes/spotify-match)
  },
});
