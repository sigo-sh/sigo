// 终端 Host 的 Rust 质量门（进 `pnpm check`）：cargo fmt --check、clippy（拒绝警告）、cargo test。
//
// clippy 与 test 要编 libghostty-vt，需要 Zig 0.16。本机没装时只跑 fmt 并提示跳过了哪些（贡献者不装 Zig
// 也能跑 `pnpm check`）；CI 里缺工具链直接失败。
import { execFileSync } from "node:child_process";

import { findZig, hasCargo, packageRoot, prepareGhosttySource } from "./toolchain.ts";

function cargo(args: readonly string[], env: NodeJS.ProcessEnv = process.env) {
  console.error(`$ cargo ${args.join(" ")}`);
  execFileSync("cargo", args, { cwd: packageRoot, env, stdio: "inherit" });
}

const ci = process.env.CI !== undefined;
if (!hasCargo()) {
  if (ci) throw new Error("CI 需要 cargo 才能检查终端 Host。");
  console.error("未找到 cargo：跳过终端 Host 的 Rust 检查（fmt / clippy / test）。");
  process.exit(0);
}

cargo(["fmt", "--all", "--check"]);

const zig = findZig();
if (!zig) {
  if (ci) throw new Error("CI 需要 Zig 0.16 才能检查终端 Host。");
  console.error("未找到 Zig 0.16：跳过终端 Host 的 clippy 与 cargo test（只跑了 fmt）。");
  process.exit(0);
}

const env = { ...process.env, GHOSTTY_SRC: await prepareGhosttySource(), ZIG: zig };
cargo(["clippy", "--locked", "--workspace", "--all-targets", "--", "-D", "warnings"], env);
cargo(["test", "--locked", "--workspace"], env);
