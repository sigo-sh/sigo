// 原生画布的 Rust 质量门（进 pnpm check）：cargo fmt --check、clippy（拒绝警告）、cargo test。
// 平台无关的部分（按键编码、布局换算、预编辑编码）在任何平台都编译测试；AppKit / Metal 部分只在 macOS 编。
// 缺 cargo 时跳过（原型不阻塞质量门，CI 也一样）。
import { cargo, hasCargo } from "./toolchain.ts";

if (!hasCargo()) {
  console.error("未找到 cargo：跳过原生画布的 Rust 检查。");
  process.exit(0);
}
cargo(["fmt", "--all", "--check"]);
cargo(["clippy", "--locked", "--workspace", "--all-targets", "--", "-D", "warnings"]);
cargo(["test", "--locked", "--workspace"]);
