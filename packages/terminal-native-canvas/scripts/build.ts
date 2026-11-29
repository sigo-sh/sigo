// pnpm build 第二步：在 macOS 上用 cargo 编原生画布（release），放到 dist/native/<平台>-<架构>/native-canvas.node。
// 原型默认不启用：非 macOS 或缺 cargo 时（CI 也一样）跳过并说明，不让构建失败；node 入口照常产出，加载时报不可用。
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { cargo, hasCargo, isMacOS, packageRoot } from "./toolchain.ts";

if (!isMacOS()) {
  console.error(`原生画布只在 macOS 上构建，当前 ${process.platform}：跳过。`);
  process.exit(0);
}
if (!hasCargo()) {
  console.error("未找到 cargo：跳过原生画布构建（原型不可用，其余照常）。");
  process.exit(0);
}
cargo(["build", "--locked", "--release", "-p", "sigo-native-canvas"]);
const out = join(packageRoot, "dist", "native", `${process.platform}-${process.arch}`);
mkdirSync(out, { recursive: true });
copyFileSync(
  join(packageRoot, "target", "release", "libsigo_native_canvas.dylib"),
  join(out, "native-canvas.node"),
);
console.error(`原生画布 → ${join(out, "native-canvas.node")}`);
