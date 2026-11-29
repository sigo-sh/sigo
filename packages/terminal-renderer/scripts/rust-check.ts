// 终端渲染器的 Rust 质量门（进 `pnpm check`）：cargo fmt --check、原生与 wasm32 两个目标的 clippy（拒绝警告）、
// cargo test（原生：帧解码、颜色、图集、场景）。缺 cargo 或 wasm32 目标时本机跳过并说明，CI 直接失败。
import { execFileSync } from "node:child_process";

import { WASM_TARGET, hasCargo, hasWasmTarget, packageRoot } from "./toolchain.ts";

function cargo(args: readonly string[]) {
  console.error(`$ cargo ${args.join(" ")}`);
  execFileSync("cargo", args, { cwd: packageRoot, stdio: "inherit" });
}

const ci = process.env.CI !== undefined;
if (!hasCargo()) {
  if (ci) throw new Error("CI 需要 cargo 才能检查终端渲染器。");
  console.error("未找到 cargo：跳过终端渲染器的 Rust 检查（fmt / clippy / test）。");
  process.exit(0);
}

cargo(["fmt", "--all", "--check"]);
cargo(["clippy", "--locked", "--workspace", "--all-targets", "--", "-D", "warnings"]);
cargo(["test", "--locked", "--workspace"]);
if (!hasWasmTarget()) {
  if (ci) throw new Error(`CI 需要 ${WASM_TARGET} 目标才能检查终端渲染器。`);
  console.error(
    `未装 ${WASM_TARGET}（rustup target add ${WASM_TARGET}）：跳过 wasm 形态的 clippy。`,
  );
  process.exit(0);
}
cargo(["clippy", "--locked", "--workspace", "--target", WASM_TARGET, "--", "-D", "warnings"]);
