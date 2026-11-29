// 构建渲染器 wasm：cargo 编 wasm32-unknown-unknown（release），wasm-bindgen 生成 `--target web` 胶水到 wasm/，
// Worker 经 package.json 的 `#wasm` 引用它。
//
// 本机缺 cargo、wasm32 目标或 wasm-bindgen 时写一份占位胶水：`init` 直接拒绝，Worker 报「渲染器不可用」，
// 开关打开也照常用现有渲染器。CI 里缺工具链直接失败，保证门禁真的编过一遍。
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  WASM_TARGET,
  ensureWasmBindgen,
  hasCargo,
  hasWasmTarget,
  packageRoot,
} from "./toolchain.ts";

const out = join(packageRoot, "wasm");

function writeStub(reason: string) {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  writeFileSync(
    join(out, "sigo_terminal_renderer.js"),
    [
      `// 占位：构建时${reason}，渲染器不可用（scripts/build.ts）。`,
      `export default async function init() {`,
      `  throw new Error(${JSON.stringify(`渲染器 wasm 未构建：${reason}`)});`,
      `}`,
      `export class WebRenderer {`,
      `  static create() {`,
      `    throw new Error("渲染器 wasm 未构建");`,
      `  }`,
      `}`,
      ``,
    ].join("\n"),
  );
  console.error(`${reason}：写入占位 wasm 胶水，终端渲染器不可用（终端照常用现有渲染器）。`);
}

const ci = process.env.CI !== undefined;
const missing = [!hasCargo() && "cargo", hasCargo() && !hasWasmTarget() && WASM_TARGET].filter(
  Boolean,
);
if (missing.length) {
  if (ci) throw new Error(`CI 需要 ${missing.join("、")} 才能构建终端渲染器。`);
  writeStub(`未找到 ${missing.join("、")}`);
  process.exit(0);
}

const bindgen = ensureWasmBindgen();
if (!bindgen) {
  if (ci) throw new Error("CI 装不上 wasm-bindgen-cli，无法构建终端渲染器。");
  writeStub("装不上 wasm-bindgen-cli");
  process.exit(0);
}

execFileSync(
  "cargo",
  ["build", "--release", "--locked", "--target", WASM_TARGET, "-p", "sigo-terminal-renderer"],
  { cwd: packageRoot, stdio: "inherit" },
);
rmSync(out, { recursive: true, force: true });
execFileSync(
  bindgen,
  [
    "--target",
    "web",
    "--no-typescript",
    "--out-dir",
    out,
    join(packageRoot, "target", WASM_TARGET, "release", "sigo_terminal_renderer.wasm"),
  ],
  { stdio: "inherit" },
);
console.error(`终端渲染器 → ${out}`);
