import { defineConfig } from "vitest/config";

export default defineConfig({
  build: {
    // The devices of the owner are recent.
    target: ["safari18", "chrome130", "firefox130"],
    // The security policy of the site refuses files written inside the page.
    assetsInlineLimit: 0,
    modulePreload: false,
  },
  server: { proxy: { "/api": "http://127.0.0.1:8000" } },
  test: { environment: "jsdom", setupFiles: "src/test/setup.ts" },
});
