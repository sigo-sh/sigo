import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { TEST_EVIDENCE_CATALOG } from "./catalog";
import { createEvidenceRunContext, finalizeEvidenceRun } from "./evidence-run";
import type { EvidenceSnapshot } from "./model.types";

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("createEvidenceRunContext", () => {
  // 在一次性小仓库里跑真 git：对整个 monorepo 跑 `git status --porcelain` 在 CI 冷检出上要 5s+，会撞用例超时
  it("一次采集仓库身份并固定整轮生成时间", () => {
    const repoRoot = realpathSync(mkdtempSync(join(tmpdir(), "sigla-evidence-repo-")));
    temporaryDirectories.push(repoRoot);
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" }).trim();
    git("init", "--quiet");
    git(
      "-c",
      "user.name=evidence-test",
      "-c",
      "user.email=evidence-test@example.invalid",
      "commit",
      "--quiet",
      "--allow-empty",
      "--no-verify",
      "-m",
      "init",
    );
    const nested = join(repoRoot, "tooling", "test-evidence");
    mkdirSync(nested, { recursive: true });
    const generatedAt = new Date("2026-08-31T00:00:00.000Z");

    const context = createEvidenceRunContext(nested, generatedAt);

    expect(context.repoRoot).toBe(repoRoot);
    expect(context.generatedAt).toBe(generatedAt.toISOString());
    expect(context.git.sha).toBe(git("rev-parse", "HEAD"));
    expect(context.git.dirty).toBe(false);

    writeFileSync(join(nested, "untracked.txt"), "x");
    expect(createEvidenceRunContext(nested, generatedAt).git.dirty).toBe(true);
  });
});

describe("finalizeEvidenceRun", () => {
  it("用同一份渲染结果写产物并生成父命令摘要", () => {
    const outputDirectory = mkdtempSync(join(tmpdir(), "sigla-evidence-run-"));
    temporaryDirectories.push(outputDirectory);
    const snapshot: EvidenceSnapshot = {
      schemaVersion: 1,
      generatedAt: "2026-08-31T00:00:00.000Z",
      git: { sha: "abc123", dirty: false },
      suites: [],
      assets: [],
      assetDiagnostics: [],
      evidence: [],
    };

    const result = finalizeEvidenceRun({
      outputDirectory,
      catalog: TEST_EVIDENCE_CATALOG,
      snapshot,
    });

    expect(result.consoleOutput).toContain(result.artifacts.cliOutput);
    expect(result.consoleOutput).toContain(`Snapshot: ${result.artifacts.snapshotPath}`);
    expect(result.consoleOutput).toContain(`Page: ${result.artifacts.htmlPath}`);
  });

  it("子命令仍写出证据产物但不重复输出摘要", () => {
    const outputDirectory = mkdtempSync(join(tmpdir(), "sigla-evidence-run-"));
    temporaryDirectories.push(outputDirectory);
    const snapshot: EvidenceSnapshot = {
      schemaVersion: 1,
      generatedAt: "2026-08-31T00:00:00.000Z",
      git: { sha: "abc123", dirty: false },
      suites: [],
      assets: [],
      assetDiagnostics: [],
      evidence: [],
    };

    const result = finalizeEvidenceRun({
      outputDirectory,
      catalog: TEST_EVIDENCE_CATALOG,
      snapshot,
      silent: true,
    });

    expect(result.consoleOutput).toBe("");
    expect(result.artifacts.snapshotPath).toContain(outputDirectory);
  });
});
