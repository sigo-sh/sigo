import { relative, resolve } from "node:path";

import type { EvidenceRecord, EvidenceSnapshot, SuiteScope } from "./model.types";

export interface EvidenceSnapshotRun {
  outputDirectory: string;
  snapshot: EvidenceSnapshot;
}

const STATUS_PRIORITY: Record<SuiteScope["status"], number> = {
  executed: 5,
  failed: 4,
  partial: 3,
  unavailable: 2,
  omitted: 1,
};

const DEFAULT_SUITE_SCOPES: SuiteScope[] = [
  { id: "perps-kernel", runner: "vitest", status: "omitted", evidenceKinds: ["kernel"] },
  { id: "integration-tests", runner: "vitest", status: "omitted", evidenceKinds: ["integration"] },
  { id: "ui-state-tests", runner: "vitest", status: "omitted", evidenceKinds: ["uiState"] },
  { id: "visual-tests", runner: "playwright", status: "omitted", evidenceKinds: ["visual"] },
  {
    id: "web-journeys",
    runner: "playwright",
    status: "omitted",
    evidenceKinds: ["webJourney"],
  },
  {
    id: "mobile-journeys",
    runner: "maestro",
    status: "omitted",
    evidenceKinds: ["mobileJourney"],
  },
];

function suiteKey(suite: SuiteScope): string {
  return [...suite.evidenceKinds].sort().join(",");
}

function rebaseDetailArtifacts(
  record: EvidenceRecord,
  sourceDirectory: string,
  outputDirectory: string,
): EvidenceRecord {
  return {
    ...record,
    artifacts: record.artifacts.map((artifact) =>
      artifact.role === "detail"
        ? {
            ...artifact,
            path: relative(outputDirectory, resolve(sourceDirectory, artifact.path)).replaceAll(
              "\\",
              "/",
            ),
          }
        : artifact,
    ),
  };
}

export function combineEvidenceSnapshots(
  runs: EvidenceSnapshotRun[],
  outputDirectory: string,
  generatedAt: string,
): EvidenceSnapshot {
  if (runs.length === 0) throw new Error("至少选择一个 evidence suite");
  const sha = runs[0]!.snapshot.git.sha;
  if (runs.some((run) => run.snapshot.git.sha !== sha)) {
    throw new Error("不能合并不同 git SHA 的 evidence snapshot");
  }

  const suites = new Map<string, SuiteScope>();
  const assets = new Map<string, EvidenceSnapshot["assets"][number]>();
  const diagnostics = new Map<string, EvidenceSnapshot["assetDiagnostics"][number]>();
  const evidence = new Map<string, EvidenceRecord>();
  for (const run of runs) {
    for (const suite of run.snapshot.suites) {
      const key = suiteKey(suite);
      const current = suites.get(key);
      if (!current || STATUS_PRIORITY[suite.status] > STATUS_PRIORITY[current.status]) {
        suites.set(key, suite);
      }
    }
    for (const asset of run.snapshot.assets) assets.set(asset.id, asset);
    for (const diagnostic of run.snapshot.assetDiagnostics) {
      diagnostics.set(`${diagnostic.code}:${diagnostic.assetId}`, diagnostic);
    }
    for (const record of run.snapshot.evidence) {
      evidence.set(record.id, rebaseDetailArtifacts(record, run.outputDirectory, outputDirectory));
    }
  }
  for (const suite of DEFAULT_SUITE_SCOPES) {
    if (!suites.has(suiteKey(suite))) suites.set(suiteKey(suite), suite);
  }

  return {
    schemaVersion: 1,
    generatedAt,
    git: { sha, dirty: runs.some((run) => run.snapshot.git.dirty) },
    suites: [...suites.values()],
    assets: [...assets.values()],
    assetDiagnostics: [...diagnostics.values()],
    evidence: [...evidence.values()],
  };
}
