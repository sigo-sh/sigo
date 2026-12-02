import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { test } from "vitest";

import { main, parseArgs } from "./cli.mjs";
import { evidenceTemplate } from "./evidence.mjs";
import { criteriaOf } from "./issue.mjs";

test("参数解析：子命令、开关、带值参数、票号", () => {
  const close = parseArgs(["close", "SIGO-1", "--blocked", "缺真机", "--dry-run"]);
  assert.equal(close.command, "close");
  assert.equal(close.id, "SIGO-1");
  assert.equal(close.values.get("--blocked"), "缺真机");
  assert.ok(close.flags.has("--dry-run"));
  assert.equal(parseArgs(["check"]).command, "check");
  assert.deepEqual(
    parseArgs(["start", "SIGO-1", "--board", "TerminalViewport", "--board", "PaneCard"]).boards,
    ["TerminalViewport", "PaneCard"],
  );
  assert.deepEqual(parseArgs(["show", "SIGO-1"]).id, "SIGO-1");
  assert.deepEqual(parseArgs(["pipeline", "show", "SIGO-2"]), {
    command: "pipeline",
    rest: ["show", "SIGO-2"],
  });
});

test("参数解析：未知命令、未知开关、缺值、票号非法、互斥开关都报用法", () => {
  for (const argv of [
    [],
    ["ship", "SIGO-1"],
    ["start", "SIGO-1", "--force"],
    ["start", "SIGO-1", "--board", "../invalid"],
    ["land", "SIGO-1", "--branch"],
    ["close", "HERD-1"],
    ["close", "SIGO-1", "--in-review", "--blocked", "x"],
    ["check", "SIGO-1"],
  ]) {
    assert.ok(parseArgs(argv).error, argv.join(" "));
  }
});

test("show 只读一张票并输出 JSON，自动走 tracker 的 sigo 工作区解析", () => {
  const lines = [];
  const tracker = {
    get: (id) => ({ identifier: id, title: "测试票", status: "in_review" }),
  };
  assert.equal(main(["show", "SIGO-195"], { tracker, out: (text) => lines.push(text) }), 0);
  assert.deepEqual(JSON.parse(lines.join("")), {
    identifier: "SIGO-195",
    title: "测试票",
    status: "in_review",
  });
});

test("evidence 独立校验证据且不写票面", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "sigo-evidence-cli-")));
  try {
    execFileSync("git", ["init", "-q"], { cwd: root });
    const dir = join(root, ".scratch", "ticket", "SIGO-1");
    mkdirSync(dir, { recursive: true });
    const issue = { identifier: "SIGO-1", description: "- [ ] 可验证" };
    const tracker = { get: () => issue };
    const file = join(dir, "evidence.md");
    writeFileSync(file, evidenceTemplate("SIGO-1", criteriaOf(issue.description)));
    const errors = [];
    assert.equal(
      main(["evidence", "SIGO-1"], { cwd: root, tracker, err: (s) => errors.push(s) }),
      1,
    );
    assert.match(errors.join(""), /模板占位/);
    writeFileSync(
      file,
      readFileSync(file, "utf8")
        .replace("`<命令>` → <实际输出摘要>", "`pnpm check` → 通过")
        .replace("[ ] 可验证 →", "[x] 可验证 → 已验证"),
    );
    assert.equal(main(["evidence", "SIGO-1"], { cwd: root, tracker, out: () => {} }), 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("用法错退出 2，不碰 tracker", () => {
  const errors = [];
  const tracker = new Proxy({}, { get: () => assert.fail("不应读 tracker") });
  assert.equal(main(["close"], { tracker, err: (text) => errors.push(text) }), 2);
  assert.equal(
    main(["pipeline", "nope", "SIGO-1"], { tracker, err: (text) => errors.push(text) }),
    2,
  );
  assert.ok(errors.every((text) => text.includes("用法")));
});

test("pipeline 的环境错误不伪装成用法错", () => {
  const tracker = {
    children: () => {
      throw new Error("multica: not logged in");
    },
  };
  assert.throws(
    () => main(["pipeline", "next", "SIGO-999999"], { tracker, err: () => {} }),
    /not logged in/,
  );
});

test("pipeline plan：父票缺验收框时在规划表后提示，好在确认门上处理", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "sigo-ticket-cli-")));
  const git = (args) => execFileSync("git", args, { cwd: root, stdio: "ignore" });
  try {
    git(["init", "-q", "-b", "main"]);
    git(["config", "user.email", "test@example.com"]);
    git(["config", "user.name", "test"]);
    git(["config", "commit.gpgsign", "false"]);
    writeFileSync(join(root, "README.md"), "x\n");
    git(["add", "-A"]);
    git(["commit", "-q", "-m", "init"]);
    const child = {
      identifier: "SIGO-901",
      number: 901,
      status: "todo",
      description: "- [ ] 能跑\n\n## 阻塞于\n无",
      labels: [{ name: "ready-for-agent" }],
    };
    const tracker = {
      children: () => ({ stages: [{ stage: 1, issues: [child] }], unstaged: [] }),
      get: (id) => ({ identifier: id, description: "## User Stories\n\n1. 作为用户…" }),
    };
    const lines = [];
    assert.equal(
      main(["pipeline", "plan", "SIGO-900"], {
        cwd: root,
        tracker,
        out: (text) => lines.push(text),
      }),
      0,
    );
    assert.match(lines.join(""), /父票 SIGO-900 票面没有 `- \[ \]` 验收标准/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
