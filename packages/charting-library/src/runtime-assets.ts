// 提供给 apps/web 的 rsbuild `output.copy` 使用的拷贝模式
// 字段语义对齐 rspack.CopyRspackPluginOptions['patterns']

import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const VENDOR_ROOT = resolve(here, "../vendor");

export interface CopyPattern {
  from: string;
  to: string;
  globOptions?: {
    ignore?: string[];
  };
}

/**
 * 当前生效的 vendor 目录拷贝模式。
 * 升级 vendor 时只需改 `from` 指向新版本目录（如 `v27`）。
 */
export const STATIC_COPY_PATTERNS: CopyPattern[] = [
  {
    from: resolve(VENDOR_ROOT, "v27"),
    to: "chart_library",
    globOptions: {
      // 仅 runtime 需要的资源进 dist；类型定义、vendor manifest、datafeeds 源码不进
      ignore: ["**/*.d.ts", "**/package.json", "**/datafeeds/**"],
    },
  },
];
