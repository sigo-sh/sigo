// wasm 版 libghostty-vt 的工具链：锁定的 Ghostty 源码、SIGO-239 搜索补丁、Sigo 的 wasm 扩展、Zig 0.16。
// 只在构建里用，不进运行时。源码下载与校验照搬终端 Host 的做法（packages/terminal-host/scripts/toolchain.ts），
// 两边共用 ~/.cache/sigo/ghostty/<commit> 缓存；Host 删除后这里是唯一一份。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  constants,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** 包根目录（`packages/terminal-vt`）。 */
export const packageRoot: string = fileURLToPath(new URL("..", import.meta.url));
export const searchPatchPath: string = join(
  packageRoot,
  "../../patches/ghostty-search-case-sensitive.patch",
);
export const extensionPath: string = join(packageRoot, "zig", "sigo_vt.zig");

/** wasm 扩展接进 lib_vt.zig 的位置：wasm 分配器导出的最后一行之后。 */
const HOOK_AFTER =
  '            @export(&alloc.takeOpaque, .{ .name = "ghostty_wasm_take_opaque" });\n';
const HOOK = '            _ = @import("sigo_vt.zig");\n';

export interface GhosttyPin {
  readonly commit: string;
  readonly sha256: string;
  readonly searchExtensionSha256: string;
  readonly zig: string;
}

/** `ghostty.json`：与 herdr-core 锁定一致的 Ghostty 提交、源码包校验和、搜索补丁摘要、所需 Zig 版本。 */
export function readPin(): GhosttyPin {
  const pin: unknown = JSON.parse(readFileSync(join(packageRoot, "ghostty.json"), "utf8"));
  if (
    typeof pin !== "object" ||
    pin === null ||
    !("commit" in pin && typeof pin.commit === "string" && /^[0-9a-f]{40}$/.test(pin.commit)) ||
    !("sha256" in pin && typeof pin.sha256 === "string" && /^[0-9a-f]{64}$/.test(pin.sha256)) ||
    !(
      "searchExtensionSha256" in pin &&
      typeof pin.searchExtensionSha256 === "string" &&
      /^[0-9a-f]{64}$/.test(pin.searchExtensionSha256)
    ) ||
    !("zig" in pin && typeof pin.zig === "string")
  )
    throw new Error("ghostty.json 需要 commit、源码与搜索扩展的 SHA-256，以及 Zig 版本。");
  return {
    commit: pin.commit,
    sha256: pin.sha256,
    searchExtensionSha256: pin.searchExtensionSha256,
    zig: pin.zig,
  };
}

export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** 构建输入的身份：锁定提交、搜索补丁与 wasm 扩展的摘要。wasm.json 记录的发布物必须与它一致。 */
export interface BuildInputs {
  readonly ghosttyCommit: string;
  readonly searchExtensionSha256: string;
  readonly wasmExtensionSha256: string;
}

export function buildInputs(): BuildInputs {
  const pin = readPin();
  const search = sha256(readFileSync(searchPatchPath));
  if (search !== pin.searchExtensionSha256)
    throw new Error("Ghostty 搜索补丁 SHA-256 与 ghostty.json 的锁定值不符。");
  return {
    ghosttyCommit: pin.commit,
    searchExtensionSha256: search,
    wasmExtensionSha256: sha256(readFileSync(extensionPath)),
  };
}

function cacheRoot(): string {
  const xdg = process.env.XDG_CACHE_HOME;
  return join(xdg && xdg !== "" ? xdg : join(homedir(), ".cache"), "sigo");
}

/** 锁定提交的 Ghostty 源码：缓存里没有就下载源码包、核对 sha256、解压并写提交标记。 */
async function ensureGhosttySource(pin: GhosttyPin): Promise<string> {
  const given = process.env.GHOSTTY_SRC;
  if (given) return given;
  const dir = join(cacheRoot(), "ghostty", pin.commit);
  const marker = join(dir, ".sigo-ghostty-commit");
  if (existsSync(marker) && readFileSync(marker, "utf8").trim() === pin.commit) return dir;

  const url = `https://github.com/ghostty-org/ghostty/archive/${pin.commit}.tar.gz`;
  console.error(`下载 Ghostty ${pin.commit.slice(0, 8)} 源码：${url}`);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`下载 Ghostty 源码失败：HTTP ${response.status}`);
  const archive = Buffer.from(await response.arrayBuffer());
  const digest = sha256(archive);
  if (digest !== pin.sha256)
    throw new Error(`Ghostty 源码包校验和不符：期望 ${pin.sha256}，实际 ${digest}`);

  const staging = `${dir}.partial`;
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  const tarball = join(staging, "source.tar.gz");
  writeFileSync(tarball, archive);
  execFileSync("tar", ["-xzf", tarball, "-C", staging, "--strip-components=1"], {
    stdio: "inherit",
  });
  rmSync(tarball);
  writeFileSync(join(staging, ".sigo-ghostty-commit"), `${pin.commit}\n`);
  rmSync(dir, { recursive: true, force: true });
  renameSync(staging, dir);
  return dir;
}

