import type { UserConfig } from "tsdown";

// 库构建：按源码逐文件输出到 dist，`.d.ts` 由 isolatedDeclarations 生成；依赖外部化。wasm 由 scripts/build.ts
// 在之后放进 dist/ghostty-vt.wasm（clean 只在这一步之前清 dist）。
const config: UserConfig = {
  entry: ["src/**/*.ts", "!src/**/*.test.ts"],
  outDir: "dist",
  format: "esm",
  platform: "neutral",
  unbundle: true,
  dts: true,
  deps: { neverBundle: true },
  fixedExtension: false,
  clean: true,
};

export default config;
