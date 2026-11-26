import { existsSync, watch, type FSWatcher } from "node:fs";
import { realpath } from "node:fs/promises";
import { basename, isAbsolute, join, resolve } from "node:path";

import {
  repositoryProjectionSchema,
  type RepositoryProjection,
  type RepositoryWorktree,
} from "../contract.ts";
import { gitRunner, type GitRunner } from "./git.ts";
import {
  addWorktree,
  samePath,
  type NewWorktreeRequest,
  type WorktreeRejection,
} from "./worktree-add.ts";

// 仓库投影（ADR-0009）：由终端 cwd 推出 Space 所在仓库，算主工作树分支、工作树列表和落后上游的提交数。
// 只跑只读命令，每次调用都覆盖仓库 config 里能执行代码的项；不 fetch、不跑 status。
// 结果按仓库（公共 git 目录）缓存，监听 HEAD、refs、packed-refs、worktrees 变化后防抖重算。

const COMMAND_TIMEOUT_MS = 3000;
const DEBOUNCE_MS = 150;
/** cwd → 仓库的解析结果只缓存这么久：目录里新建或删掉 `.git` 后，过一会儿就能认出来。 */
const CWD_TTL_MS = 30_000;
/** 这么久没人问的仓库停止监听、丢掉缓存。 */
const REPOSITORY_IDLE_MS = 10 * 60_000;

export interface RepositoryProjectorOptions {
  /** git 可执行文件；默认在 PATH 里找 `git`。 */
  git?: string;
  timeoutMs?: number;
  debounceMs?: number;
}

interface CwdEntry {
  at: number;
  repository: Promise<string | undefined>;
}

interface RepositoryEntry {
  commonDir: string;
  usedAt: number;
  projection: Promise<RepositoryProjection | undefined>;
  watchers: FSWatcher[];
  worktreesWatcher: FSWatcher | undefined;
  timer: ReturnType<typeof setTimeout> | undefined;
  /** 防抖期间又来了变化：当前这轮算完后再算一次。 */
  generation: number;
}

