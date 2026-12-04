// 生命周期在临时 git 仓库 + 假 tracker 上跑通，不碰真实票和本仓库。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, test, vi } from "vitest";

import { checkProof, quickCheckProof, runCheck } from "../check/check.mjs";
import { runQuickCheck } from "../check/quick-check.mjs";
import { dirtyPaths } from "./git.mjs";
import { Blocked, cleanup, close, evidencePath, land, resolveBranch, start } from "./lifecycle.mjs";
import { hasState, loadState, saveState } from "./pipeline/state.mjs";

// 每个用例同步起多个真实 git 子进程（worktree、commit、check 记录），整套并发跑时会超过默认 5s。
vi.setConfig({ testTimeout: 30_000 });

/** 测试不读本机进程表：满负载下 lsof 太慢，残留进程判定由 processes.test 覆盖。 */
const noProcesses = () => [];

const run = (cwd, args) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

let root;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "sigo-ticket-test-")));
  run(root, ["init", "-q", "-b", "main"]);
  run(root, ["config", "user.email", "test@example.com"]);
  run(root, ["config", "user.name", "test"]);
  run(root, ["config", "commit.gpgsign", "false"]);
  writeFileSync(join(root, ".gitignore"), ".scratch/\nnode_modules/\n");
  writeFileSync(join(root, "README.md"), "x\n");
  run(root, ["add", "-A"]);
  run(root, ["commit", "-q", "-m", "init"]);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const DESCRIPTION = "## 验收标准\n\n- [ ] 能跑\n- [ ] 真机\n\n## 阻塞于\n\n无\n";

function fakeTracker(list) {
  const issues = new Map(list.map((issue) => [issue.identifier, structuredClone(issue)]));
  const comments = new Map();
  const writes = [];
  const find = (id) => {
    const issue = issues.get(id) ?? [...issues.values()].find((item) => item.id === id);
    if (!issue) throw new Error(`没有 ${id}`);
    return issue;
  };
  return {
    dryRun: false,
    writes,
    issues,
    get: (id) => structuredClone(find(id)),
    children: (id) => ({
      stages: [],
      unstaged: [...issues.values()].filter((item) => item.parent_issue_id === find(id).id),
    }),
    comments: (id) => comments.get(id) ?? [],
    setStatus: (id, status) => {
      writes.push(["status", id, status]);
      find(id).status = status;
    },
    setDescription: (id, description) => {
      writes.push(["description", id]);
      find(id).description = description;
    },
    addComment: (id, content) => {
      writes.push(["comment", id]);
      comments.set(id, [
        ...(comments.get(id) ?? []),
        { content, created_at: "2026-11-25T00:00:00Z" },
      ]);
    },
  };
}

const issue = (n, overrides = {}) => ({
  id: `uuid-${n}`,
  identifier: `SIGO-${n}`,
  number: n,
  status: "todo",
  parent_issue_id: null,
  labels: [{ name: "ready-for-agent" }],
  description: DESCRIPTION,
  ...overrides,
});

const createWorktree = (repo, branch) => {
  const dir = join(repo, ".scratch", "worktrees", branch.replaceAll("/", "-"));
  run(repo, ["worktree", "add", "-q", "-b", branch, dir, "main"]);
  return dir;
};
const noInstall = () => {};

function startTicket(tracker, id, options = {}) {
  return start(id, { cwd: root, tracker, createWorktree, install: noInstall, ...options });
}

function commitAndCheck(dir, id, status = 0) {
  writeFileSync(join(dir, `${id}.txt`), id);
  run(dir, ["add", "-A"]);
  run(dir, ["commit", "-q", "-m", `feat: x (${id})`]);
  runCheck(dir, { run: () => status });
}

function fillEvidence(dir, id, { real = "[x] 真机 → 真机上装好" } = {}) {
  writeFileSync(
    evidencePath(dir, id),
    `## 验收证据 ${id}\n\n- 命令与结果：\n  - \`node x\` → ok\n- 验收对照：\n` +
      `  - [x] 能跑 → ok\n  - ${real}\n- 偏差：\n  无\n- 过渡物：\n  无\n- 未验证：\n  无\n`,
  );
}

