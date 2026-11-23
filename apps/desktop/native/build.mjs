// 编译桌面原生件 → native/build/：
// - 加固确认窗 addon（ADR-0275 §2，SIGLA-2247）→ hardened-confirm.node（main 加载）；
// - 节点密钥 Keychain addon（ADR-0262 §1，SIGLA-2248）→ keychain.node（执行器加载）；
// - relay（规格 §1，SIGLA-2248）→ sigla-relay（Chrome Native Messaging 宿主，纯 C、无依赖）；
// - 沙箱启动器的原生一跳（规格 §1 / §5.2，SIGLA-2254）→ sigla-sandbox-spawn（posix_spawn + disclaim，纯 C）；
// - 文件 helper（规格 §5.3，SIGLA-2254）→ sigla-files（Swift，两个架构分别编再 lipo 成 universal）。
//
// 只在 macOS 编（桌面节点只做 macOS）；其他平台跳过，main 侧加载不到即 fail-closed（确认一律不放行）。
// 直接调 clang：一个 .mm、无第三方依赖，不值得引入 node-gyp。N-API 是 ABI 稳定接口，头文件取当前 Node
// 安装自带的 include 目录即可在 Electron 里加载（`NAPI_VERSION` 钉在 8，只用到稳定子集）；
// 也可用 `NODE_API_HEADERS_DIR` 指定。universal（arm64 + x86_64），与 electron-builder 出的 universal 包一致。
// 签名不在这里：打包时 electron-builder 用同一 Developer ID + hardened runtime 签 app.asar.unpacked 里的它。
//
// 增量：每件产物在 `build/.stamps/<名>` 记「编译参数 + 源文件内容」的 sha256，没变且产物在就跳过。
// 参数里含架构，所以 `--host-arch`（dev 用，只编本机架构）编出的产物不会被打包误当成 universal 复用。
// `SIGLA_NATIVE_FORCE=1` 强制全编。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform !== "darwin") {
  console.log("[hardened-confirm] 非 macOS，跳过原生 addon 编译");
  process.exit(0);
}

const here = dirname(fileURLToPath(import.meta.url));
const headers =
  process.env.NODE_API_HEADERS_DIR ?? join(dirname(process.execPath), "..", "include", "node");
if (!existsSync(join(headers, "node_api.h"))) {
  console.error(
    `[hardened-confirm] 找不到 N-API 头文件 ${join(headers, "node_api.h")}；用 NODE_API_HEADERS_DIR 指定`,
  );
  process.exit(1);
}

// dev 只编本机架构：universal 只有打包要，dev 下多编一份 x86_64 纯属白等。
const archs = process.argv.includes("--host-arch")
  ? [process.arch === "arm64" ? "arm64" : "x86_64"]
  : ["arm64", "x86_64"];
const archFlags = archs.flatMap((arch) => ["-arch", arch]);
const force = process.env.SIGLA_NATIVE_FORCE === "1";

const buildDir = join(here, "build");
const stampDir = join(buildDir, ".stamps");
mkdirSync(stampDir, { recursive: true });

/**
 * 产物或输入变了才跑 `compile`，并打开始 / 结束日志——Swift 冷编可能要几分钟，没日志看起来像卡死。
 * @param {string} name 日志前缀
 * @param {string} out 产物路径
 * @param {string[]} sources 源文件
 * @param {unknown} params 影响产物的全部参数（含架构）
 * @param {() => void} compile
 */
function step(name, out, sources, params, compile) {
  const hash = createHash("sha256").update(JSON.stringify(params));
  for (const source of sources) hash.update(readFileSync(source));
  const digest = hash.digest("hex");
  const stamp = join(stampDir, name);
  if (!force && existsSync(out) && existsSync(stamp) && readFileSync(stamp, "utf8") === digest) {
    console.log(`[${name}] 未变，跳过`);
    return;
  }
  console.log(`[${name}] 编译中（${archs.join(" + ")}）…`);
  const started = Date.now();
  rmSync(stamp, { force: true });
  compile();
  writeFileSync(stamp, digest);
  console.log(`[${name}] built ${out}（${((Date.now() - started) / 1000).toFixed(1)}s）`);
}

/** 单个 C / ObjC++ 源文件直出产物：clang 一次吃多个 -arch 直接出 universal。 */
function clangStep(name, out, source, args) {
  const argv = [...args, ...archFlags, "-o", out, source];
  step(name, out, [source], argv, () => execFileSync("xcrun", argv, { stdio: "inherit" }));
}

const common = ["-O2", "-Wall", "-Werror", "-mmacosx-version-min=12.0"];
const napi = ["-DNAPI_VERSION=8", "-I", headers, "-bundle", "-undefined", "dynamic_lookup"];

clangStep(
  "hardened-confirm",
  join(buildDir, "hardened-confirm.node"),
  join(here, "hardened-confirm", "addon.mm"),
  [
    "clang++",
    "-std=c++17",
    "-ObjC++",
    "-fobjc-arc",
    ...common,
    ...napi,
    "-framework",
    "AppKit",
    "-framework",
    "CoreGraphics",
  ],
);

clangStep("keychain", join(buildDir, "keychain.node"), join(here, "keychain", "addon.c"), [
  "clang",
  ...common,
  ...napi,
  "-framework",
  "CoreFoundation",
  "-framework",
  "Security",
]);

clangStep("relay", join(buildDir, "sigla-relay"), join(here, "relay", "relay.c"), [
  "clang",
  ...common,
]);

clangStep(
  "sandbox-spawn",
  join(buildDir, "sigla-sandbox-spawn"),
  join(here, "sandbox-spawn", "spawn.c"),
  ["clang", ...common],
);

// 命令的残留进程扫描 / 清理（SIGLA-2255）：按继承的 fd 3 找 double-fork + setsid 逃逸的进程。
clangStep("procs", join(buildDir, "sigla-procs"), join(here, "procs", "procs.c"), [
  "clang",
  ...common,
]);

// swiftc 一次只出一个架构：分别编，再 lipo。独立签名标识（打包时 electron-builder 以同一 Developer ID 重签）。
const files = join(buildDir, "sigla-files");
const swiftSource = join(here, "files-helper", "main.swift");
step("files-helper", files, [swiftSource], { archs, swift: ["-O", "macos12.0"] }, () => {
  const slices = archs.map((arch) => {
    const out = join(buildDir, `sigla-files-${arch}`);
    execFileSync(
      "xcrun",
      ["swiftc", "-O", "-target", `${arch}-apple-macos12.0`, "-o", out, swiftSource],
      { stdio: "inherit" },
    );
    return out;
  });
  execFileSync("xcrun", ["lipo", "-create", "-output", files, ...slices], { stdio: "inherit" });
  for (const slice of slices) rmSync(slice);
  execFileSync(
    "codesign",
    ["--force", "--sign", "-", "--identifier", "pro.sigla.desktop.files-helper", files],
    { stdio: "inherit" },
  );
});
