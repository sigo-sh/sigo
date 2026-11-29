import type { UserConfig } from "tsdown";

// 库构建：逐文件输出到 dist；Worker 入口 dist/worker.js 由 client.js 以 `new URL("./worker.js", import.meta.url)`
// 引用，使用方的 Vite 把它连同 `#wasm`（wasm-bindgen 生成的胶水与 .wasm）一起打成独立 Worker。
// wasm 由 scripts/build.ts 在之后生成到 wasm/（tsdown 的 clean 只清 dist）。
const config: UserConfig = {
  entry: ["src/**/*.ts", "!src/**/*.test.ts", "!src/testing/**", "!src/**/*.d.ts"],
  outDir: "dist",
  format: "esm",
  platform: "neutral",
  unbundle: true,
  dts: true,
  // `#wasm` 留给使用方按 package.json imports 解析：胶水里 `new URL("…_bg.wasm", import.meta.url)` 要与 .wasm 同目录。
  deps: { neverBundle: [/^[^./]/] },
  fixedExtension: false,
  clean: true,
};

export default config;
