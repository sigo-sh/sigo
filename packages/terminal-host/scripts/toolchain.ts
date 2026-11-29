// 终端 Host 原生构建的工具链：锁定的 Ghostty 源码、Zig 0.16、cargo。只在构建与 Rust 质量门里用，不进运行时。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** 包根目录（`packages/terminal-host`）。 */
export const packageRoot: string = fileURLToPath(new URL("..", import.meta.url));

interface GhosttyPin {
  readonly commit: string;
  readonly sha256: string;
  readonly zig: string;
}

/** `ghostty.json`：与 herdr-core 锁定一致的 Ghostty 提交、源码包校验和、所需 Zig 版本。 */
export function readPin(): GhosttyPin {
  const pin: unknown = JSON.parse(readFileSync(join(packageRoot, "ghostty.json"), "utf8"));
  if (
    typeof pin !== "object" ||
    pin === null ||
    !("commit" in pin && typeof pin.commit === "string" && /^[0-9a-f]{40}$/.test(pin.commit)) ||
    !("sha256" in pin && typeof pin.sha256 === "string" && /^[0-9a-f]{64}$/.test(pin.sha256)) ||
    !("zig" in pin && typeof pin.zig === "string")
  )
    throw new Error("ghostty.json 需要 40 位 commit、64 位 sha256 和 zig 版本。");
  return { commit: pin.commit, sha256: pin.sha256, zig: pin.zig };
}

/** 构建目标名，与预编译包目录同名：`darwin-arm64`、`linux-x64`、`win32-x64`……。 */
export function targetName(
  platform: string = process.platform,
  arch: string = process.arch,
): string {
  return `${platform}-${arch}`;
}

function cacheRoot(): string {
  const xdg = process.env.XDG_CACHE_HOME;
  return join(xdg && xdg !== "" ? xdg : join(homedir(), ".cache"), "sigo");
}

/**
 * 锁定提交的 Ghostty 源码目录：缓存里没有就从 GitHub 下载源码包、核对 sha256、解压，写入提交标记
 * （build.rs 据此核对版本）。`GHOSTTY_SRC` 已设置时直接用它，同样要求有标记。
 */
export async function ensureGhosttySource(): Promise<string> {
  const pin = readPin();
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
  const digest = createHash("sha256").update(archive).digest("hex");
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

function version(command: string, args: readonly string[]): string | undefined {
  try {
    return execFileSync(command, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return undefined;
  }
}

/**
 * 找 Zig：`ZIG` → PATH 上的 `zig` → Homebrew 的 `zig@0.16`（keg-only，不在 PATH 上）。
 * 只接受 `ghostty.json` 要求的主次版本；都没有时返回 undefined（构建改用预编译包）。
 */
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

/** cargo 可用时返回 true。 */
export function hasCargo(): boolean {
  return version("cargo", ["--version"]) !== undefined;
}
