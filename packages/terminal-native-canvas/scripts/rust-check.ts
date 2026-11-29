// 原生画布的 Rust 质量门（进 pnpm check）：cargo fmt --check，再对默认 feature（平台无关的按键编码、布局换算、
// 预编辑编码）跑 clippy（拒绝警告）与 cargo test。AppKit / Metal 部分在 `native` feature 里，只有
// SIGO_NATIVE_CANVAS_BUILD=1 且在 macOS 上时才 clippy，原型不采用（ADR-0019），渲染器改接口不挡质量门。
// 缺 cargo 时跳过。不加 --locked：渲染器 crate 是路径依赖，它改依赖时这里的 Cargo.lock 会过期。
import { cargo, hasCargo, isMacOS, nativeRequested } from "./toolchain.ts";

if (!hasCargo()) {
  console.error("未找到 cargo：跳过原生画布的 Rust 检查。");
  process.exit(0);
}
cargo(["fmt", "--all", "--check"]);
cargo(["clippy", "--workspace", "--all-targets", "--", "-D", "warnings"]);
cargo(["test", "--workspace"]);
if (nativeRequested() && isMacOS())
  cargo(["clippy", "--workspace", "--all-targets", "--features", "native", "--", "-D", "warnings"]);
