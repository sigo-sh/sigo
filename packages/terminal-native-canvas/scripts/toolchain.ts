import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const packageRoot: string = fileURLToPath(new URL("..", import.meta.url));

/** 原生画布只在 macOS 上编（AppKit / Metal），其他平台一律跳过。 */
export function isMacOS(): boolean {
  return process.platform === "darwin";
}

export function hasCargo(): boolean {
  try {
    execFileSync("cargo", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    // 探测：没有 cargo 就是没有工具链，调用方跳过。
    return false;
  }
}

export function cargo(args: readonly string[]): void {
  console.error(`$ cargo ${args.join(" ")}`);
  execFileSync("cargo", args, { cwd: packageRoot, stdio: "inherit" });
}
