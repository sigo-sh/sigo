// pnpm build 第二步：原生画布原型（SIGO-190，不采用，见 ADR-0019）默认不编，只有 SIGO_NATIVE_CANVAS_BUILD=1 时
// 在 macOS 上用 cargo 编 `native` feature（release），放到 dist/native/<平台>-<架构>/native-canvas.node。
// 默认路径与 check:full 因此不依赖渲染器 crate 的接口；非 macOS 或缺 cargo 时也跳过并说明，不让构建失败。
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { cargo, hasCargo, isMacOS, nativeRequested, packageRoot } from "./toolchain.ts";

if (!nativeRequested()) {
  console.error("原生画布原型默认不编（要用时 SIGO_NATIVE_CANVAS_BUILD=1 pnpm build）：跳过。");
  process.exit(0);
}
if (!isMacOS()) {
  console.error(`原生画布只在 macOS 上构建，当前 ${process.platform}：跳过。`);
  process.exit(0);
}
if (!hasCargo()) {
  console.error("未找到 cargo：跳过原生画布构建（原型不可用，其余照常）。");
  process.exit(0);
}
// 不加 --locked：渲染器 crate 是路径依赖，它改依赖时这里的 Cargo.lock 会过期。
cargo(["build", "--release", "-p", "sigo-native-canvas", "--features", "native"]);
const out = join(packageRoot, "dist", "native", `${process.platform}-${process.arch}`);
mkdirSync(out, { recursive: true });
copyFileSync(
  join(packageRoot, "target", "release", "libsigo_native_canvas.dylib"),
  join(out, "native-canvas.node"),
);
console.error(`原生画布 → ${join(out, "native-canvas.node")}`);