test("start：核前置、建 worktree、置 in_progress、生成证据模板；重跑复用", () => {
  const tracker = fakeTracker([issue(1)]);
  const lines = [];
  const dir = startTicket(tracker, "SIGO-1", {
    boards: ["TerminalViewport"],
    log: (line) => lines.push(line),
  });
  assert.ok(lines.some((line) => line.includes("TerminalViewport：规格或源码缺失")));
  assert.ok(dir.endsWith(join(".scratch", "worktrees", "feat-sigo-1")));
  const template = readFileSync(evidencePath(dir, "SIGO-1"), "utf8");
  assert.match(template, / {2}- \[ \] 真机 → $/m);
  assert.match(template, /开工验收安排：采集人.*可用时间.*设备或参考图/);
  assert.deepEqual(tracker.writes, [["status", "SIGO-1", "in_progress"]]);

  assert.equal(startTicket(tracker, "SIGO-1"), dir);
  assert.equal(tracker.writes.length, 1);
});

test("start：前置不满足不写任何东西", () => {
  const tracker = fakeTracker([
    issue(1, { description: DESCRIPTION.replace("无", "SIGO-2") }),
    issue(2, { status: "in_progress" }),
  ]);
  assert.throws(() => startTicket(tracker, "SIGO-1"), /阻塞于 SIGO-2（in_progress）/);
  assert.deepEqual(tracker.writes, []);
  assert.equal(existsSync(join(root, ".scratch", "worktrees")), false);
});

test("start --here 拒绝在 main 上开工", () => {
  assert.throws(
    () => startTicket(fakeTracker([issue(1)]), "SIGO-1", { here: true }),
    /--here 不能在 main 上开工/,
  );
});

test("close：check 记录、提交、证据齐了才写；回写验收框、发证据、推 done；重跑不重复写", () => {
  const tracker = fakeTracker([issue(1)]);
  const dir = startTicket(tracker, "SIGO-1");

  assert.throws(
    () => close("SIGO-1", { cwd: dir, processes: noProcesses, tracker }),
    /没跑过 pnpm check:full/,
  );
  commitAndCheck(dir, "SIGO-1");
  assert.throws(
    () => close("SIGO-1", { cwd: dir, processes: noProcesses, tracker }),
    /证据 .* 要改/,
  );

  fillEvidence(dir, "SIGO-1");
  writeFileSync(join(dir, "stray.txt"), "x");
  assert.throws(
    () => close("SIGO-1", { cwd: dir, processes: noProcesses, tracker }),
    /工作区不干净：stray.txt/,
  );
  rmSync(join(dir, "stray.txt"));

  const report = close("SIGO-1", { cwd: dir, processes: noProcesses, tracker });
  assert.equal(report.exitCode, 0, report.text);
  assert.match(report.text, /SIGO-1 → done/);
  assert.match(report.text, /Multica 收票写入已完成。\n\n收尾复核通过/);
  assert.match(tracker.issues.get("SIGO-1").description, /- \[x\] 能跑\n- \[x\] 真机/);
  assert.deepEqual(tracker.writes.slice(1), [
    ["description", "SIGO-1"],
    ["comment", "SIGO-1"],
    ["status", "SIGO-1", "done"],
  ]);

  const residual = close("SIGO-1", {
    cwd: dir,
    processes: () => [{ pid: 22, ppid: 1, cwd: dir, tty: "??", executable: "node" }],
    tracker,
  });
  assert.equal(residual.exitCode, 1);
  assert.match(residual.text, /Multica 收票写入已完成。\n\n收尾复核有待处理项/);
  assert.equal(tracker.writes.length, 4);
});

test("close：check 失败、缺提交时拒绝；未验证项要显式 --in-review", () => {
  const tracker = fakeTracker([issue(1)]);
  const dir = startTicket(tracker, "SIGO-1");
  fillEvidence(dir, "SIGO-1", { real: "[ ] 真机 → 没有设备" });
  runCheck(dir, { run: () => 0 });
  assert.throws(
    () => close("SIGO-1", { cwd: dir, processes: noProcesses, tracker }),
    /没有标题含 SIGO-1 的提交/,
  );

  commitAndCheck(dir, "SIGO-1", 1);
  assert.throws(
    () => close("SIGO-1", { cwd: dir, processes: noProcesses, tracker }),
    /pnpm check:full 失败（退出码 1）/,
  );

  runCheck(dir, { run: () => 0 });
  assert.throws(
    () => close("SIGO-1", { cwd: dir, processes: noProcesses, tracker }),
    /还有未验证的验收标准：\n- 真机/,
  );
  const report = close("SIGO-1", { cwd: dir, processes: noProcesses, tracker, inReview: true });
  assert.equal(report.exitCode, 0, report.text);
  assert.match(report.text, /SIGO-1 → in_review/);
  assert.match(report.text, /⚠ 验收框：1 项未勾（in_review）/);
  assert.match(tracker.issues.get("SIGO-1").description, /- \[x\] 能跑\n- \[ \] 真机/);
});

