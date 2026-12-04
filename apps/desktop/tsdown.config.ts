import { defineConfig } from "tsdown";

// The main process is ESM; sandbox preload only supports CommonJS and outputs preload.cjs separately.
// Desktop does not publish exports or emit .d.ts files.
const shared = {
  outDir: "dist",
  platform: "node",
  unbundle: true,
  dts: false,
  deps: { neverBundle: true },
  fixedExtension: false,
} as const;

export default defineConfig([
  // The managed Companion runs in a utility process and loads companion-process.js separately.
  {
    ...shared,
    entry: ["src/main.ts", "src/companion-process.ts"],
    format: "esm",
    clean: true,
  },
  { ...shared, entry: ["src/preload.cts"], format: "cjs", clean: false },
]);
