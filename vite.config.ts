import { defineConfig } from "vite";
import dyadComponentTagger from "@dyad-sh/react-vite-component-tagger";
import react from "@vitejs/plugin-react-swc";
import path from "path";

import { nitro } from "nitro/vite";

const buildRef = process.env.GITHUB_REF_NAME || process.env.VITE_BUILD_REF || "local";
const buildCommit = (process.env.GITHUB_SHA || process.env.VITE_BUILD_SHA || `dev-${Date.now().toString(36)}`).slice(0, 12);
const appBuildId = `${buildRef}@${buildCommit}`;

export default defineConfig(() => ({
  define: {
    __APP_BUILD_ID__: JSON.stringify(appBuildId),
  },
  server: {
    host: "::",
    port: 8080,
  },
  plugins: [dyadComponentTagger(), react(), nitro()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
}));
