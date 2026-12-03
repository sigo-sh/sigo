// wasm 发布物清单（wasm.json）与预编译下载。只在构建脚本里用，不进运行时。
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { sha256, type BuildInputs } from "./toolchain.ts";

/**
 * wasm.json：一次发布（GitHub Release tag）的 wasm 摘要，以及编它时的构建输入身份。
 * 由 `.github/workflows/terminal-vt-wasm.yml` 产出并发布；本地 `node scripts/build.ts --update` 改写。
 */
export interface WasmManifest extends BuildInputs {
  readonly release: string;
  readonly sha256: string;
}

const HEX64 = /^[0-9a-f]{64}$/;

export function readManifest(root: string): WasmManifest {
  const raw: unknown = JSON.parse(readFileSync(join(root, "wasm.json"), "utf8"));
  if (
    typeof raw !== "object" ||
    raw === null ||
    !("release" in raw && typeof raw.release === "string") ||
    !("ghosttyCommit" in raw && typeof raw.ghosttyCommit === "string") ||
    !("searchExtensionSha256" in raw && typeof raw.searchExtensionSha256 === "string") ||
    !("wasmExtensionSha256" in raw && typeof raw.wasmExtensionSha256 === "string") ||
    !("sha256" in raw && typeof raw.sha256 === "string") ||
    ![raw.searchExtensionSha256, raw.wasmExtensionSha256, raw.sha256].every((value) =>
      HEX64.test(value),
    )
  )
    throw new Error(
      "wasm.json 需要 release、ghosttyCommit 与 searchExtensionSha256 / wasmExtensionSha256 / sha256。",
    );
  return {
    release: raw.release,
    ghosttyCommit: raw.ghosttyCommit,
    searchExtensionSha256: raw.searchExtensionSha256,
    wasmExtensionSha256: raw.wasmExtensionSha256,
    sha256: raw.sha256,
  };
}

export function writeManifest(root: string, manifest: WasmManifest): void {
  writeFileSync(join(root, "wasm.json"), `${JSON.stringify(manifest, null, 2)}\n`);
}

/** 清单记录的构建输入与当前源码不一致时给出原因。 */
export function staleReason(manifest: WasmManifest, inputs: BuildInputs): string | undefined {
  if (manifest.ghosttyCommit !== inputs.ghosttyCommit)
    return `wasm.json 的 Ghostty ${manifest.ghosttyCommit.slice(0, 8)} 与锁定的 ${inputs.ghosttyCommit.slice(0, 8)} 不一致`;
  if (manifest.searchExtensionSha256 !== inputs.searchExtensionSha256)
    return "wasm.json 的搜索补丁摘要与当前补丁不一致";
  if (manifest.wasmExtensionSha256 !== inputs.wasmExtensionSha256)
    return "wasm.json 的 wasm 扩展摘要与 zig/sigo_vt.zig 不一致";
  return undefined;
}

/** 产物必须带 Sigo 扩展与搜索补丁的导出，且不需要任何导入（解析 worker 里没有宿主函数）。 */
export function verifyWasm(bytes: Uint8Array): string | undefined {
  let module: WebAssembly.Module;
  try {
    module = new WebAssembly.Module(new Uint8Array(bytes));
  } catch (error) {
    return `不是有效的 wasm：${error instanceof Error ? error.message : String(error)}`;
  }
  const exports = new Set(WebAssembly.Module.exports(module).map((entry) => entry.name));
  for (const name of [
    "memory",
    "sigo_vt_new",
    "sigo_vt_capture",
    "sigo_vt_search",
    "sigo_ghostty_search_set_case_sensitive_needle_v1",
  ])
    if (!exports.has(name)) return `缺少导出 ${name}`;
  if (WebAssembly.Module.imports(module).length > 0) return "wasm 不应有导入";
  return undefined;
}

/** 原子写入：先写临时文件再改名。 */
export function publish(bytes: Uint8Array, destination: string): void {
  const parent = dirname(destination);
  mkdirSync(parent, { recursive: true });
  const staging = mkdtempSync(join(parent, ".vt-"));
  try {
    const file = join(staging, "ghostty-vt.wasm");
    writeFileSync(file, bytes);
    renameSync(file, destination);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

/** 默认发布处：仓库的 GitHub Releases，路径为 `<base>/<release>/ghostty-vt.wasm`。 */
export const DEFAULT_PREBUILD_BASE = "https://github.com/sigo-sh/sigo/releases/download";

export type PrebuildResult =
  | { readonly kind: "cached" | "downloaded"; readonly bytes: Uint8Array }
  | { readonly kind: "missing"; readonly reason: string };

/** 按清单取预编译 wasm：缓存摘要相符就用，否则下载并核对 sha256。`base` 可以是 http(s) 地址或本地目录。 */
export async function fetchPrebuild(
  root: string,
  manifest: WasmManifest,
  inputs: BuildInputs,
  base: string = DEFAULT_PREBUILD_BASE,
): Promise<PrebuildResult> {
  const stale = staleReason(manifest, inputs);
  if (stale) return { kind: "missing", reason: stale };
  const cache = join(root, "prebuilds", "ghostty-vt.wasm");
  if (existsSync(cache)) {
    const bytes = readFileSync(cache);
    if (sha256(bytes) === manifest.sha256) return { kind: "cached", bytes };
  }
  const file = `${manifest.release}/ghostty-vt.wasm`;
  let bytes: Uint8Array;
  try {
    if (/^https?:\/\//.test(base)) {
      const response = await fetch(`${base.replace(/\/$/, "")}/${file}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      bytes = new Uint8Array(await response.arrayBuffer());
    } else bytes = readFileSync(join(base, file));
  } catch (error) {
    return {
      kind: "missing",
      reason: `下载 ${file} 失败：${error instanceof Error ? error.message : String(error)}`,
    };
  }
  const actual = sha256(bytes);
  if (actual !== manifest.sha256)
    return {
      kind: "missing",
      reason: `${file} 校验和不符：期望 ${manifest.sha256}，实际 ${actual}`,
    };
  const invalid = verifyWasm(bytes);
  if (invalid) return { kind: "missing", reason: invalid };
  publish(bytes, cache);
  return { kind: "downloaded", bytes };
}
