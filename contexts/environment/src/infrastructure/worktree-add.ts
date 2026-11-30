import { existsSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";

import type { RepositoryProjection } from "../contract.ts";
import type { GitRunner } from "./git.ts";

// 新建 worktree（ADR-0008）：目录固定为 `<仓库父目录>/<仓库名>.worktrees/<名字>`，分支先经
// `git check-ref-format --branch` 校验，再从所选工作树的 HEAD 用 `git worktree add -b` 创建。
// 这是环境唯一一次写仓库的 git 调用：在 ADR-0009 的覆盖项之外，再关掉 checkout 会执行的仓库级
// filter 驱动、子模块递归和自动 gc，hooks 由覆盖项里的 `core.hooksPath=/dev/null` 关掉。

/** 和 `@sigo/layout/contract` 的 worktreeNameSchema 同一条规则；环境不信任调用方已经校验过。 */
const NAME = /^[a-z0-9_-]{1,32}$/;

/** checkout 一个大仓库可能远超只读命令的超时。 */
const ADD_TIMEOUT_MS = 60_000;

/** 用户自己配置的 filter（如全局的 git-lfs）照常生效；仓库里写的（local、worktree 及其 include）一律关掉。 */
const TRUSTED_SCOPES = new Set(["system", "global", "command"]);

export interface NewWorktreeRequest {
  name: string;
  branch: string;
}

export type WorktreeRejection = "name" | "branch" | "exists" | "failed";

export type WorktreeAddOutcome =
  | { kind: "added"; target: string }
  | { kind: "rejected"; reason: WorktreeRejection };

/** 新 worktree 的目录：主工作树（投影里第一个）旁边的 `<仓库名>.worktrees/<名字>`。 */
export function worktreeTarget(projection: RepositoryProjection, name: string): string | undefined {
  const main = projection.worktrees[0]?.path;
  if (!main || !isAbsolute(main) || !NAME.test(name)) return undefined;
  return join(dirname(main), `${basename(main)}.worktrees`, name);
}

/** 两个路径是不是同一个目录（按真实路径比，`/tmp` 和 `/private/tmp` 这类符号链接算同一个）。 */
export async function samePath(a: string, b: string): Promise<boolean> {
  if (a === b) return true;
  const [left, right] = await Promise.all([realpath(a).catch(() => a), realpath(b).catch(() => b)]);
  return left === right;
}

/** 仓库自己配置的 filter 驱动：逐个把 smudge / clean / process 置空、required 置 false。驱动名不能安全写进 `-c` 时返回 undefined。 */
function untrustedFilterOverrides(listing: string): string[] | undefined {
  const drivers = new Set<string>();
  const fields = listing.split("\0");
  for (let index = 0; index + 1 < fields.length; index += 2) {
    const scope = fields[index] ?? "";
    const key = (fields[index + 1] ?? "").split("\n", 1)[0] ?? "";
    if (TRUSTED_SCOPES.has(scope) || !key.toLowerCase().startsWith("filter.")) continue;
    const dot = key.lastIndexOf(".");
    // 没有子节的 `filter.<键>` 不定义驱动，git 不会用它。
    if (dot <= "filter".length) continue;
    const driver = key.slice("filter.".length, dot);
    if (driver.includes("=")) return undefined;
    drivers.add(driver);
  }
  return [...drivers].flatMap((driver) => [
    "-c",
    `filter.${driver}.smudge=`,
    "-c",
    `filter.${driver}.clean=`,
    "-c",
    `filter.${driver}.process=`,
    "-c",
    `filter.${driver}.required=false`,
  ]);
}

/**
 * 在 base 所属仓库新建 worktree。base 是投影里的某个工作树路径，projection 是该仓库当前的投影。
 * 同名目录已经是这个仓库的工作树且分支一致时视为已建好（同一次新建终端的重试）。
 * `files` 让远端目标把真实路径和存在性检查也放到目标机上（SIGO-200）；省略时用本机文件系统。
 */
export async function addWorktree(
  git: GitRunner,
  projection: RepositoryProjection,
  base: string,
  { name, branch }: NewWorktreeRequest,
  files: {
    exists?: (path: string) => Promise<boolean>;
    same?: (a: string, b: string) => Promise<boolean>;
  } = {},
): Promise<WorktreeAddOutcome> {
  const exists = files.exists ?? (async (path: string) => existsSync(path));
  const same = files.same ?? samePath;
  const target = worktreeTarget(projection, name);
  if (!target) return { kind: "rejected", reason: "name" };

  for (const worktree of projection.worktrees)
    if (await same(worktree.path, target))
      return worktree.branch === branch
        ? { kind: "added", target }
        : { kind: "rejected", reason: "exists" };

  const checked = await git.run(["check-ref-format", "--branch", branch], base);
  if (checked?.trim() !== branch) return { kind: "rejected", reason: "branch" };
  if (await exists(target)) return { kind: "rejected", reason: "exists" };
  const taken = await git.run(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], base);
  if (taken !== undefined) return { kind: "rejected", reason: "exists" };

  const listing = await git.run(["config", "--show-scope", "--list", "-z"], base);
  const filters = listing === undefined ? undefined : untrustedFilterOverrides(listing);
  if (!filters) return { kind: "rejected", reason: "failed" };

  const added = await git.run(
    [
      ...filters,
      "-c",
      "submodule.recurse=false",
      "-c",
      "gc.auto=0",
      "worktree",
      "add",
      "--quiet",
      "-b",
      branch,
      "--",
      target,
      "HEAD",
    ],
    base,
    ADD_TIMEOUT_MS,
  );
  return added === undefined ? { kind: "rejected", reason: "failed" } : { kind: "added", target };
}
