import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

import { addAllureDetailLinks, readAllureSingleFileResults } from "./allure-detail";
import { TEST_EVIDENCE_CATALOG } from "./catalog";
import { createEvidenceRunContext, finalizeEvidenceRun } from "./evidence-run";
import { createSnapshotFromMaestroJUnit } from "./maestro-adapter";
import { writeMaestroAllureResults } from "./maestro-allure";
import { collectMaestroArtifacts } from "./maestro-artifacts";
import { readMaestroFlowMetadata } from "./maestro-flow";
import { runMaestroOnBootedIosSimulator } from "./maestro-runner";
import { createMobileTracerPaths, type MobileTracerPaths } from "./mobile-tracer-paths";
import { withMobileTracerScope } from "./mobile-tracer-scope";

function generateAllureReport(paths: MobileTracerPaths, repoRoot: string): void {
  execFileSync(
    "pnpm",
    [
      "allure",
      "awesome",
      paths.allureResults,
      "--output",
      paths.allureReport,
      "--history-path",
      paths.history,
      "--group-by",
      "capability,evidenceKind",
      "--report-name",
      "Sigla Mobile Journey Evidence",
      "--single-file",
    ],
    { cwd: repoRoot, stdio: "inherit" },
  );
}

function main(): void {
  const runContext = createEvidenceRunContext(process.cwd());
  const { repoRoot } = runContext;
  const paths = createMobileTracerPaths(repoRoot);
  rmSync(paths.output, { recursive: true, force: true });
  mkdirSync(paths.output, { recursive: true });
  mkdirSync(dirname(paths.history), { recursive: true });
  const metadata = readMaestroFlowMetadata(readFileSync(paths.flow, "utf8"));
  const maestroStatus = runMaestroOnBootedIosSimulator(paths, repoRoot);
  const snapshot = withMobileTracerScope(
    createSnapshotFromMaestroJUnit(readFileSync(paths.junit, "utf8"), {
      workspace: "mobile",
      repoRoot,
      suiteId: "mobile-journeys",
      environment: "ios-simulator",
      generatedAt: runContext.generatedAt,
      git: runContext.git,
      flowPath: paths.flow,
      metadata,
      evidenceSource: "real",
      artifacts: collectMaestroArtifacts(paths.flow, paths.junit, paths.maestroArtifacts),
    }),
  );
  writeMaestroAllureResults(paths.allureResults, snapshot, repoRoot);
  generateAllureReport(paths, repoRoot);
  const linkedSnapshot = addAllureDetailLinks(
    snapshot,
    readAllureSingleFileResults(readFileSync(join(paths.allureReport, "index.html"), "utf8")),
    "allure-report/index.html",
  );
  const finalized = finalizeEvidenceRun({
    outputDirectory: paths.output,
    catalog: TEST_EVIDENCE_CATALOG,
    snapshot: linkedSnapshot,
    silent: process.env["SIGLA_TEST_EVIDENCE_CHILD"] === "1",
  });
  process.stdout.write(finalized.consoleOutput);
  if (maestroStatus !== 0) process.exitCode = maestroStatus;
}

main();