/**
 * 在包内 target/ 下准备一份构建用源码：锁定提交 + 搜索补丁 + wasm 扩展（复制 zig/sigo_vt.zig 并在
 * lib_vt.zig 的 wasm 导出段引用它）。共享缓存只作输入，不改动。
 */
export async function prepareSource(inputs: BuildInputs): Promise<string> {
  const pin = readPin();
  const source = await ensureGhosttySource(pin);
  if (readFileSync(join(source, ".sigo-ghostty-commit"), "utf8").trim() !== pin.commit)
    throw new Error("Ghostty 源码提交标记与锁定值不符。");
  const root = join(packageRoot, "target", "ghostty-source");
  const id = `${pin.commit.slice(0, 12)}-${inputs.searchExtensionSha256.slice(0, 12)}-${inputs.wasmExtensionSha256.slice(0, 12)}`;
  const output = join(root, id);
  const marker = ".sigo-wasm-inputs";
  if (existsSync(join(output, marker))) return output;

  mkdirSync(root, { recursive: true });
  const temporary = mkdtempSync(join(root, "stage-"));
  const staged = join(temporary, "source");
  try {
    cpSync(source, staged, { recursive: true, mode: constants.COPYFILE_FICLONE });
    // 别把上一次构建的 zig-out / .zig-cache 带进来。
    rmSync(join(staged, "zig-out"), { recursive: true, force: true });
    rmSync(join(staged, ".zig-cache"), { recursive: true, force: true });
    execFileSync("git", ["apply", "--no-index", searchPatchPath], {
      cwd: staged,
      env: { ...process.env, GIT_CEILING_DIRECTORIES: dirname(staged) },
      stdio: "inherit",
    });
    cpSync(extensionPath, join(staged, "src", "sigo_vt.zig"));
    const libVt = join(staged, "src", "lib_vt.zig");
    const text = readFileSync(libVt, "utf8");
    if (text.split(HOOK_AFTER).length !== 2)
      throw new Error("lib_vt.zig 里找不到唯一的 wasm 分配器导出行，无法接入 sigo_vt.zig。");
    writeFileSync(libVt, text.replace(HOOK_AFTER, `${HOOK_AFTER}${HOOK}`));
    writeFileSync(join(staged, marker), `${JSON.stringify(inputs)}\n`);
    try {
      renameSync(staged, output);
    } catch (error) {
      if (!existsSync(join(output, marker))) throw error;
    }
    return output;
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

function version(command: string, args: readonly string[]): string | undefined {
  try {
    return execFileSync(command, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    // 探测：命令不存在或运行失败都按「没有」处理。
    return undefined;
  }
}

/** 找 Zig：`ZIG` → PATH 上的 `zig` → Homebrew 的 `zig@0.16`。只接受 ghostty.json 要求的主次版本。 */
export function findZig(): string | undefined {
  const wanted = `${readPin().zig}.`;
  const candidates = [
    process.env.ZIG,
    "zig",
    "/opt/homebrew/opt/zig@0.16/bin/zig",
    "/usr/local/opt/zig@0.16/bin/zig",
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (version(candidate, ["version"])?.startsWith(wanted)) return candidate;
  }
  return undefined;
}

/** 编出 wasm（ReleaseSmall，wasm32-freestanding），返回产物字节。 */
export function compileWasm(zig: string, source: string): Uint8Array {
  const prefix = join(packageRoot, "target", "zig-out");
  rmSync(prefix, { recursive: true, force: true });
  execFileSync(
    zig,
    [
      "build",
      "-Demit-lib-vt",
      "-Dtarget=wasm32-freestanding",
      "-Doptimize=ReleaseSmall",
      "--prefix",
      prefix,
      "--cache-dir",
      join(packageRoot, "target", "zig-cache"),
    ],
    { cwd: source, stdio: "inherit" },
  );
  return readFileSync(join(prefix, "bin", "ghostty-vt.wasm"));
}
