import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    host: "127.0.0.1",
    port: 1420,
    strictPort: true,
    fs: {
      deny: [
        ".env",
        ".env.*",
        "*.{crt,pem}",
        "**/.git/**",
        "**/src-tauri/**",
        "**/artifacts/**",
        decodeURIComponent(
          new URL("./tmp/**", import.meta.url).pathname,
        ).replace(/^\/(?=[A-Za-z]:)/, ""),
      ],
    },
  },
  build: { target: ["safari16", "chrome110"] },
  test: { environment: "jsdom", include: ["src/**/*.test.{ts,tsx}"] },
});