test("close --blocked：动手前就卡住，模板原样也能收，复核不报 ✗", () => {
  const tracker = fakeTracker([issue(1)]);
  const dir = startTicket(tracker, "SIGO-1");
  const report = close("SIGO-1", { cwd: dir, processes: noProcesses, tracker, blocked: "缺真机" });
  assert.equal(report.exitCode, 0, report.text);
  assert.equal(tracker.issues.get("SIGO-1").status, "blocked");
  const comment = tracker.comments("SIGO-1")[0].content;
  assert.match(comment, /- 阻塞：缺真机\n[\s\S]*- 质量门：未跑/);
  assert.doesNotMatch(comment, /<命令>/);
});

test("close --in-review：快档通过可中间放行，明确延后全量；done 仍要求全量记录", () => {
  const tracker = fakeTracker([issue(1)]);
  const dir = startTicket(tracker, "SIGO-1");
  writeFileSync(join(dir, "feature.txt"), "feature\n");
  run(dir, ["add", "feature.txt"]);
  run(dir, ["commit", "-q", "-m", "feat: feature (SIGO-1)"]);
  fillEvidence(dir, "SIGO-1");
  let checks = 0;
  const result = close("SIGO-1", {
    cwd: dir,
    tracker,
    processes: noProcesses,
    inReview: true,
    fastCheck: (cwd) => {
      assert.equal(cwd, dir);
      checks++;
      return true;
    },
  });
  assert.equal(result.exitCode, 0, result.text);
  assert.equal(checks, 1);
  assert.equal(tracker.issues.get("SIGO-1").status, "in_review");
  const comment = tracker.comments("SIGO-1")[0].content;
  assert.match(comment, /`pnpm check` 通过/);
  assert.match(comment, /全量.*统一/);
  assert.doesNotMatch(comment, /`pnpm check:full` 通过/);
  assert.equal(checkProof(dir).ok, false);
  assert.throws(
    () => close("SIGO-1", { cwd: dir, tracker, processes: noProcesses }),
    /没跑过 pnpm check:full/,
  );
});

test("close --in-review：快档失败或检查期间代码变化，都不能写票", () => {
  const tracker = fakeTracker([issue(1)]);
  const dir = startTicket(tracker, "SIGO-1");
  writeFileSync(join(dir, "feature.txt"), "feature\n");
  run(dir, ["add", "feature.txt"]);
  run(dir, ["commit", "-q", "-m", "feat: feature (SIGO-1)"]);
  fillEvidence(dir, "SIGO-1");
  const options = { cwd: dir, tracker, processes: noProcesses, inReview: true };
  assert.throws(() => close("SIGO-1", { ...options, fastCheck: () => false }), /pnpm check 未通过/);
  assert.throws(
    () =>
      close("SIGO-1", {
        ...options,
        fastCheck: () => {
          writeFileSync(join(dir, "README.md"), "changed\n");
          return true;
        },
      }),
    /pnpm check 期间代码变化/,
  );
  assert.deepEqual(tracker.writes, [["status", "SIGO-1", "in_progress"]]);
  assert.equal(checkProof(dir).ok, false);
});

test("close --in-review：同 tree 已有绿色快档记录时直接复用；改动后失效；done 仍拒认快档", () => {
  const tracker = fakeTracker([issue(1)]);
  const dir = startTicket(tracker, "SIGO-1");
  writeFileSync(join(dir, "feature.txt"), "feature\n");
  run(dir, ["add", "feature.txt"]);
  run(dir, ["commit", "-q", "-m", "feat: feature (SIGO-1)"]);
  fillEvidence(dir, "SIGO-1");

  assert.equal(runQuickCheck(dir, { held: false, run: () => 0 }), 0);
  assert.equal(quickCheckProof(dir).ok, true);

  let checks = 0;
  const result = close("SIGO-1", {
    cwd: dir,
    tracker,
    processes: noProcesses,
    inReview: true,
    fastCheck: () => {
      checks++;
      return true;
    },
  });
  assert.equal(result.exitCode, 0, result.text);
  assert.equal(checks, 0);
  assert.match(result.text, /复用 pnpm check 记录/);
  assert.equal(tracker.issues.get("SIGO-1").status, "in_review");

  // 最终 done 依然必须跑 pnpm check:full，不接受快档缓存。
  assert.throws(
    () => close("SIGO-1", { cwd: dir, tracker, processes: noProcesses }),
    /没跑过 pnpm check:full/,
  );

  // 新提交改变 tree 后，旧快档记录不再命中。
  writeFileSync(join(dir, "feature.txt"), "feature-v2\n");
  run(dir, ["add", "feature.txt"]);
  run(dir, ["commit", "-q", "-m", "feat: feature v2 (SIGO-1)"]);
  close("SIGO-1", {
    cwd: dir,
    tracker,
    processes: noProcesses,
    inReview: true,
    fastCheck: () => {
      checks++;
      return true;
    },
  });
  assert.equal(checks, 1);
});

