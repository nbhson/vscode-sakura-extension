import { defineConfig } from "vite";

// ws optionally requires native helpers — keep them out of the main bundle.
export default defineConfig({
  build: {
    rollupOptions: {
      external: ["bufferutil", "utf-8-validate"],
    },
  },
});
