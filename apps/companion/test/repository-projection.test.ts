import { execFileSync } from "node:child_process";
import {
  chmodSync,
  readdirSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { RepositoryProjection } from "@sigo/environment/contract";
import { RepositoryProjector } from "@sigo/environment/server";
import { afterEach, beforeEach, expect, test } from "vitest";

// 仓库投影组件接临时真实仓库（ADR-0009）：分支、工作树、落后数，以及切分支、上游新提交、cwd 变化后更新；
// 恶意仓库 config（fsmonitor、hooks、外部 diff、textconv、ext 传输、凭据助手）一旦被执行就写哨兵文件。

let root: string;
let projector: RepositoryProjector;

const gitEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.com",
};

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, env: gitEnv, encoding: "utf8", stdio: "pipe" });
}

/** 工作树 HEAD 的 7 位短提交号，独立于投影组件向 git 询问。 */
function headOf(cwd: string): string {
  return git(cwd, "rev-parse", "--short=7", "HEAD").trim();
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "sigo-repo-")));
  projector = new RepositoryProjector({ debounceMs: 20 });
});

afterEach(() => {
  projector.close();
  rmSync(root, { recursive: true, force: true });
});

/** origin（裸仓库）→ 克隆 main，带一个提交并跟踪 origin/main。 */
function cloneWithUpstream(): { origin: string; main: string } {
  const origin = join(root, "origin.git");
  git(root, "init", "-q", "--bare", "-b", "main", origin);
  const main = join(root, "main");
  git(root, "clone", "-q", origin, main);
  git(main, "commit", "-q", "--allow-empty", "-m", "first");
  git(main, "push", "-q", "-u", "origin", "main");
  return { origin, main };
}

/** 等到投影满足条件：监听触发重算后，下一次 project 读到新结果。 */
async function until(
  cwds: string[],
  check: (projection: RepositoryProjection | undefined) => boolean,
): Promise<RepositoryProjection | undefined> {
  const deadline = Date.now() + 5000;
  for (;;) {
    const projection = await projector.project(cwds);
    if (check(projection)) return projection;
    if (Date.now() > deadline) return projection;
    await new Promise((done) => setTimeout(done, 50));
  }
}

test("分支、工作树、落后数正确，切分支、上游新提交、新工作树后更新", async () => {
  const { origin, main } = cloneWithUpstream();
  const feature = join(root, "feature");
  git(main, "worktree", "add", "-q", "-b", "feat/x", feature);
  mkdirSync(join(feature, "src"));

  // 两个窗格的 cwd 一个在主工作树，一个在链接工作树的子目录，都算同一个仓库。
  const cwds = [main, join(feature, "src")];
  expect(await projector.project(cwds)).toEqual({
    branch: "main",
    head: null,
    behind: 0,
    worktrees: [
      { path: main, branch: "main", head: headOf(main) },
      { path: feature, branch: "feat/x", head: headOf(feature) },
    ],
  });

  let notified = 0;
  projector.subscribe(() => (notified += 1));

  // 另一份克隆往 origin 推两个提交，主工作树 fetch 后落后 2（只按本地跟踪引用算，组件自己不 fetch）。
  const other = join(root, "other");
  git(root, "clone", "-q", origin, other);
  git(other, "commit", "-q", "--allow-empty", "-m", "second");
  git(other, "commit", "-q", "--allow-empty", "-m", "third");
  git(other, "push", "-q", "origin", "main");
  git(main, "fetch", "-q", "origin");
  expect((await until(cwds, (p) => p?.behind === 2))?.behind).toBe(2);
  expect(notified).toBeGreaterThan(0);

  // 主工作树切到没有上游的新分支：分支跟着变，落后数为空。
  git(main, "switch", "-q", "-c", "topic");
  const switched = await until(cwds, (p) => p?.branch === "topic");
  expect(switched).toMatchObject({ branch: "topic", behind: null });

  // 在主工作树上新提交、切回 main 再拉齐：落后数归零。
  git(main, "commit", "-q", "--allow-empty", "-m", "topic work");
  git(main, "switch", "-q", "main");
  git(main, "merge", "-q", "--ff-only", "origin/main");
  expect(await until(cwds, (p) => p?.branch === "main" && p.behind === 0)).toMatchObject({
    branch: "main",
    behind: 0,
  });

  // 新加一个工作树：列表跟着变。
  const third = join(root, "third");
  git(main, "worktree", "add", "-q", "--detach", third);
  const added = await until(cwds, (p) => p?.worktrees.length === 3);
  expect(added?.worktrees.at(-1)).toEqual({ path: third, branch: null, head: headOf(third) });

  // 链接工作树里切分支：它那一行的分支跟着变。
  git(feature, "switch", "-q", "-c", "feat/y");
  const renamed = await until(cwds, (p) => p?.worktrees[1]?.branch === "feat/y");
  expect(renamed?.worktrees[1]).toEqual({
    path: feature,
    branch: "feat/y",
    head: headOf(feature),
  });
});

