// 终端 Host 预编译包：本机没有 Zig 时从发布处下载本平台的 `.node`，按 prebuilds.json 里的 sha256 校验后
// 放进 prebuilds/<平台>-<架构>/（不入库，见 ADR-0017）。只在构建脚本里用，不进运行时。
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * prebuilds.json：一次发布（GitHub Release tag）里各平台预编译包的 sha256，以及它们编译时锁定的 Ghostty 提交。
 * 由 `.github/workflows/terminal-host-prebuilds.yml` 产出发布物后，按它打印的校验和更新。
 */
export interface PrebuildManifest {
  readonly release: string;
  readonly ghosttyCommit: string;
  readonly searchExtensionSha256: string;
  readonly targets: Readonly<Record<string, string>>;
}

/** 默认发布处：仓库的 GitHub Releases，路径为 `<base>/<release>/terminal-host-<平台>.node`。 */
export const DEFAULT_PREBUILD_BASE = "https://github.com/sigo-sh/sigo/releases/download";

export function readManifest(root: string): PrebuildManifest {
  const raw: unknown = JSON.parse(readFileSync(join(root, "prebuilds.json"), "utf8"));
  if (
    typeof raw !== "object" ||
    raw === null ||
    !("release" in raw && typeof raw.release === "string") ||
    !("ghosttyCommit" in raw && typeof raw.ghosttyCommit === "string") ||
    !(
      "searchExtensionSha256" in raw &&
      typeof raw.searchExtensionSha256 === "string" &&
      /^[0-9a-f]{64}$/.test(raw.searchExtensionSha256)
    ) ||
    !("targets" in raw && typeof raw.targets === "object" && raw.targets !== null)
  )
    throw new Error(
      "prebuilds.json 需要 release、ghosttyCommit、searchExtensionSha256 与 targets。",
    );
  const targets = Object.fromEntries(
    Object.entries(raw.targets).filter(
      (entry): entry is [string, string] =>
        typeof entry[1] === "string" && /^[0-9a-f]{64}$/.test(entry[1]),
    ),
  );
  return {
    release: raw.release,
    ghosttyCommit: raw.ghosttyCommit,
    searchExtensionSha256: raw.searchExtensionSha256,
    targets,
  };
}

export type PrebuildResult =
  | { readonly kind: "cached" | "downloaded"; readonly path: string }
  | { readonly kind: "missing"; readonly reason: string };

export interface FetchPrebuildOptions {
  /** 包根目录。 */
  root: string;
  /** `<platform>-<arch>`。 */
  target: string;
  manifest: PrebuildManifest;
  /** ghostty.json 锁定的提交；发布物不是用它编的就不用。 */
  pinnedCommit: string;
  pinnedSearchExtension: string;
  /** 发布处：http(s) 地址，或本地目录（镜像、离线拷贝、验收用）。 */
  base?: string;
}

function sha256(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function download(base: string, file: string): Promise<Uint8Array> {
  if (!/^https?:\/\//.test(base)) return readFileSync(join(base, file));
  const response = await fetch(`${base.replace(/\/$/, "")}/${file}`);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

/**
 * 确保 prebuilds/<平台>/terminal-host.node 是 prebuilds.json 登记的那一份：已有且校验和对得上就不动，
 * 否则下载、校验后原子落盘。任何失败都折成 `missing` 与原因，不抛错（桌面照常运行，Host 报不可用）。
 */
export async function fetchPrebuild({
  root,
  target,
  manifest,
  pinnedCommit,
  pinnedSearchExtension,
  base = DEFAULT_PREBUILD_BASE,
}: FetchPrebuildOptions): Promise<PrebuildResult> {
  if (manifest.ghosttyCommit !== pinnedCommit)
    return {
      kind: "missing",
      reason: `预编译包 ${manifest.release} 用的 Ghostty ${manifest.ghosttyCommit.slice(0, 8)} 与 ghostty.json 锁定的 ${pinnedCommit.slice(0, 8)} 不一致`,
    };
  if (manifest.searchExtensionSha256 !== pinnedSearchExtension)
    return {
      kind: "missing",
      reason: `预编译包 ${manifest.release} 的 Ghostty 搜索扩展与锁定值不一致`,
    };
  const expected = manifest.targets[target];
  if (!expected)
    return { kind: "missing", reason: `${manifest.release} 没有 ${target} 的预编译包` };

  const path = join(root, "prebuilds", target, "terminal-host.node");
  if (existsSync(path) && sha256(readFileSync(path)) === expected) return { kind: "cached", path };

  const file = `${manifest.release}/terminal-host-${target}.node`;
  let bytes: Uint8Array;
  try {
    bytes = await download(base, file);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { kind: "missing", reason: `下载 ${file} 失败：${message}` };
  }
  const actual = sha256(bytes);
  if (actual !== expected)
    return { kind: "missing", reason: `${file} 校验和不符：期望 ${expected}，实际 ${actual}` };
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(`${path}.partial`, bytes);
  renameSync(`${path}.partial`, path);
  return { kind: "downloaded", path };
}
