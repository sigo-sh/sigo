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

function remoteMachine({ legacyGit = true }: { legacyGit?: boolean } = {}): CoreMachineTarget {
  return {
    id: "machine-tx",
    name: "tx",
    state: "connected",
    since: null,
    why: null,
    host: "tx",
    version: "0.1.16",
    async exec({ argv, cwd }) {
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
          timedOut: false,
          truncated: false,
          stdout,
          stderr: Buffer.alloc(0),
        };
      } catch (error) {
        const failure = error as { status?: number; stdout?: Buffer; stderr?: Buffer };
        return {
          code: failure.status ?? 1,
          timedOut: false,
          truncated: false,
          stdout: failure.stdout ?? Buffer.alloc(0),
          stderr: failure.stderr ?? Buffer.alloc(0),
        };
      }
    },
  };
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

    const added = await projector.addWorktree(repo, { name: "task", branch: "task" });
    expect(added.kind).toBe("added");
    if (added.kind !== "added") return;
    expect(added.path).toBe(join(root, "sigo.worktrees", "task"));
    expect(existsSync(added.path)).toBe(true);
    expect(git(repo, "worktree", "list", "--porcelain").toString()).toContain(added.path);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
