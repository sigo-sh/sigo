import type { EvidenceRecord, EvidenceSnapshot, MappingSource, SuiteScope } from "./model.types";

export interface EvidenceSnapshotSummary {
  totalAssets: number;
  mappingCounts: Record<MappingSource, number>;
  globalFailures: EvidenceRecord[];
  suites: SuiteScope[];
  workspaces: string[];
}

export function summarizeEvidenceSnapshot(snapshot: EvidenceSnapshot): EvidenceSnapshotSummary {
  const mappingCounts: Record<MappingSource, number> = {
    explicit: 0,
    inferred: 0,
    unmapped: 0,
  };
  for (const asset of snapshot.assets) mappingCounts[asset.mappingSource] += 1;

  return {
    totalAssets: snapshot.assets.length,
    mappingCounts,
    globalFailures: snapshot.evidence.filter((record) =>
      record.attempts.some((attempt) => attempt.status === "failed"),
    ),
    suites: snapshot.suites,
    workspaces: [...new Set(snapshot.assets.map((asset) => asset.workspace))].sort(),
  };
}
