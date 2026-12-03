// 构建 wasm 版 libghostty-vt，放到 dist/ghostty-vt.wasm（SIGO-283，ADR-0028）。
//
// 装了 Zig 0.16：下载（缓存）锁定的 Ghostty 源码，打搜索补丁、接入 zig/sigo_vt.zig，ReleaseSmall 编出 wasm，
// 并核对 sha256 与 wasm.json 一致（同一输入必须编出同一字节，CI 据此校验可复现）。
// 没装（或设了 SIGO_TERMINAL_VT_PREBUILT=1）：按 wasm.json 下载发布物并校验 sha256；拿不到就提示引擎不可用。
// CI 里缺 Zig、清单过期或摘要不符都直接失败。
//
// `--update`：把当前构建输入与产物摘要写回 wasm.json（改了 sigo_vt.zig、补丁或锁定提交之后）。
// `--asset <目录>`：另存一份发布物 `<目录>/ghostty-vt.wasm` 并打印 sha256（发布工作流用）。
import { join, resolve } from "node:path";

import {
  fetchPrebuild,
  publish,
  readManifest,
  staleReason,
  verifyWasm,
  writeManifest,
} from "./artifact.ts";
import {
  buildInputs,
  compileWasm,
  findZig,
  packageRoot,
  prepareSource,
  sha256,
} from "./toolchain.ts";

const output = join(packageRoot, "dist", "ghostty-vt.wasm");
const inputs = buildInputs();
const manifest = readManifest(packageRoot);
const update = process.argv.includes("--update");
const ci = process.env.CI !== undefined && process.env.CI !== "";
const preferPrebuilt = process.env.SIGO_TERMINAL_VT_PREBUILT === "1";
const zig = preferPrebuilt ? undefined : findZig();

if (!zig) {
  if (ci && !preferPrebuilt) throw new Error("CI 需要 Zig 0.16 才能构建 wasm 版 libghostty-vt。");
  const base = process.env.SIGO_TERMINAL_VT_PREBUILD_BASE;
  const result = await fetchPrebuild(packageRoot, manifest, inputs, base);
  if (result.kind === "missing") {
    const message = `未找到 Zig 0.16，且拿不到预编译 wasm（${result.reason}）：本地终端引擎不可用。`;
    if (ci) throw new Error(message);
    console.error(message);
    process.exit(0);
  }
  publish(result.bytes, output);
  console.error(
    `使用预编译 wasm ${manifest.release}（${result.kind === "downloaded" ? "刚下载" : "缓存"}）→ ${output}`,
  );
  process.exit(0);
}

const bytes = compileWasm(zig, await prepareSource(inputs));
const invalid = verifyWasm(bytes);
if (invalid) throw new Error(`wasm 产物校验失败：${invalid}`);
const digest = sha256(bytes);

if (update) {
  writeManifest(packageRoot, { ...manifest, ...inputs, sha256: digest });
  console.error(`wasm.json 已更新：${digest}`);
} else {
  const stale = staleReason(manifest, inputs);
  const problem = stale
    ? `${stale}；改了输入后运行 node scripts/build.ts --update`
    : digest !== manifest.sha256
      ? `同一输入编出的 wasm 摘要 ${digest} 与 wasm.json 的 ${manifest.sha256} 不一致（构建不可复现）`
      : undefined;
  if (problem) {
    if (ci) throw new Error(problem);
    console.error(`警告：${problem}。本地继续使用刚编出的 wasm。`);
  }
}
publish(bytes, output);
console.error(
  `wasm 版 libghostty-vt（${(bytes.byteLength / 1024).toFixed(0)} KiB，${digest}）→ ${output}`,
);

const assetFlag = process.argv.indexOf("--asset");
if (assetFlag !== -1) {
  const asset = join(resolve(process.argv[assetFlag + 1] ?? "wasm-assets"), "ghostty-vt.wasm");
  publish(bytes, asset);
  console.log(`${digest}  ghostty-vt.wasm`);
}
