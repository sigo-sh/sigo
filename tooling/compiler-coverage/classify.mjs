// React Compiler 是否真的跑过某个文件的判据 + 仓库根路径解析——两壳共用，
// 纯静态（不跑浏览器、不接 DevTools）。
import path from "node:path";
import { fileURLToPath } from "node:url";

export const repositoryRoot = fileURLToPath(new URL("../..", import.meta.url));

/** Compiler 产出的 memo cache 取用点：`_c(n)` / `_c2(n)` …… */
const MEMO_CACHE_CALL = /\b_c\d*\(/g;

/**
 * 判据两条同时成立才算编译过：
 *   ① 产物 import 了 `react/compiler-runtime`（Compiler 注入的 memo cache 运行时）
 *   ② 至少有一处 `_c…(` 取用（只 import 不取用 = 没有任何组件/hook 被真正优化）
 */
export function classify(code) {
  const memoCacheCalls = (code.match(MEMO_CACHE_CALL) ?? []).length;
  return {
    compilation:
      /react\/compiler-runtime/.test(code) && memoCacheCalls > 0 ? "compiled" : "omitted",
    memoCacheCalls,
  };
}

/** 清单里的仓库相对路径 → 绝对路径。 */
export function resolveRepoFile(file) {
  return path.join(repositoryRoot, file);
}
