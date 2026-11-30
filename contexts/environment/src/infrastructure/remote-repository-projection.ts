import { isAbsolute, join, posix } from "node:path";

import {
  repositoryProjectionSchema,
  type RepositoryCheckout,
  type RepositoryProjection,
  type RepositoryWorktree,
} from "../contract.ts";
import type { CoreMachineTarget } from "./core-sessions.ts";
import { GIT_HARDENING, type GitRunner } from "./git.ts";
import { parseWorktreeList } from "./repository-projection.ts";
import { addWorktree, type NewWorktreeRequest, type WorktreeRejection } from "./worktree-add.ts";

// `hc machine` 目标的仓库投影（SIGO-200）：所有 git 与目录检查都经 core 的 `machine.exec` 在目标机上跑，
// 本机路径不参与判断。远端没有 inotify 式的仓库监听，按请求做短缓存；布局轮询和 WS 断线恢复会重新算。

const READ_TIMEOUT_SECONDS = 5;
/** 远端没有 inotify，只能按请求缓存；比布局轮询（5 秒）长，避免每一轮都全量走 ssh（SIGO-195 review C7）。 */
const CACHE_TTL_MS = 10_000;

interface CwdEntry {
  at: number;
  repository: Promise<{ commonDir: string; top: string } | undefined>;
}

interface RepositoryEntry {
  at: number;
  projection: Promise<RepositoryProjection | undefined>;
}

interface CheckoutEntry {
  at: number;
  checkout: Promise<RepositoryCheckout | undefined>;
}

function sameRoot(a: string, b: string): boolean {
  return posix.normalize(a) === posix.normalize(b);
}

/**
 * `git worktree list --porcelain` 的换行输出（git 2.34 还不支持 `-z`）：空行分隔每条记录，
 * `prunable` 的工作树目录已经不在，整条丢掉。字段形状和 `parseWorktreeList` 一致。
 */
