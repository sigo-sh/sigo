import { createHash } from "node:crypto";
import { relative } from "node:path";

import { isEvidenceTestMetadata } from "./evidence-test-metadata";
import { parseMaestroJUnit, type MaestroJUnitCase } from "./maestro-junit";
import type {
  ArtifactReference,
  EvidenceRecord,
  EvidenceSnapshot,
  EvidenceSource,
  EvidenceTestMetadata,
} from "./model.types";

export interface MaestroAdapterContext {
  workspace: string;
  repoRoot: string;
  suiteId: string;
  environment: string;
  generatedAt: string;
  git: EvidenceSnapshot["git"];
  flowPath: string;
  metadata: unknown;
  evidenceSource: EvidenceSource;
  artifacts: ArtifactReference[];
}

function readMetadata(input: unknown): EvidenceTestMetadata {
  if (
    !isEvidenceTestMetadata(input) ||
    input.evidenceKind !== "mobileJourney" ||
    input.scenarioIds.length === 0 ||
    input.platform !== "mobile" ||
    input.layer !== "e2e"
  ) {
    throw new Error("Maestro Flow evidence metadata 无效");
  }
  return input;
}

function createEvidenceRecord(
  testCase: MaestroJUnitCase,
  metadata: EvidenceTestMetadata,
  context: MaestroAdapterContext,
): EvidenceRecord {
  const sourceFile = relative(context.repoRoot, context.flowPath).replaceAll("\\", "/");
  const identity = `${context.workspace}:${sourceFile}`;
  return {
    id: `maestro:${createHash("sha256").update(identity).digest("hex")}`,
    runner: "maestro",
    workspace: context.workspace,
    layer: metadata.layer,
    platform: metadata.platform,
    environment: context.environment,
    sourceFile,
    name: testCase.name,
    status: testCase.status,
    attempts: [
      {
        status: testCase.status,
        durationMs: testCase.durationMs,
        ...(testCase.error ? { error: testCase.error } : {}),
      },
    ],
    retry: 0,
    durationMs: testCase.durationMs,
    timestamp: context.generatedAt,
    mappingSource: "explicit",
    evidenceSource: context.evidenceSource,
    associations: metadata.scenarioIds.map((scenarioId) => ({
      capabilityId: metadata.capabilityId,
      evidenceKind: metadata.evidenceKind,
      scenarioId,
    })),
    artifacts: context.artifacts.map((artifact) => ({
      ...artifact,
      path: relative(context.repoRoot, artifact.path).replaceAll("\\", "/"),
    })),
  };
}

export function createSnapshotFromMaestroJUnit(
  xml: string,
  context: MaestroAdapterContext,
): EvidenceSnapshot {
  const metadata = readMetadata(context.metadata);
  const evidence = parseMaestroJUnit(xml).map((testCase) =>
    createEvidenceRecord(testCase, metadata, context),
  );
  return {
    schemaVersion: 1,
    generatedAt: context.generatedAt,
    git: context.git,
    suites: [
      {
        id: context.suiteId,
        runner: "maestro",
        status: "executed",
        evidenceKinds: ["mobileJourney"],
      },
    ],
    assets: [],
    assetDiagnostics: [],
    evidence,
  };
}
