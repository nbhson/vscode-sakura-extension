import { defineConfig } from "vite";
import path from "node:path";

// Serve repo-level assets/ (sprite sheets + metadata.json) at /characters/…
export default defineConfig({
  publicDir: path.resolve(__dirname, "../../assets"),
});
