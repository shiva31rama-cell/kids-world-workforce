import { defineConfig } from "vite";
import dyadComponentTagger from "@dyad-sh/react-vite-component-tagger";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { execFileSync } from "node:child_process";

import { nitro } from "nitro/vite";

function gitValue(args: string[], fallback: string): string {
  try {
    return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || fallback;
  } catch {
    return fallback;
  }
}

const buildRef = process.env.GITHUB_REF_NAME || process.env.VITE_BUILD_REF || gitValue(["branch", "--show-current"], "detached");
const buildCommit = (process.env.GITHUB_SHA || process.env.VITE_BUILD_SHA || gitValue(["rev-parse", "--short=12", "HEAD"], "unknown")).slice(0, 12);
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