test("close --in-review --dry-run：无缓存时不触发 fastCheck，只报告将执行的动作", () => {
  const tracker = fakeTracker([issue(1)]);
  const dir = startTicket(tracker, "SIGO-1");
  writeFileSync(join(dir, "feature.txt"), "feature\n");
  run(dir, ["add", "feature.txt"]);
  run(dir, ["commit", "-q", "-m", "feat: feature (SIGO-1)"]);
  fillEvidence(dir, "SIGO-1");

  tracker.dryRun = true;
  let checks = 0;
  const result = close("SIGO-1", {
    cwd: dir,
    tracker,
    processes: noProcesses,
    inReview: true,
    fastCheck: () => {
      checks++;
      return true;
    },
  });
  assert.equal(result.exitCode, 0, result.text);
  assert.equal(checks, 0);
  assert.match(result.text, /未命中 pnpm check 缓存/);
  assert.match(result.text, /dry-run/);
});

test("父票的提交只带子票号也算本票提交，复核通过", () => {
  const tracker = fakeTracker([
    issue(10, { status: "in_progress" }),
    issue(11, { parent_issue_id: "uuid-10", status: "done" }),
  ]);
  const dir = createWorktree(root, "feat/sigo-10-pipeline");
  start("SIGO-10", { cwd: dir, processes: noProcesses, tracker, here: true });
  commitAndCheck(dir, "SIGO-11");
  fillEvidence(dir, "SIGO-10");
  const report = close("SIGO-10", { cwd: dir, processes: noProcesses, tracker });
  assert.equal(report.exitCode, 0, report.text);
  assert.match(report.text, /✓ 提交：\w+ feat: x \(SIGO-11\)/);
});

test("start 复用已有的 feat/sigo-<n>-* 分支，多个时停下", () => {
  const tracker = fakeTracker([issue(10)]);
  const dir = createWorktree(root, "feat/sigo-10-pipeline");
  assert.equal(startTicket(tracker, "SIGO-10"), dir);
  run(root, ["branch", "feat/sigo-10"]);
  assert.throws(() => startTicket(tracker, "SIGO-10"), /多个分支对应 SIGO-10/);
});

test("cleanup 在主检出不在 main 时先停，不动 worktree", () => {
  const tracker = fakeTracker([issue(1)]);
  const dir = startTicket(tracker, "SIGO-1");
  run(root, ["switch", "-q", "-c", "feat/other"]);
  assert.throws(() => cleanup("SIGO-1", { cwd: root }), /主检出不在 main 上（feat\/other）/);
  assert.ok(existsSync(dir));
});

test("工作区路径原样报出：中文、空格、重命名取新路径", () => {
  writeFileSync(join(root, "设计 稿.md"), "x");
  run(root, ["mv", "README.md", "README2.md"]);
  assert.deepEqual(new Set(dirtyPaths(root)), new Set(["README2.md", "设计 稿.md"]));
});

test("流水线子票：--here 共用父票 worktree，close 自动放行状态文件", () => {
  const tracker = fakeTracker([
    issue(10, { status: "in_progress" }),
    issue(11, { parent_issue_id: "uuid-10" }),
  ]);
  const dir = createWorktree(root, "feat/sigo-10-pipeline");
  saveState(dir, "SIGO-10", {
    parent: "SIGO-10",
    base: "x",
    resolved: [],
    tickets: [{ id: "SIGO-11", status: "running", line: "main", model: "opus", commit: "" }],
  });
  assert.equal(start("SIGO-11", { cwd: dir, processes: noProcesses, tracker, here: true }), dir);
  commitAndCheck(dir, "SIGO-11");
  fillEvidence(dir, "SIGO-11");
  close("SIGO-11", { cwd: dir, processes: noProcesses, tracker });
  const ticket = loadState(dir, "SIGO-10").tickets[0];
  assert.equal(ticket.status, "done");
  assert.equal(ticket.commit, run(dir, ["rev-parse", "--short", "HEAD"]));
});

