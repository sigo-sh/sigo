import { randomUUID } from "node:crypto";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";

import type { EvidenceRecord, EvidenceSnapshot } from "./model.types";

function createLabels(record: EvidenceRecord): Array<{ name: string; value: string }> {
  const associationLabels = record.associations.flatMap((association) => [
    { name: "capability", value: association.capabilityId },
    { name: "evidenceKind", value: association.evidenceKind },
    { name: "scenario", value: association.scenarioId },
  ]);
  const firstAssociation = record.associations[0];
  return [
    { name: "framework", value: "maestro-junit-bridge" },
    { name: "platform", value: record.platform },
    { name: "evidenceSource", value: record.evidenceSource },
    ...(firstAssociation
      ? [
          { name: "feature", value: firstAssociation.capabilityId },
          { name: "story", value: firstAssociation.scenarioId },
        ]
      : []),
    ...associationLabels,
  ];
}

function writeAllureResult(
  resultsDirectory: string,
  record: EvidenceRecord,
  repoRoot: string,
): void {
  const uuid = randomUUID();
  const attachments = record.artifacts.map((artifact, index) => {
    const source = `${uuid}-${index}-attachment${extname(artifact.path)}`;
    copyFileSync(join(repoRoot, artifact.path), join(resultsDirectory, source));
    return {
      name: artifact.name,
      source,
      type: artifact.mimeType ?? "application/octet-stream",
    };
  });
  const start = Date.parse(record.timestamp);
  const failedAttempt = record.attempts.find((attempt) => attempt.status === "failed");
  const result = {
    uuid,
    historyId: record.id,
    testCaseId: record.id,
    fullName: `${record.sourceFile}#${record.name}`,
    name: record.name,
    status: record.status,
    statusDetails: failedAttempt?.error ? { message: failedAttempt.error } : {},
    stage: "finished",
    start,
    stop: start + record.durationMs,
    labels: createLabels(record),
    attachments,
  };
  writeFileSync(
    join(resultsDirectory, `${uuid}-result.json`),
    `${JSON.stringify(result, null, 2)}\n`,
  );
}

export function writeMaestroAllureResults(
  resultsDirectory: string,
  snapshot: EvidenceSnapshot,
  repoRoot: string,
): void {
  mkdirSync(resultsDirectory, { recursive: true });
  for (const record of snapshot.evidence.filter((evidence) => evidence.runner === "maestro")) {
    writeAllureResult(resultsDirectory, record, repoRoot);
  }
}