/** 由工作树列表的 `-z` 输出解析出工作树；每条记录以空字段结束。 */
export function parseWorktreeList(
  output: string,
): (RepositoryWorktree & { head: string | null })[] {
  const worktrees: (RepositoryWorktree & { head: string | null })[] = [];
  let current: (RepositoryWorktree & { head: string | null }) | undefined;
  for (const field of output.split("\0")) {
    if (!field) {
      if (current) worktrees.push(current);
      current = undefined;
      continue;
    }
    const space = field.indexOf(" ");
    const key = space === -1 ? field : field.slice(0, space);
    const value = space === -1 ? "" : field.slice(space + 1);
    if (key === "worktree") current = { path: value, branch: null, head: null };
    else if (!current) continue;
    else if (key === "branch") current.branch = value.replace(/^refs\/heads\//, "") || null;
    else if (key === "HEAD") current.head = value || null;
  }
  if (current) worktrees.push(current);
  return worktrees;
}

/**
 * 环境侧的仓库投影组件。`project(cwds)` 返回这些 cwd 中多数所在仓库的投影，没有仓库时为 undefined；
 * 仓库变化重算后通知订阅者。React-free，桌面主进程和 Companion 共用。
 */
export class RepositoryProjector {
  readonly #git: GitRunner;
  readonly #debounceMs: number;
  readonly #cwds = new Map<string, CwdEntry>();
  readonly #repositories = new Map<string, RepositoryEntry>();
  readonly #listeners = new Set<() => void>();
  #closed = false;

  constructor(options: RepositoryProjectorOptions = {}) {
    this.#git = gitRunner(options.git ?? "git", options.timeoutMs ?? COMMAND_TIMEOUT_MS);
    this.#debounceMs = options.debounceMs ?? DEBOUNCE_MS;
  }

  /**
   * Space 所在仓库的投影：每个 cwd 代表一个窗格，按所属仓库计票，取票数最多的仓库（平票取先出现的）。
   * 任何一步失败都只让这一项为空，不抛错。
   */
  async project(cwds: readonly string[]): Promise<RepositoryProjection | undefined> {
    if (this.#closed) return undefined;
    this.#sweep();
    const repositories = await Promise.all(cwds.map((cwd) => this.#repositoryOf(cwd)));
    const votes = new Map<string, number>();
    for (const repository of repositories)
      if (repository) votes.set(repository, (votes.get(repository) ?? 0) + 1);
    let chosen: string | undefined;
    let most = 0;
    for (const [repository, count] of votes) if (count > most) [chosen, most] = [repository, count];
    if (!chosen || this.#closed) return undefined;
    return this.#entry(chosen).projection;
  }

  /**
   * 在 base 所属仓库新建 worktree（ADR-0008），建好后立即重算该仓库的投影，返回新工作树在投影里的路径
   * （即工作树标识），之后 create-terminal 和侧栏都按这个投影认它。base 必须是投影里的工作树。
   */
  async addWorktree(
    base: string,
    request: NewWorktreeRequest,
  ): Promise<{ kind: "added"; path: string } | { kind: "rejected"; reason: WorktreeRejection }> {
    const failed = { kind: "rejected", reason: "failed" } as const;
    if (this.#closed) return failed;
    const commonDir = await this.#repositoryOf(base);
    if (!commonDir || this.#closed) return failed;
    const entry = this.#entry(commonDir);
    const projection = await entry.projection;
    if (!projection?.worktrees.some(({ path }) => path === base)) return failed;
    const outcome = await addWorktree(this.#git, projection, base, request);
    if (outcome.kind === "rejected") return outcome;
    clearTimeout(entry.timer);
    await this.#recompute(entry);
    const after = await entry.projection;
    for (const { path } of after?.worktrees ?? [])
      if (await samePath(path, outcome.target)) return { kind: "added", path };
    return failed;
  }

  /** 某个仓库重算出不同的投影后调用 listener；返回取消订阅。 */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  close(): void {
    this.#closed = true;
    for (const entry of this.#repositories.values()) this.#release(entry);
    this.#repositories.clear();
    this.#cwds.clear();
    this.#listeners.clear();
  }

  #run(args: readonly string[], cwd: string): Promise<string | undefined> {
    return this.#git.run(args, cwd);
  }

  /** cwd 所属仓库的公共 git 目录（真实路径），不在仓库里时为 undefined。 */
  #repositoryOf(cwd: string): Promise<string | undefined> {
    if (!isAbsolute(cwd)) return Promise.resolve(undefined);
    const now = Date.now();
    const cached = this.#cwds.get(cwd);
    if (cached && now - cached.at < CWD_TTL_MS) return cached.repository;
    const repository = this.#run(
      ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"],
      cwd,
    ).then(async (output) => {
      const lines = output?.split("\n").filter(Boolean);
      const commonDir = lines?.[1];
      if (!commonDir) return undefined;
      return realpath(resolve(cwd, commonDir)).catch(() => undefined);
    });
    this.#cwds.set(cwd, { at: now, repository });
    return repository;
  }

  #entry(commonDir: string): RepositoryEntry {
    const existing = this.#repositories.get(commonDir);
    if (existing) {
      existing.usedAt = Date.now();
      return existing;
    }
    const entry: RepositoryEntry = {
      commonDir,
      usedAt: Date.now(),
      projection: this.#compute(commonDir),
      watchers: [],
      worktreesWatcher: undefined,
      timer: undefined,
      generation: 0,
    };
    this.#repositories.set(commonDir, entry);
    this.#watch(entry);
    return entry;
  }

  async #compute(commonDir: string): Promise<RepositoryProjection | undefined> {
    // 在公共目录里跑：不依赖某个工作树还在，`HEAD` 就是主工作树的 HEAD。
    const listed = await this.#run(["worktree", "list", "--porcelain", "-z"], commonDir);
    if (listed === undefined) return undefined;
    const worktrees = parseWorktreeList(listed);
    const main = worktrees[0];
    if (!main) return undefined;
    const behind =
      main.branch === null
        ? undefined
        : await this.#run(["rev-list", "--count", "HEAD..@{upstream}"], commonDir);
    const count = behind === undefined ? Number.NaN : Number(behind.trim());
    const projection = repositoryProjectionSchema.safeParse({
      branch: main.branch,
      head: main.branch === null && main.head ? main.head.slice(0, 7) : null,
      behind: Number.isSafeInteger(count) && count >= 0 ? count : null,
      worktrees: worktrees.map(({ path, branch, head }) => ({
        path,
        branch,
        head: head ? head.slice(0, 7) : null,
      })),
    });
    return projection.success ? projection.data : undefined;
  }

  #watch(entry: RepositoryEntry): void {
    const { commonDir } = entry;
    const changed = () => this.#schedule(entry);
    const add = (path: string, recursive: boolean, filter?: (name: string) => boolean) => {
      try {
        const watcher = watch(path, { recursive, persistent: false }, (_event, name) => {
          if (!filter || !name || filter(name)) changed();
        });
        watcher.on("error", () => watcher.close());
        return watcher;
      } catch {
        // 目录不存在或不可读：这一路不监听，投影仍按请求时的结果。
        return undefined;
      }
    };
    const root = add(commonDir, false, (name) => {
      if (name === "worktrees") this.#watchWorktrees(entry, changed);
      return name === "HEAD" || name === "packed-refs" || name === "worktrees";
    });
    const refs = add(join(commonDir, "refs"), true);
    entry.watchers = [root, refs].filter((watcher) => watcher !== undefined);
    this.#watchWorktrees(entry, changed);
  }

  /** 链接工作树的 HEAD 在 `worktrees/<名字>/HEAD`；只关心 HEAD 和工作树的增删，忽略 index 等频繁写入。 */
  #watchWorktrees(entry: RepositoryEntry, changed: () => void): void {
    entry.worktreesWatcher?.close();
    entry.worktreesWatcher = undefined;
    const path = join(entry.commonDir, "worktrees");
    if (!existsSync(path)) return;
    try {
      const watcher = watch(path, { recursive: true, persistent: false }, (_event, name) => {
        const file = name ?? "";
        if (!file || !file.includes("/") || basename(file) === "HEAD") changed();
      });
      watcher.on("error", () => watcher.close());
      entry.worktreesWatcher = watcher;
    } catch {
      // 同上：监听不到就只靠下次请求。
    }
  }

  #schedule(entry: RepositoryEntry): void {
    if (this.#closed || this.#repositories.get(entry.commonDir) !== entry) return;
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => void this.#recompute(entry), this.#debounceMs);
  }

  async #recompute(entry: RepositoryEntry): Promise<void> {
    entry.timer = undefined;
    const generation = ++entry.generation;
    const before = await entry.projection;
    const next = this.#compute(entry.commonDir);
    entry.projection = next;
    const after = await next;
    if (this.#closed || generation !== entry.generation) return;
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    for (const listener of this.#listeners) listener();
  }

  #sweep(): void {
    const now = Date.now();
    for (const [commonDir, entry] of this.#repositories) {
      if (now - entry.usedAt < REPOSITORY_IDLE_MS) continue;
      this.#release(entry);
      this.#repositories.delete(commonDir);
    }
    for (const [cwd, cached] of this.#cwds)
      if (now - cached.at >= CWD_TTL_MS) this.#cwds.delete(cwd);
  }

  #release(entry: RepositoryEntry): void {
    clearTimeout(entry.timer);
    for (const watcher of entry.watchers) watcher.close();
    entry.worktreesWatcher?.close();
  }
}
