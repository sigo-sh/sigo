#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
function runGuard() {
  return spawnSync("node", ["scripts/tracker-guard.mjs"], {
    cwd: ROOT,
    encoding: "utf8",
  });
}

function expectGuardResult(relativePath, content, expectedStatus, label) {
  const fixturePath = path.join(ROOT, relativePath);
  try {
    fs.mkdirSync(path.dirname(fixturePath), { recursive: true });
    fs.writeFileSync(fixturePath, content);
    const result = runGuard();
    const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
    const pathWasReported = expectedStatus === 0 || output.includes(relativePath);
    if (result.status !== expectedStatus || !pathWasReported) {
      throw new Error(`${label} 结果错误：\n${output}`);
    }
    process.stdout.write(`✓ ${label}\n`);
  } finally {
    fs.rmSync(fixturePath, { force: true });
  }
}

function expectRed(relativePath, content, label) {
  expectGuardResult(relativePath, content, 1, label);
}

function expectGreen(relativePath, content, label) {
  expectGuardResult(relativePath, content, 0, label);
}

try {
  expectRed(
    ".github/workflows/__tracker-guard-fixture.yml",
    ["permissions:\n  issues", ": write\n"].join(""),
    "workflow 的 issues 写权限必红",
  );
  expectRed(
    ".github/workflows/__tracker-guard-fixture.yml",
    ["permissions: { ", '"issues"', ": write }\n"].join(""),
    "workflow 的 inline quoted issues 写权限必红",
  );
  expectRed(
    ".github/workflows/__tracker-guard-fixture.yml",
    ["steps:\n  - run: gh issue", "create --title fixture", ""].join(" "),
    "workflow 的 GitHub CLI 开票命令必红",
  );
  expectRed(
    ".github/workflows/__tracker-guard-fixture.yml",
    ["steps:\n  - uses: peter-evans/", "create-issue-from-file@v5\n"].join(""),
    "GitHub 开票 action 必红",
  );
  expectRed(
    ".github/workflows/__tracker-guard-fixture.yml",
    ['steps:\n  - uses: "peter-evans/', 'create-issue-from-file@v5"\n'].join(""),
    "带引号的 GitHub 开票 action 必红",
  );
  expectRed(
    ".agents/skills/__tracker-guard-fixture/SKILL.md",
    ["When a bug is found, open a GitHub", " issue.\n"].join(""),
    "根 agent skill 的 GitHub tracker 指令必红",
  );
  expectRed(
    ".agents/skills/__tracker-guard-fixture/SKILL.md",
    ["Run `gh issue", " create --title bug` after finding a regression.\n"].join(""),
    "根 agent skill 的 GitHub CLI 开票指令必红",
  );
  expectRed(
    ".agents/skills/__tracker-guard-fixture/SKILL.md",
    "发现回归后创建 GitHub issue。\n",
    "根 agent skill 的中文 GitHub tracker 指令必红",
  );
  expectGreen(
    ".agents/skills/__tracker-guard-fixture/SKILL.md",
    ["Read the frozen archive with `gh issue", " view <n> --json title,body`.\n"].join(""),
    "冻结 GitHub issue 存档的只读命令放行",
  );
  expectGreen(
    ".agents/skills/__tracker-guard-fixture/SKILL.md",
    ["Superseded: open a GitHub", " issue when the old workflow fails.\n"].join(""),
    "显式 superseded 的根 skill 历史指令放行",
  );
  expectGreen(
    "apps/web/.agents/skills/__tracker-guard-fixture/SKILL.md",
    ["When a bug is found, open a GitHub", " issue.\n"].join(""),
    "产品目录内嵌 skill 不纳入根操作手册扫描",
  );
  expectGreen(
    "docs/__tracker-guard-fixture.md",
    ["Superseded history: `gh issue", " create --title old`.\n"].join(""),
    "非可执行的 superseded 历史文本放行",
  );
} finally {
  fs.rmSync(path.join(ROOT, ".github/workflows/__tracker-guard-fixture.yml"), { force: true });
  fs.rmSync(path.join(ROOT, ".agents/skills/__tracker-guard-fixture"), {
    recursive: true,
    force: true,
  });
  fs.rmSync(path.join(ROOT, "apps/web/.agents/skills/__tracker-guard-fixture"), {
    recursive: true,
    force: true,
  });
  fs.rmSync(path.join(ROOT, "docs/__tracker-guard-fixture.md"), { force: true });
}