test("父票先 land 再 close：按流水线状态的 base 取提交，不因 main 已前进而报缺提交", () => {
  const tracker = fakeTracker([
    issue(10, { status: "in_progress" }),
    issue(11, { parent_issue_id: "uuid-10", status: "done" }),
  ]);
  const base = run(root, ["rev-parse", "HEAD"]);
  const dir = createWorktree(root, "feat/sigo-10-pipeline");
  saveState(dir, "SIGO-10", { parent: "SIGO-10", base, tickets: [] });
  start("SIGO-10", { cwd: dir, processes: noProcesses, tracker, here: true });
  commitAndCheck(dir, "SIGO-11");
  fillEvidence(dir, "SIGO-10");
  assert.match(land("SIGO-10", { cwd: dir, fastCheck: () => true }), /已 ff 合入 main/);

  const report = close("SIGO-10", { cwd: dir, processes: noProcesses, tracker });
  assert.equal(report.exitCode, 0, report.text);
  assert.match(report.text, /✓ 提交：\w+ feat: x \(SIGO-11\)/);
});

test("land 只合 check 全绿且能 ff 的分支；cleanup 归档证据并删 worktree 与分支", () => {
  const tracker = fakeTracker([issue(1)]);
  const dir = startTicket(tracker, "SIGO-1");
  writeFileSync(join(dir, "SIGO-1.txt"), "x");
  run(dir, ["add", "-A"]);
  run(dir, ["commit", "-q", "-m", "feat: x (SIGO-1)"]);
  assert.throws(() => land("SIGO-1", { cwd: dir, fastCheck: () => false }), /pnpm check 也未通过/);
  assert.throws(() => cleanup("SIGO-1", { cwd: dir }), /还没合入 main/);

  runCheck(dir, { run: () => 0 });
  assert.ok(checkProof(root, "feat/sigo-1").ok);
  assert.match(land("SIGO-1", { cwd: dir, fastCheck: () => true }), /feat\/sigo-1 已 ff 合入 main/);
  assert.equal(run(root, ["rev-parse", "main"]), run(dir, ["rev-parse", "HEAD"]));

  const removed = [];
  const out = cleanup("SIGO-1", {
    cwd: root,
    now: () => new Date("2026-11-25T01:02:03Z"),
    removeWorktree: (repo, path) => {
      removed.push(path);
      run(repo, ["worktree", "remove", path]);
    },
  });
  assert.deepEqual(removed, [dir]);
  assert.match(out, /已删分支 feat\/sigo-1/);
  assert.ok(
    existsSync(
      join(
        root,
        ".scratch",
        "ticket-archive",
        "feat-sigo-1-2026-11-25T010203.000Z",
        "SIGO-1",
        "evidence.md",
      ),
    ),
  );
});

test("land 拒绝不能 ff 的分支", () => {
  const tracker = fakeTracker([issue(1)]);
  const dir = startTicket(tracker, "SIGO-1");
  commitAndCheck(dir, "SIGO-1");
  writeFileSync(join(root, "README.md"), "y\n");
  run(root, ["commit", "-q", "-am", "main moved"]);
  assert.throws(() => land("SIGO-1", { cwd: root, fastCheck: () => true }), /不能 ff 到 main/);
});

test("分支解析：唯一匹配 feat/sigo-<n> 或 feat/sigo-<n>-*", () => {
  run(root, ["branch", "feat/sigo-5-pipeline"]);
  assert.equal(resolveBranch(root, "SIGO-5"), "feat/sigo-5-pipeline");
  assert.throws(() => resolveBranch(root, "SIGO-50"), Blocked);
  run(root, ["branch", "feat/sigo-5"]);
  assert.throws(() => resolveBranch(root, "SIGO-5"), /多个分支/);
});

test("check 期间工作区内容变了不写记录", () => {
  const status = runCheck(root, {
    run: (cwd) => {
      mkdirSync(join(cwd, "src"), { recursive: true });
      writeFileSync(join(cwd, "src", "gen.ts"), "x");
      return 0;
    },
  });
  assert.equal(status, 1);
  assert.equal(checkProof(root).ok, false);
  assert.equal(hasState(root, "SIGO-1"), false);
});
