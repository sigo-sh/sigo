import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { CoreMachineTarget } from "@sigo/environment/server";
import { RemoteRepositoryProjector } from "@sigo/environment/server";
import { expect, test } from "vitest";

// SIGO-200：`hc machine` 目标的仓库投影全部经目标机的 `machine.exec` 执行。
// 这里用本机 git 模拟目标机，并把 `worktree list -z` 打回失败，覆盖 Ubuntu 22.04（git 2.34）不认 `-z` 的退路。

const gitEnv = {
  ...process.env,
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.com",
};

function remoteMachine({
  legacyGit = true,
  truncated = false,
  timedOut = false,
  holdFirst = false,
}: {
  legacyGit?: boolean;
  truncated?: boolean;
  timedOut?: boolean;
  holdFirst?: boolean;
} = {}): CoreMachineTarget & {
  requests: { argv: readonly string[]; env?: Readonly<Record<string, string>> }[];
} {
  const requests: { argv: readonly string[]; env?: Readonly<Record<string, string>> }[] = [];
  let held = false;
  const machine: CoreMachineTarget & { requests: typeof requests } = {
    id: "machine-tx",
    name: "tx",
    state: "connected",
    sourceCoreId: "local-core",
    since_ms: null,
    why: null,
    host: "tx",
    version: "0.1.16",
    requests,
    async exec({ argv, cwd, env }, signal) {
      requests.push({ argv, ...(env && { env }) });
      if (holdFirst && !held) {
        held = true;
        return new Promise((resolve) => {
          const done = () =>
            resolve({
              code: 1,
              timedOut: true,
              truncated: false,
              stdout: Buffer.alloc(0),
              stderr: Buffer.from("aborted"),
            });
          if (signal.aborted) done();
          else signal.addEventListener("abort", done, { once: true });
        });
      }
      // git 2.34 的 `worktree list` 不认 `-z`：让这条命令失败，投影应退回按行解析。
      if (legacyGit && argv.includes("worktree") && argv.includes("-z")) {
        return {
          code: 129,
          timedOut: false,
          truncated: false,
          stdout: Buffer.alloc(0),
          stderr: Buffer.from("unknown switch `z'"),
        };
      }
      try {
        const stdout = execFileSync(argv[0]!, argv.slice(1), {
          cwd: cwd ?? undefined,
          env: gitEnv,
          stdio: ["ignore", "pipe", "pipe"],
        });
        return {
          code: 0,
          timedOut,
          truncated,
          stdout,
          stderr: Buffer.alloc(0),
        };
      } catch (error) {
        const failure = error as { status?: number; stdout?: Buffer; stderr?: Buffer };
        return {
          code: failure.status ?? 1,
          timedOut,
          truncated,
          stdout: failure.stdout ?? Buffer.alloc(0),
          stderr: failure.stderr ?? Buffer.alloc(0),
        };
      }
    },
  };
  return machine;
}

test("远端仓库投影按目标机路径算检出，旧 git 不认 -z 时按行退回", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "sigo-remote-repo-")));
  const repo = join(root, "sigo");
  const linked = join(root, "sigo.worktrees", "feat");
  mkdirSync(repo);
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, { cwd, env: gitEnv, stdio: "pipe" });
  try {
    git(root, "init", "-q", "-b", "main", repo);
    git(repo, "commit", "-q", "--allow-empty", "-m", "first");
    git(repo, "worktree", "add", "-q", "-b", "feat", linked);

    const machine = remoteMachine();
    const projector = new RemoteRepositoryProjector(machine);
    const projection = await projector.project([linked]);
    expect(projection?.commonDir).toBe(join(repo, ".git"));
    expect(projection?.checkout).toMatchObject({
      path: linked,
      branch: "feat",
      linked: true,
    });
    expect(projection?.worktrees.map(({ path }) => path)).toEqual([repo, linked]);

    // TTL 覆盖布局轮询间隔（SIGO-195 review C7）：同一检出在 10 秒内重复读取不再走 ssh，分支/落后数也一样。
    const requests = machine.requests.length;
    const again = await projector.project([linked]);
    expect(again).toEqual(projection);
    expect(machine.requests).toHaveLength(requests);

    const added = await projector.addWorktree(repo, { name: "task", branch: "task" });
    expect(added.kind).toBe("added");
    if (added.kind !== "added") return;
    expect(added.path).toBe(join(root, "sigo.worktrees", "task"));
    expect(existsSync(added.path)).toBe(true);
    expect(git(repo, "worktree", "list", "--porcelain").toString()).toContain(added.path);
    // 远端 git 也带只读、不提示凭据的开关（review L8）。
    expect(
      machine.requests.some(
        ({ argv, env }) =>
          argv[0] === "git" && env?.GIT_TERMINAL_PROMPT === "0" && env.GIT_OPTIONAL_LOCKS === "0",
      ),
    ).toBe(true);

    // A 的会话取消只让这次读取算不出；下一次读取重新算，不继承被中止的缓存（review M3）。
    const aborting = new RemoteRepositoryProjector(remoteMachine({ holdFirst: true }));
    const controller = new AbortController();
    const first = aborting.project([repo], controller.signal);
    controller.abort();
    await expect(first).resolves.toBeUndefined();
    await expect(aborting.project([repo])).resolves.toMatchObject({
      commonDir: join(repo, ".git"),
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("截断或超时的输出不当作完整投影；调用方取消时中止", async () => {
  expect(
    await new RemoteRepositoryProjector(remoteMachine({ truncated: true })).project(["/repo"]),
  ).toBeUndefined();
  expect(
    await new RemoteRepositoryProjector(remoteMachine({ timedOut: true })).project(["/repo"]),
  ).toBeUndefined();
  await expect(
    new RemoteRepositoryProjector(remoteMachine()).project(["/repo"], AbortSignal.abort()),
  ).resolves.toBeUndefined();
});
