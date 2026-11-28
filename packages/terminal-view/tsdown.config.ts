import type { UserConfig } from "tsdown";

// 库构建：按源码目录逐文件输出到 dist（exports 路径不变）；.d.ts 由 Oxc isolatedDeclarations 生成；
// 依赖一律外部化，运行时按 exports 解析。
const config: UserConfig = {
  entry: ["src/**/*.ts", "!src/**/*.test.ts", "!src/testing/**", "!src/**/*.d.ts"],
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
