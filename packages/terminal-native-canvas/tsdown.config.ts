import type { UserConfig } from "tsdown";

// 库与原型构建：src 逐文件输出到 dist（node 入口），prototype/ 的 Electron 主进程与 preload 一起出到 dist/prototype。
// 原生模块由 scripts/build.ts 在之后放进 dist/native/<平台>-<架构>/（clean 只在这一步之前清 dist）。
const config: UserConfig[] = [
  {
    entry: ["src/**/*.ts", "!src/**/*.test.ts"],
    outDir: "dist",
    format: "esm",
    platform: "node",
    unbundle: true,
    dts: true,
    deps: { neverBundle: true },
    fixedExtension: false,
    clean: true,
  },
  {
    entry: { main: "prototype/main.ts" },
    outDir: "dist/prototype",
    format: "esm",
    platform: "node",
    dts: false,
    deps: { neverBundle: true },
    fixedExtension: false,
    clean: false,
  },
  {
    entry: { preload: "prototype/preload.cts" },
    outDir: "dist/prototype",
    format: "cjs",
    platform: "node",
    dts: false,
    deps: { neverBundle: true },
    clean: false,
  },
];

export default config;
