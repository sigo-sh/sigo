import { join, relative } from "node:path";

import type {
  EvidenceAttempt,
  EvidenceRecord,
  EvidenceSnapshot,
  EvidenceStatus,
} from "./model.types";
import { readPlaywrightEvidenceMetadata } from "./playwright";
import { toPlaywrightArtifacts } from "./playwright-artifacts";
import { readPlaywrightJsonRuns, type PlaywrightJsonRun } from "./playwright-json";
import { isRecord } from "./snapshot-schema";

export interface PlaywrightAdapterContext {
  workspace: string;
  repoRoot: string;
  sourceRoot: string;
  suiteId: string;
  environment: string;
  generatedAt: string;
  git: EvidenceSnapshot["git"];
}

function normalizeStatus(status: unknown): EvidenceStatus {
  if (status === "passed") return "passed";
  if (status === "skipped") return "skipped";
  return "failed";
}

function toAttempt(result: Record<string, unknown>): EvidenceAttempt {
  const error = result["error"];
  return {
    status: normalizeStatus(result["status"]),
    durationMs: typeof result["duration"] === "number" ? result["duration"] : 0,
    ...(isRecord(error) && typeof error["message"] === "string" ? { error: error["message"] } : {}),
  };
}

export function createSnapshotFromPlaywrightJson(
  input: unknown,
  context: PlaywrightAdapterContext,
): EvidenceSnapshot {
  const { startTime, runs } = readPlaywrightJsonRuns(input);
  const evidence = runs.flatMap((run) => {
    const record = createEvidenceRecord(run, startTime, context);
    return record ? [record] : [];
  });

  return {
    schemaVersion: 1,
    generatedAt: context.generatedAt,
    git: context.git,
    suites: [
      {
        id: context.suiteId,
        runner: "playwright",
        status: "executed",
        evidenceKinds: ["webJourney"],
      },
    ],
    assets: [],
    assetDiagnostics: [],
    evidence,
  };
}

function createEvidenceRecord(
  run: PlaywrightJsonRun,
  startTime: string,
  context: PlaywrightAdapterContext,
): EvidenceRecord | undefined {
  const metadata = readPlaywrightEvidenceMetadata(run.annotations);
  if (!metadata) return undefined;
  if (run.results.length === 0) throw new Error(`Playwright test 没有 attempt：${run.title}`);
  const attempts = run.results.map(toAttempt);
  const sourceFile = relative(context.repoRoot, join(context.sourceRoot, run.file)).replaceAll(
    "\\",
    "/",
  );

  return {
    id: `${context.workspace}:${run.specId}:${run.projectName}`,
    runner: "playwright",
    workspace: context.workspace,
    layer: metadata.layer,
    platform: metadata.platform,
    environment: context.environment,
    sourceFile,
    name: run.title,
    status: attempts.at(-1)!.status,
    attempts,
    retry: Math.max(
      ...run.results.map((result, index) =>
        typeof result["retry"] === "number" ? result["retry"] : index,
      ),
    ),
    durationMs: attempts.reduce((total, attempt) => total + attempt.durationMs, 0),
    timestamp: startTime || context.generatedAt,
    mappingSource: "explicit",
    evidenceSource: "real",
    associations: metadata.scenarioIds.map((scenarioId) => ({
      capabilityId: metadata.capabilityId,
      evidenceKind: metadata.evidenceKind,
      scenarioId,
    })),
    artifacts: toPlaywrightArtifacts(run.results, context.repoRoot),
  };
}
