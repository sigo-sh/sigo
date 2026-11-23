import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { TEST_EVIDENCE_CATALOG } from "./catalog";
import { combineEvidenceSnapshots, type EvidenceSnapshotRun } from "./combine-snapshots";
import { TEST_EVIDENCE_DESIGNATIONS } from "./evidence-designations";
import {
  createEvidenceRunContext,
  finalizeEvidenceRun,
  type EvidenceRunContext,
} from "./evidence-run";
import type { EvidenceSnapshot } from "./model.types";
import { scanRepositoryTestAssets } from "./repository-asset-scanner";
import { isEvidenceSnapshot } from "./snapshot-schema";

const SUITE_COMMANDS = {
  kernel: {
    script: "test:evidence:kernel",
    output: "kernel",
    scope: { id: "perps-kernel", runner: "vitest", evidenceKinds: ["kernel"] },
  },
  web: {
    script: "test:evidence:web",
    output: "web",
    scope: { id: "web-journeys", runner: "playwright", evidenceKinds: ["webJourney"] },
  },
  mobile: {
    script: "test:evidence:mobile",
    output: "mobile",
    scope: { id: "mobile-journeys", runner: "maestro", evidenceKinds: ["mobileJourney"] },
  },
} as const;

type EvidenceSuite = keyof typeof SUITE_COMMANDS;

interface EvidenceCommandOptions {
  suites: EvidenceSuite[];
  outputDirectory: string;
}

interface EvidenceSuiteResult {
  run: EvidenceSnapshotRun;
  failed: boolean;
}

function readArgument(name: string): string | undefined {
  return process.argv
    .slice(2)
    .find((argument) => argument.startsWith(`--${name}=`))
    ?.split("=")[1];
}

function parseSuites(value: string | undefined): EvidenceSuite[] {
  const requested = (value ?? "kernel,web").split(",").filter(Boolean);
  const suites = requested.filter((suite): suite is EvidenceSuite => suite in SUITE_COMMANDS);
  if (suites.length !== requested.length || suites.length === 0) {
    throw new Error(`未知 evidence suite：${requested.join(", ")}`);
  }
  return [...new Set(suites)];
}

function createFailedSnapshot(
  runContext: EvidenceRunContext,
  suite: EvidenceSuite,
  detail: string,
): EvidenceSnapshot {
  const scope = SUITE_COMMANDS[suite].scope;
  return {
    schemaVersion: 1,
    generatedAt: runContext.generatedAt,
    git: runContext.git,
    suites: [
      {
        ...scope,
        evidenceKinds: [...scope.evidenceKinds],
        status: "failed",
        selection: "all",
        detail,
      },
    ],
    assets: [],
    assetDiagnostics: [],
    evidence: [],
  };
}

function runSuite(runContext: EvidenceRunContext, suite: EvidenceSuite): EvidenceSuiteResult {
  const { repoRoot } = runContext;
  const config = SUITE_COMMANDS[suite];
  const outputDirectory = join(repoRoot, ".test-evidence", config.output);
  const snapshotPath = join(outputDirectory, "snapshot.json");
  rmSync(snapshotPath, { force: true });
  const result = spawnSync("pnpm", [config.script], {
    cwd: repoRoot,
    env: { ...process.env, SIGLA_TEST_EVIDENCE_CHILD: "1" },
    stdio: "inherit",
  });
  let failed = result.error !== undefined || result.status !== 0;
  const detail = result.error?.message ?? `exit ${result.status ?? "unknown"}`;
  let snapshot = createFailedSnapshot(runContext, suite, detail);
  if (existsSync(snapshotPath)) {
    const parsed: unknown = JSON.parse(readFileSync(snapshotPath, "utf8"));
    if (isEvidenceSnapshot(parsed)) snapshot = parsed;
    else failed = true;
  }
  return {
    run: { outputDirectory, snapshot },
    failed,
  };
}

function parseOptions(repoRoot: string): EvidenceCommandOptions {
  return {
    suites: parseSuites(readArgument("suites")),
    outputDirectory: readArgument("output") ?? join(repoRoot, ".test-evidence", "current"),
  };
}

function main(): void {
  const runContext = createEvidenceRunContext(process.cwd());
  const { repoRoot } = runContext;
  const options = parseOptions(repoRoot);
  const suiteResults = options.suites.map((suite) => runSuite(runContext, suite));
  const combinedSnapshot = combineEvidenceSnapshots(
    suiteResults.map((result) => result.run),
    options.outputDirectory,
    runContext.generatedAt,
  );
  const assetScan = scanRepositoryTestAssets(repoRoot, TEST_EVIDENCE_DESIGNATIONS);
  const snapshot = {
    ...combinedSnapshot,
    assets: assetScan.assets,
    assetDiagnostics: assetScan.diagnostics,
  };
  const finalized = finalizeEvidenceRun({
    outputDirectory: options.outputDirectory,
    catalog: TEST_EVIDENCE_CATALOG,
    snapshot,
    designations: TEST_EVIDENCE_DESIGNATIONS,
  });
  process.stdout.write(finalized.consoleOutput);
  if (suiteResults.some((result) => result.failed)) process.exitCode = 1;
}

main();
