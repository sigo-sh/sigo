// 构建本平台的终端 Host 原生模块。
//
// 装了 Zig 0.16 和 cargo：下载（缓存）锁定的 Ghostty 源码，cargo 以 release 编出 napi 模块，放到
// dist/native/<平台>-<架构>/terminal-host.node。
// 没装（或设了 SIGO_TERMINAL_HOST_PREBUILT=1）：按 prebuilds.json 下载本平台的预编译包到 prebuilds/（校验 sha256，
// 加载器会回落到这里）；本平台没有发布或下载失败就提示 Host 不可用——桌面照常运行。
// CI 里缺工具链直接失败，保证门禁真的编过一遍。
//
// `--asset <目录>`：另存一份发布物 `<目录>/terminal-host-<平台>.node` 并打印 sha256（预编译包工作流用）。
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { fetchPrebuild, readManifest } from "./prebuild.ts";
import {
  findZig,
  hasCargo,
  packageRoot,
  prepareGhosttySource,
  readPin,
  targetName,
} from "./toolchain.ts";

const target = targetName();
const pin = readPin();
const preferPrebuilt = process.env.SIGO_TERMINAL_HOST_PREBUILT === "1";
const zig = preferPrebuilt ? undefined : findZig();
const cargo = !preferPrebuilt && hasCargo();

if (!zig || !cargo) {
  const missing = preferPrebuilt
    ? "（SIGO_TERMINAL_HOST_PREBUILT=1）"
    : `未找到 ${[!zig && "Zig 0.16", !cargo && "cargo"].filter(Boolean).join("、")}`;
  if (process.env.CI && !preferPrebuilt)
    throw new Error(`CI 需要 Zig 0.16 与 cargo 才能构建终端 Host。`);
  const base = process.env.SIGO_TERMINAL_HOST_PREBUILD_BASE;
  const result = await fetchPrebuild({
    root: packageRoot,
    target,
    manifest: readManifest(packageRoot),
    pinnedCommit: pin.commit,
    pinnedSearchExtension: pin.searchExtensionSha256,
    verifyArtifact,
    ...(base && { base }),
  });
  console.error(
    result.kind === "missing"
      ? `${missing}，且拿不到 ${target} 预编译包（${result.reason}）：终端 Host 不可用，桌面照常运行。`
      : `${missing}：使用 ${target} 预编译包 ${result.path}${result.kind === "downloaded" ? "（刚下载）" : ""}。`,
  );
  process.exit(0);
}

const env = { ...process.env, GHOSTTY_SRC: await prepareGhosttySource(), ZIG: zig };
execFileSync("cargo", ["build", "--release", "--locked", "-p", "sigo-terminal-host"], {
  cwd: packageRoot,
  env,
  stdio: "inherit",
});

const library =
  process.platform === "win32"
    ? "sigo_terminal_host.dll"
    : process.platform === "darwin"
      ? "libsigo_terminal_host.dylib"
      : "libsigo_terminal_host.so";
const built = join(packageRoot, "target", "release", library);
const output = join(packageRoot, "dist", "native", target, "terminal-host.node");
publishAddon(built, output);
console.error(`终端 Host → ${output}`);

const assetFlag = process.argv.indexOf("--asset");
if (assetFlag !== -1) {
  const dir = resolve(process.argv[assetFlag + 1] ?? "prebuild-assets");
  const asset = join(dir, `terminal-host-${target}.node`);
  publishAddon(built, asset);
  const sha = createHash("sha256").update(readFileSync(asset)).digest("hex");
  console.log(`${sha}  terminal-host-${target}.node`);
  console.log(`Ghostty 搜索扩展 SHA-256 ${pin.searchExtensionSha256}`);
}

function verifyArtifact(path: string) {
  const checker = fileURLToPath(new URL("./verify-addon.ts", import.meta.url));
  // 校验进程退出后才重命名，避免 Windows 上仍被加载的 DLL 挡住原子发布。
  const result = spawnSync(process.execPath, [checker, path], { encoding: "utf8" });
  if (result.error) throw result.error;
  if (result.status === 0) return;
  const reason = result.stderr?.trim() || result.signal || result.status;
  return `终端 Host 产物身份校验失败：${reason}`;
}

function publishAddon(source: string, destination: string) {
  const parent = dirname(destination);
  mkdirSync(parent, { recursive: true });
  // macOS 会缓存已映射文件的代码签名，替换 inode 才能直接加载刚编出的 addon。
  const staging = mkdtempSync(join(parent, ".host-"));
  try {
    const file = join(staging, "terminal-host.node");
    copyFileSync(source, file);
    const invalid = verifyArtifact(file);
    if (invalid) throw new Error(invalid);
    renameSync(file, destination);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}
