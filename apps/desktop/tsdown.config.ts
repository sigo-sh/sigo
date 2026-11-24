import { defineConfig } from "tsdown";

// 主进程是 ESM；sandbox preload 只支持 CommonJS，单独输出 preload.cjs。桌面不发布 exports，不产出 .d.ts。
const shared = {
  outDir: "dist",
  platform: "node",
  unbundle: true,
  dts: false,
  deps: { neverBundle: true },
  fixedExtension: false,
} as const;

export default defineConfig([
  { ...shared, entry: ["src/main.ts"], format: "esm", clean: true },
  { ...shared, entry: ["src/preload.cts"], format: "cjs", clean: false },
]);
