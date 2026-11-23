import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

import { addAllureDetailLinks, readAllureSingleFileResults } from "./allure-adapter";
import { TEST_EVIDENCE_CATALOG } from "./catalog";
import { createEvidenceRunContext, finalizeEvidenceRun } from "./evidence-run";
import { createSnapshotFromPlaywrightJson } from "./playwright-adapter";
import { withWebTracerScope } from "./web-tracer-scope";

interface WebTracerPaths {
  output: string;
  report: string;
  rawResult: string;
  history: string;
}

function runPlaywrightTracer(repoRoot: string, paths: WebTracerPaths): number {
  const result = spawnSync(
    "pnpm",
    ["--filter", "web", "exec", "playwright", "test", "e2e/specs/cancel-order-flow.spec.ts"],
    {
      cwd: repoRoot,
      env: {
        ...process.env,
        SIGLA_TEST_EVIDENCE: "1",
        SIGLA_TEST_EVIDENCE_OUTPUT_DIR: paths.output,
      },
      stdio: "inherit",
    },
  );
  if (result.error) throw result.error;
  if (result.status === null) {
    throw new Error(`Playwright 被 signal 终止：${result.signal ?? "unknown"}`);
  }
  if (!existsSync(paths.rawResult)) {
    throw new Error("Playwright 未生成 JSON result；请先修复测试收集或 reporter 配置错误");
  }
  if (!existsSync(join(paths.output, "allure-results"))) {
    throw new Error("Allure Playwright 未生成 result；请先修复测试收集或 reporter 配置错误");
  }
  return result.status;
}

function generateAllureReport(repoRoot: string, paths: WebTracerPaths): void {
  execFileSync(
    "pnpm",
    [
      "allure",
      "awesome",
      join(paths.output, "allure-results"),
      "--output",
      paths.report,
      "--history-path",
      paths.history,
      "--group-by",
      "capability,evidenceKind",
      "--report-name",
      "Sigla Web Journey Evidence",
      "--single-file",
    ],
    { cwd: repoRoot, stdio: "inherit" },
  );
}

function main(): void {
  const runContext = createEvidenceRunContext(process.cwd());
  const { repoRoot } = runContext;
  const paths: WebTracerPaths = {
    output: join(repoRoot, ".test-evidence", "web"),
    report: join(repoRoot, ".test-evidence", "web", "allure-report"),
    rawResult: join(repoRoot, ".test-evidence", "web", "playwright.json"),
    history: join(repoRoot, ".test-evidence", "history", "allure-web.jsonl"),
  };
  rmSync(paths.output, { recursive: true, force: true });
  mkdirSync(paths.output, { recursive: true });
  mkdirSync(dirname(paths.history), { recursive: true });
  const playwrightStatus = runPlaywrightTracer(repoRoot, paths);

  const snapshot = withWebTracerScope(
    createSnapshotFromPlaywrightJson(JSON.parse(readFileSync(paths.rawResult, "utf8")), {
      workspace: "web",
      repoRoot,
      sourceRoot: join(repoRoot, "apps", "web", "e2e"),
      suiteId: "web-journeys",
      environment: "chromium",
      generatedAt: runContext.generatedAt,
      git: runContext.git,
    }),
  );

  generateAllureReport(repoRoot, paths);

  const linkedSnapshot = addAllureDetailLinks(
    snapshot,
    readAllureSingleFileResults(readFileSync(join(paths.report, "index.html"), "utf8")),
    "allure-report/index.html",
  );
  const finalized = finalizeEvidenceRun({
    outputDirectory: paths.output,
    catalog: TEST_EVIDENCE_CATALOG,
    snapshot: linkedSnapshot,
    silent: process.env["SIGLA_TEST_EVIDENCE_CHILD"] === "1",
  });
  process.stdout.write(finalized.consoleOutput);

  if (playwrightStatus !== 0) process.exitCode = playwrightStatus;
}

main();
