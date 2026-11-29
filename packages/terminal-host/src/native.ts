import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { terminalHostInfoSchema, type TerminalHostInfo } from "./contract.ts";

/**
 * 加载结果：`source` 说明用的是哪一份原生模块——`env`（`SIGO_TERMINAL_HOST_NATIVE` 指定）、
 * `build`（本机装了 Zig 时 `pnpm build` 编出的 `dist/native/`）、`prebuilt`（`pnpm build` 按 prebuilds.json 下载的 `prebuilds/`）。
 */
export type LoadedTerminalHost =
  | {
      readonly kind: "loaded";
      readonly source: "env" | "build" | "prebuilt";
      readonly path: string;
      readonly info: TerminalHostInfo;
    }
  | { readonly kind: "unavailable"; readonly reason: string };

export interface LoadOptions {
  /** 包根目录；默认是本包（`dist/` 的上一级）。 */
  root?: string;
  /** `<platform>-<arch>`；默认本进程的平台。 */
  target?: string;
  env?: Record<string, string | undefined>;
  /** 加载 `.node` 文件；默认 Node 的 require（N-API 模块在 Node 与 Electron 间 ABI 兼容）。 */
  require?: (path: string) => unknown;
}

const NATIVE_FILE = "terminal-host.node";

/** 原生模块里 Host 当前导出的函数（napi-rs 把 `host_info` 导出为 `hostInfo`）。 */
function readInfo(exports: unknown): TerminalHostInfo {
  if (
    typeof exports !== "object" ||
    exports === null ||
    !("hostInfo" in exports) ||
    typeof exports.hostInfo !== "function"
  )
    throw new Error("原生模块没有导出 hostInfo");
  const info = terminalHostInfoSchema.safeParse(exports.hostInfo());
  if (!info.success) throw new Error(`原生模块报出的版本不合规：${info.error.message}`);
  return info.data;
}

/**
 * 按「`SIGO_TERMINAL_HOST_NATIVE` → 本地构建 → 预编译包」找本平台的原生模块并加载，读出 Host 版本。
 * 找不到或加载失败时返回 `unavailable` 与原因，不抛错：桌面照常运行，终端走现有链路。
 */
export function loadTerminalHost({
  root = fileURLToPath(new URL("..", import.meta.url)),
  target = `${process.platform}-${process.arch}`,
  env = process.env,
  require = createRequire(import.meta.url),
}: LoadOptions = {}): LoadedTerminalHost {
  const given = env.SIGO_TERMINAL_HOST_NATIVE;
  const candidates = [
    ...(given ? [{ source: "env" as const, path: given }] : []),
    { source: "build" as const, path: join(root, "dist", "native", target, NATIVE_FILE) },
    { source: "prebuilt" as const, path: join(root, "prebuilds", target, NATIVE_FILE) },
  ];
  const found = candidates.find(
    (candidate) => candidate.source === "env" || existsSync(candidate.path),
  );
  if (!found)
    return {
      kind: "unavailable",
      reason: `${target} 没有终端 Host 预编译包，也没有本地构建（装 Zig 0.16 后运行 pnpm build，或按 README 拿预编译包）`,
    };
  try {
    return { kind: "loaded", ...found, info: readInfo(require(found.path)) };
  } catch (error) {
    return {
      kind: "unavailable",
      reason: `加载 ${found.path} 失败：${error instanceof Error ? error.message : String(error)}`,
    };
  }
}
