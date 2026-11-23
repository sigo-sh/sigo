import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { TEST_EVIDENCE_CATALOG } from "./catalog";
import { TEST_EVIDENCE_DESIGNATIONS } from "./evidence-designations";
import { createEvidenceRunContext, finalizeEvidenceRun } from "./evidence-run";
import { runJsonReporterCommand } from "./json-reporter-command";
import { withKernelTracerScope } from "./kernel-tracer-scope";
import { scanRepositoryTestAssets } from "./repository-asset-scanner";
import { createSnapshotFromVitestJson } from "./vitest-adapter";

function main(): void {
  const runContext = createEvidenceRunContext(process.cwd());
  const { repoRoot } = runContext;
  const outputDirectory = join(repoRoot, ".test-evidence", "kernel");
  const rawResultPath = join(outputDirectory, "vitest.json");
  mkdirSync(outputDirectory, { recursive: true });

  const runnerStatus = runJsonReporterCommand(
    "pnpm",
    [
      "--filter",
      "@sigla/perps",
      "exec",
      "vitest",
      "run",
      "src/domain/calculators/PnLCalculator.test.ts",
      "-t",
      "long, mark > entry",
      "--reporter=json",
      `--outputFile=${rawResultPath}`,
    ],
    repoRoot,
    rawResultPath,
  );

  const executionSnapshot = withKernelTracerScope(
    createSnapshotFromVitestJson(JSON.parse(readFileSync(rawResultPath, "utf8")), {
      workspace: "@sigla/perps",
      repoRoot,
      suiteId: "perps-kernel",
      evidenceKinds: ["kernel"],
      suiteStatus: "partial",
      selection: "partial",
      detail: "PnLCalculator long-profit only",
      defaultLayer: "unit",
      defaultPlatform: "core",
      environment: "jsdom",
      generatedAt: runContext.generatedAt,
      git: runContext.git,
    }),
  );
  const assetScan = scanRepositoryTestAssets(repoRoot, TEST_EVIDENCE_DESIGNATIONS);
  const snapshot = {
    ...executionSnapshot,
    assets: assetScan.assets,
    assetDiagnostics: assetScan.diagnostics,
  };
  const finalized = finalizeEvidenceRun({
    outputDirectory,
    catalog: TEST_EVIDENCE_CATALOG,
    snapshot,
    designations: TEST_EVIDENCE_DESIGNATIONS,
    silent: process.env["SIGLA_TEST_EVIDENCE_CHILD"] === "1",
  });
  process.stdout.write(finalized.consoleOutput);
  if (runnerStatus !== 0) process.exitCode = runnerStatus;
}

main();