test("cwd 变化后改投窗格最多的仓库，分离 HEAD 时给短提交号", async () => {
  const { main } = cloneWithUpstream();
  const second = join(root, "second");
  git(root, "init", "-q", "-b", "trunk", second);
  git(second, "commit", "-q", "--allow-empty", "-m", "only");
  const sha = git(second, "rev-parse", "HEAD").trim();
  git(second, "switch", "-q", "--detach", "HEAD");

  expect((await projector.project([main, main, second]))?.branch).toBe("main");
  // 终端换目录：多数窗格到了 second。
  expect(await projector.project([main, second, second])).toEqual({
    branch: null,
    head: sha.slice(0, 7),
    behind: null,
    worktrees: [{ path: second, branch: null, head: sha.slice(0, 7) }],
  });
  // 平票取先出现的仓库。
  expect((await projector.project([second, main]))?.head).toBe(sha.slice(0, 7));
});

test("非 git 目录、不存在的目录、相对路径都只得到空投影", async () => {
  const plain = join(root, "plain");
  mkdirSync(plain);
  expect(await projector.project([])).toBeUndefined();
  expect(await projector.project([plain])).toBeUndefined();
  expect(await projector.project([join(root, "missing")])).toBeUndefined();
  expect(await projector.project(["relative/dir"])).toBeUndefined();
});

test("恶意仓库 config 不被执行：fsmonitor、hooks、外部 diff、textconv、网络与凭据", async () => {
  const sentinels = join(root, "sentinels");
  mkdirSync(sentinels);
  const trap = (name: string) => {
    const script = join(root, `${name}.sh`);
    writeFileSync(script, `#!/bin/sh\necho "$0 $*" > "${join(sentinels, name)}"\nexit 1\n`);
    chmodSync(script, 0o755);
    return script;
  };

  const { main } = cloneWithUpstream();
  writeFileSync(join(main, "file.txt"), "one\n");
  writeFileSync(join(main, ".gitattributes"), "*.txt diff=evil\n");
  git(main, "add", ".");
  git(main, "commit", "-q", "-m", "files");
  git(main, "push", "-q", "origin", "main");

  const hooks = join(root, "hooks");
  mkdirSync(hooks);
  const hook = trap("hook");
  for (const name of ["pre-commit", "post-checkout", "reference-transaction", "post-index-change"])
    writeFileSync(join(hooks, name), `#!/bin/sh\nexec "${hook}" "$@"\n`, { mode: 0o755 });

  // 仓库作者控制的 config：每一项被执行都会写自己的哨兵文件。
  const config: [string, string][] = [
    ["core.fsmonitor", trap("fsmonitor")],
    ["core.hooksPath", hooks],
    ["diff.external", trap("external-diff")],
    ["diff.evil.textconv", trap("textconv")],
    ["core.pager", trap("pager")],
    ["core.askPass", trap("askpass")],
    ["credential.helper", `!${trap("credential")}`],
    ["core.sshCommand", trap("ssh")],
    ["protocol.ext.allow", "always"],
    ["remote.origin.url", `ext::${trap("network")} %S`],
  ];
  for (const [key, value] of config) git(main, "config", key, value);
  writeFileSync(join(main, "file.txt"), "two\n");

  const projection = await projector.project([main]);
  expect(projection).toMatchObject({ branch: "main", behind: 0 });
  await new Promise((done) => setTimeout(done, 200));
  // 任何一项被执行都会留下哨兵文件。
  expect(readdirSync(sentinels)).toEqual([]);

  // 反证陷阱有效：不加固的普通 git 操作会触发这些哨兵。
  const run = (...args: string[]) => {
    try {
      git(main, ...args);
    } catch {
      // 陷阱脚本以 1 退出，git 失败是预期的；只看哨兵文件。
    }
  };
  run("status");
  run("diff", "--ext-diff");
  run("diff", "--no-ext-diff", "--textconv");
  run("commit", "-q", "-am", "trigger hooks");
  run("fetch", "origin");
  expect(readdirSync(sentinels)).toEqual(
    expect.arrayContaining(["fsmonitor", "hook", "external-diff", "textconv", "network"]),
  );
});
