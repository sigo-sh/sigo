import type { UserConfig } from "tsdown";

// 库构建：按源码逐文件输出到 dist，`.d.ts` 由 isolatedDeclarations 生成；依赖外部化。原生模块由
// scripts/build.ts 在之后放进 dist/native/<平台>-<架构>/（clean 只在这一步之前清 dist）。
const config: UserConfig = {
  entry: ["src/**/*.ts", "!src/**/*.test.ts"],
  outDir: "dist",
  format: "esm",
  platform: "node",
  unbundle: true,
  dts: true,
  deps: { neverBundle: true },
  fixedExtension: false,
  clean: true,
  // 桌面打包只保留 workspace 产物，运行时须能校验实际加载的 addon。
  copy: ["ghostty.json"],
};

export default config;
