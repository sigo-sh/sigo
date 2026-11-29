// 渲染器 wasm 构建的工具链：cargo、wasm32-unknown-unknown 目标、与 Cargo.lock 同版本的 wasm-bindgen。
// 只在构建与 Rust 质量门里用，不进运行时。缺工具链时的本地行为与终端 Host（ADR-0017）一致：
// 本机跳过并说明（渲染器不可用，终端照常用现有渲染器），CI 一律失败。
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** 包根目录（`packages/terminal-renderer`）。 */
export const packageRoot: string = fileURLToPath(new URL("..", import.meta.url));

export const WASM_TARGET = "wasm32-unknown-unknown";

function output(command: string, args: readonly string[]): string | undefined {
  try {
    return execFileSync(command, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return undefined;
  }
}

/** cargo 可用时返回 true。 */
export function hasCargo(): boolean {
  return output("cargo", ["--version"]) !== undefined;
}

/** 当前工具链装了 wasm32-unknown-unknown 的标准库（不依赖 rustup，直接看 sysroot）。 */
export function hasWasmTarget(): boolean {
  const sysroot = output("rustc", ["--print", "sysroot"]);
  return sysroot !== undefined && existsSync(join(sysroot, "lib", "rustlib", WASM_TARGET));
}

/** Cargo.lock 里锁定的 wasm-bindgen 版本：CLI 必须与它逐字相同，否则生成的胶水和 wasm 对不上。 */
export function wasmBindgenVersion(root: string = packageRoot): string {
  const lock = readFileSync(join(root, "Cargo.lock"), "utf8");
  const match = /\[\[package\]\]\nname = "wasm-bindgen"\nversion = "([^"]+)"/.exec(lock);
  if (!match?.[1]) throw new Error("Cargo.lock 里没有 wasm-bindgen");
  return match[1];
}

function cacheRoot(): string {
  const xdg = process.env.XDG_CACHE_HOME;
  return join(xdg && xdg !== "" ? xdg : join(homedir(), ".cache"), "sigo");
}

function bindgenMatches(command: string, version: string): boolean {
  return output(command, ["--version"]) === `wasm-bindgen ${version}`;
}

/**
 * 找与锁定版本相同的 wasm-bindgen：`WASM_BINDGEN` → 缓存（`~/.cache/sigo/wasm-bindgen/<版本>`）→ PATH。
 * 都没有时用 cargo 装进缓存（首次约两分钟），装不上返回 undefined。
 */
export function ensureWasmBindgen(version: string = wasmBindgenVersion()): string | undefined {
  const root = join(cacheRoot(), "wasm-bindgen", version);
  const cached = join(
    root,
    "bin",
    process.platform === "win32" ? "wasm-bindgen.exe" : "wasm-bindgen",
  );
  for (const candidate of [process.env.WASM_BINDGEN, cached, "wasm-bindgen"]) {
    if (candidate && bindgenMatches(candidate, version)) return candidate;
  }
  console.error(`安装 wasm-bindgen-cli ${version} 到 ${root}（首次构建，约两分钟）`);
  try {
    execFileSync(
      "cargo",
      ["install", "wasm-bindgen-cli", "--version", version, "--locked", "--root", root],
      { stdio: "inherit" },
    );
  } catch {
    return undefined;
  }
  return bindgenMatches(cached, version) ? cached : undefined;
}