export function parseWorktreeListLines(
  output: string,
): (RepositoryWorktree & { head: string | null })[] {
  const worktrees: (RepositoryWorktree & { head: string | null })[] = [];
  let current: (RepositoryWorktree & { head: string | null }) | undefined;
  let prunable = false;
  const flush = () => {
    if (current && !prunable) worktrees.push(current);
    current = undefined;
    prunable = false;
  };
  for (const line of output.split("\n")) {
    if (!line) {
      flush();
      continue;
    }
    const space = line.indexOf(" ");
    const key = space === -1 ? line : line.slice(0, space);
    const value = space === -1 ? "" : line.slice(space + 1);
    if (key === "worktree") {
      flush();
      current = { path: value, branch: null, head: null };
    } else if (!current) continue;
    else if (key === "branch") current.branch = value.replace(/^refs\/heads\//, "") || null;
    else if (key === "HEAD") current.head = value || null;
    else if (key === "prunable") prunable = true;
  }
  flush();
  return worktrees;
}

/** 经 core 在目标机上跑只读 git 的入口；失败、超时或超出输出上限时一律返回 undefined。 */
export class RemoteRepositoryProjector {
  readonly #machine: CoreMachineTarget;
  readonly #cwds = new Map<string, CwdEntry>();
  readonly #repositories = new Map<string, RepositoryEntry>();
  readonly #checkouts = new Map<string, CheckoutEntry>();

  constructor(machine: CoreMachineTarget) {
    this.#machine = machine;
  }

  async project(
    places: readonly string[],
    signal?: AbortSignal,
  ): Promise<RepositoryProjection | undefined> {
    if (signal?.aborted) return undefined;
    let location: { commonDir: string; top: string } | undefined;
    for (const place of places) {
      location = await this.#repositoryOf(place, signal);
      if (location) break;
    }
    if (!location) return undefined;
    const projection = await this.#entry(location.commonDir, signal);
    if (!projection) return undefined;
    const checkout = await this.#checkoutCached(projection, location, signal);
    return checkout ? { ...projection, checkout } : undefined;
  }

  async addWorktree(
    base: string,
    request: NewWorktreeRequest,
    signal?: AbortSignal,
  ): Promise<{ kind: "added"; path: string } | { kind: "rejected"; reason: WorktreeRejection }> {
    if (signal?.aborted) return { kind: "rejected", reason: "failed" };
    const failed = { kind: "rejected", reason: "failed" } as const;
    const git = this.#git(signal);
    const location = await this.#repositoryOf(base, signal);
    if (!location) return failed;
    const projection = await this.#entry(location.commonDir, signal);
    if (!projection?.worktrees.some(({ path }) => path === base)) return failed;
    const outcome = await addWorktree(git, projection, base, request, {
      exists: (path) => this.#pathExists(path, signal),
      same: async (a, b) => sameRoot(a, b),
    });
    if (outcome.kind === "rejected") return outcome;
    this.#repositories.delete(location.commonDir);
    this.#cwds.clear();
    for (const key of this.#checkouts.keys())
      if (key.startsWith(`${location.commonDir}\u0000`)) this.#checkouts.delete(key);
    void this.#entry(location.commonDir, signal);
    return { kind: "added", path: outcome.target };
  }

  #git(signal?: AbortSignal): GitRunner {
    return {
      run: async (args, cwd, timeoutMs) => {
        const result = await this.#exec(
          ["git", ...GIT_HARDENING, ...args],
          cwd,
          timeoutMs ? Math.max(1, Math.ceil(timeoutMs / 1000)) : READ_TIMEOUT_SECONDS,
          signal,
        );
        return result && result.code === 0 ? result.stdout.toString("utf8") : undefined;
      },
    };
  }

  /**
   * 在目标机上跑一个程序。环境变量只补能安全覆盖的几项；目标 core 自身环境里的 `GIT_DIR` 等无法经
   * `machine.exec` 移除，按可信目标接受（SIGO-200 review L8）。截断或超时的输出不当作完整结果（L9）。
   */
  async #exec(
    argv: readonly string[],
    cwd: string | null,
    timeoutSeconds: number,
    signal?: AbortSignal,
  ): Promise<{ code: number | null; stdout: Buffer } | undefined> {
    const timeout = AbortSignal.timeout((timeoutSeconds + 10) * 1000);
    try {
      const result = await this.#machine.exec(
        {
          argv,
          cwd,
          timeoutSeconds,
          env: {
            GIT_OPTIONAL_LOCKS: "0",
            GIT_TERMINAL_PROMPT: "0",
            GIT_PAGER: "cat",
          },
        },
        signal ? AbortSignal.any([signal, timeout]) : timeout,
      );
      if (result.timedOut || result.truncated) return undefined;
      return { code: result.code, stdout: result.stdout };
    } catch {
      // 取消只结束这一次读取，不向调用方抛错：布局读取按「这次算不出」继续（review M3）。
      return undefined;
    }
  }

  async #pathExists(path: string, signal?: AbortSignal): Promise<boolean> {
    const result = await this.#exec(["test", "-e", path], null, READ_TIMEOUT_SECONDS, signal);
    return result?.code === 0;
  }

  #repositoryOf(
    cwd: string,
    signal?: AbortSignal,
  ): Promise<{ commonDir: string; top: string } | undefined> {
    if (!isAbsolute(cwd)) return Promise.resolve(undefined);
    const now = Date.now();
    const cached = this.#cwds.get(cwd);
    if (cached && now - cached.at < CACHE_TTL_MS) return cached.repository;
    const repository = this.#git(signal)
      .run(["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"], cwd)
      .then((output): { commonDir: string; top: string } | undefined => {
        const lines = output?.split("\n").filter(Boolean);
        const top = lines?.[0];
        const commonDir = lines?.[1];
        if (!top || !commonDir) return undefined;
        return {
          top,
          commonDir: isAbsolute(commonDir) ? commonDir : posix.resolve(cwd, commonDir),
        };
      });
    const entry = { at: now, repository };
    this.#cwds.set(cwd, entry);
    void repository.then(
      () => {
        // 被取消的读取留在缓存里会让下一个客户端也拿到 undefined：清掉它，下轮重新算。
        if (signal?.aborted && this.#cwds.get(cwd) === entry) this.#cwds.delete(cwd);
      },
      () => {
        if (this.#cwds.get(cwd) === entry) this.#cwds.delete(cwd);
      },
    );
    return repository;
  }

  #entry(
    commonDir: string,
    signal?: AbortSignal,
  ): Promise<RepositoryProjection | undefined> | undefined {
    const now = Date.now();
    const existing = this.#repositories.get(commonDir);
    if (existing && now - existing.at < CACHE_TTL_MS) return existing.projection;
    const projection = this.#compute(commonDir, signal);
    const entry = { at: now, projection };
    this.#repositories.set(commonDir, entry);
    void projection.then(
      () => {
        if (signal?.aborted && this.#repositories.get(commonDir) === entry)
          this.#repositories.delete(commonDir);
      },
      () => {
        if (this.#repositories.get(commonDir) === entry) this.#repositories.delete(commonDir);
      },
    );
    return projection;
  }

  async #compute(
    commonDir: string,
    signal?: AbortSignal,
  ): Promise<RepositoryProjection | undefined> {
    const git = this.#git(signal);
    // 目标机的 git 可能较旧（实测 Ubuntu 22.04 的 2.34 不认 `-z`）：退回按行解析。
    const listed = await git.run(["worktree", "list", "--porcelain", "-z"], commonDir);
    const plain =
      listed === undefined
        ? await git.run(["worktree", "list", "--porcelain"], commonDir)
        : undefined;
    if (listed === undefined && plain === undefined) return undefined;
    const worktrees =
      listed === undefined ? parseWorktreeListLines(plain!) : parseWorktreeList(listed);
    const main = worktrees[0];
    if (!main) return undefined;
    const behind =
      main.branch === null
        ? undefined
        : await git.run(["rev-list", "--count", "HEAD..@{upstream}"], commonDir);
    const count = behind === undefined ? Number.NaN : Number(behind.trim());
    const mainBehind = Number.isSafeInteger(count) && count >= 0 ? count : null;
    const mainHead = main.branch === null && main.head ? main.head.slice(0, 7) : null;
    const projection = repositoryProjectionSchema.safeParse({
      commonDir,
      branch: main.branch,
      head: mainHead,
      behind: mainBehind,
      worktrees: worktrees.map(({ path, branch, head }) => ({
        path,
        branch,
        head: head ? head.slice(0, 7) : null,
      })),
      checkout: {
        path: main.path,
        branch: main.branch,
        head: mainHead,
        behind: mainBehind,
        linked: commonDir !== join(main.path, ".git"),
      },
    });
    return projection.success ? projection.data : undefined;
  }

  /** 单个检出的分支/落后数也按 TTL 缓存：同一仓库多个 Space 时不再各跑一遍 git（SIGO-195 review C7）。 */
  #checkoutCached(
    projection: RepositoryProjection,
    location: { commonDir: string; top: string },
    signal?: AbortSignal,
  ): Promise<RepositoryCheckout | undefined> {
    const key = `${location.commonDir}\u0000${location.top}`;
    const now = Date.now();
    const existing = this.#checkouts.get(key);
    if (existing && now - existing.at < CACHE_TTL_MS) return existing.checkout;
    const checkout = this.#checkout(projection, location, signal);
    const entry = { at: now, checkout };
    this.#checkouts.set(key, entry);
    void checkout.then(
      () => {
        if (signal?.aborted && this.#checkouts.get(key) === entry) this.#checkouts.delete(key);
      },
      () => {
        if (this.#checkouts.get(key) === entry) this.#checkouts.delete(key);
      },
    );
    return checkout;
  }

  async #checkout(
    projection: RepositoryProjection,
    location: { commonDir: string; top: string },
    signal?: AbortSignal,
  ): Promise<RepositoryCheckout | undefined> {
    const git = this.#git(signal);
    const worktree = projection.worktrees.find(({ path }) => sameRoot(path, location.top));
    let branch = worktree?.branch ?? null;
    let head = worktree?.branch ? null : (worktree?.head ?? null);
    if (!worktree) {
      const [ref, sha] = await Promise.all([
        git.run(["symbolic-ref", "-q", "--short", "HEAD"], location.top),
        git.run(["rev-parse", "--short=7", "HEAD"], location.top),
      ]);
      branch = ref?.trim() || null;
      head = branch ? null : sha?.trim() || null;
    }
    const main = projection.worktrees[0];
    const known = main && sameRoot(main.path, location.top) ? projection.behind : undefined;
    const behind =
      known !== undefined
        ? known
        : await git
            .run(["rev-list", "--count", "HEAD..@{upstream}"], location.top)
            .then((output) => {
              const count = output === undefined ? Number.NaN : Number(output.trim());
              return Number.isSafeInteger(count) && count >= 0 ? count : null;
            });
    return {
      path: location.top,
      branch,
      head,
      behind,
      linked: location.commonDir !== join(location.top, ".git"),
    };
  }
}

export type { RepositoryWorktree };
