import fs from "node:fs";
import path from "node:path";

import { defineConfig } from "tsup";

const root = path.resolve(__dirname);

const TYPESCRIPT_SOURCE_PATTERN = /\.tsx?$/;
const NON_PRODUCTION_SOURCE_PATTERN =
  /\.(?:bench(?:mark)?|card|e2e|fixtures?|mocks?|spec|stories?|test)\.tsx?$|\.d\.ts$/;

export const isProductionEntryFile = (file: string): boolean =>
  TYPESCRIPT_SOURCE_PATTERN.test(file) && !NON_PRODUCTION_SOURCE_PATTERN.test(file);

const collectFiles = (dir: string): string[] => {
  const abs = path.join(root, dir);
  if (!fs.existsSync(abs)) return [];
  return fs
    .readdirSync(abs)
    .filter(isProductionEntryFile)
    .map((file) => path.join(dir, file));
};

// 把 src 下的多入口收集为对象形式，保持 dist 目录结构与 src 一致
export const buildEntry = () => {
  const entries: Record<string, string> = {
    index: "src/index.ts",
    "chart/index": "src/chart/index.ts",
    // motion（ADR-0022 动画 seam barrel）——sibling 目录，须与 ui/chart/hooks/lib 一样产出，
    // 否则 dist/motion/*.d.ts 缺失 → web 的 tsc -b composite reference 报 TS6305。
    "motion/index": "src/motion/index.ts",
  };

  for (const f of collectFiles("src/ui")) {
    const name = f.replace(/^src\//, "").replace(/\.(tsx?|ts)$/, "");
    entries[name] = f;
  }
  for (const f of collectFiles("src/chart")) {
    if (f.endsWith("/index.ts") || f.endsWith("/index.tsx")) continue;
    const name = f.replace(/^src\//, "").replace(/\.(tsx?|ts)$/, "");
    entries[name] = f;
  }
  for (const f of collectFiles("src/hooks")) {
    const name = f.replace(/^src\//, "").replace(/\.(tsx?|ts)$/, "");
    entries[name] = f;
  }
  for (const f of collectFiles("src/lib")) {
    const name = f.replace(/^src\//, "").replace(/\.(tsx?|ts)$/, "");
    entries[name] = f;
  }

  return entries;
};

export default defineConfig({
  entry: buildEntry(),
  tsconfig: "tsconfig.build.json",
  format: ["esm"],
  dts: true,
  outDir: "dist",
  sourcemap: true,
  clean: true,
  splitting: false,
  treeshake: false,
  // peer 依赖与自我引用都标记为 external，保留 import 字符串
  external: ["react", "react-dom", "react-hook-form", "react-router-dom", /^@sigla\/uikit/],
  // 把 styles 目录原样拷贝到 dist/styles
  async onSuccess() {
    const src = path.join(root, "src/styles");
    const dst = path.join(root, "dist/styles");
    if (fs.existsSync(src)) {
      fs.mkdirSync(dst, { recursive: true });
      for (const file of fs.readdirSync(src)) {
        fs.copyFileSync(path.join(src, file), path.join(dst, file));
      }
    }
  },
});
