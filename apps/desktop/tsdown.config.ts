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
  // Companion 与终端 Host 各在一个 utility process 里，单独加载 companion-process.js / terminal-host-process.js。
  {
    ...shared,
    entry: ["src/main.ts", "src/companion-process.ts", "src/terminal-host-process.ts"],
    format: "esm",
    clean: true,
  },
  { ...shared, entry: ["src/preload.cts"], format: "cjs", clean: false },
]);
