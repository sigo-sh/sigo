#!/usr/bin/env node
// CI 闸（ADR-0265 §3 / SIGLA-2243）：读打包产物，断言 fuse 状态与「渲染层只在 asar 里」。判据在 packagedHardening.mjs。
//
// 用法（在 apps/desktop 下）：
//   node scripts/assert-packaged-hardening.mjs dist/mac-universal/<Product>.app   # macOS
//   node scripts/assert-packaged-hardening.mjs dist/win-unpacked                   # Windows
import { existsSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";

import { listPackage } from "@electron/asar";
import { getCurrentFuseWire } from "@electron/fuses";

import { desktopAppIdentity } from "../appIdentity.mjs";
import { packagedHardeningViolations } from "../packagedHardening.mjs";

const target = process.argv[2];
if (!target) {
  console.error("usage: assert-packaged-hardening.mjs <path to .app | win-unpacked>");
  process.exit(2);
}

const { productName } = desktopAppIdentity();
const isMacApp = target.endsWith(".app");
const executable = isMacApp
  ? join(target, "Contents", "MacOS", basename(target, ".app"))
  : join(target, `${productName}.exe`);
const resources = isMacApp ? join(target, "Contents", "Resources") : join(target, "resources");

const violations = packagedHardeningViolations({
  fuseWire: await getCurrentFuseWire(executable),
  resourceEntries: readdirSync(resources),
  // listPackage 在 Windows 上返回 `\` 分隔，统一成 `/`。
  asarFiles: listPackage(join(resources, "app.asar"), {}).map((file) => file.replaceAll("\\", "/")),
});

// 加固确认窗原生 addon（ADR-0275 §2，SIGLA-2247）：macOS 包里缺了它，放宽类确认一律 fail-closed（桌面节点不可用）。
// 必须解包在 app.asar.unpacked（asar 里 dlopen 不了），签名由发版的 codesign --verify --deep 覆盖。
if (
  isMacApp &&
  !existsSync(join(resources, "app.asar.unpacked", "native", "hardened-confirm.node"))
)
  violations.push(
    "app.asar.unpacked/native/hardened-confirm.node is missing (ADR-0275 hardened confirm addon)",
  );

// 要被 exec 的原生件必须解包（SIGLA-2254，规格 §1 / §5.2）：relay 由 Chrome 起；沙箱启动器与文件 helper 缺了，金丝雀判
// `unavailable`、`files` 停用。三者在 asar 本体里都起不来。
if (isMacApp)
  for (const name of ["sigla-relay", "sigla-sandbox-spawn", "sigla-files"])
    if (!existsSync(join(resources, "app.asar.unpacked", "native", name)))
      violations.push(
        `app.asar.unpacked/native/${name} is missing (must be exec-able outside asar)`,
      );

if (violations.length > 0) {
  console.error(`✗ ${target} 未通过打包加固断言：`);
  for (const violation of violations) console.error(`  - ${violation}`);
  process.exit(1);
}
console.log(
  `✓ ${target}：7 个 fuse 与 ADR-0265 §3 一致，渲染层只在 app.asar 内${isMacApp ? "，加固确认窗 addon 已解包" : ""}`,
);
