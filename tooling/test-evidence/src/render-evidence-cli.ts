import { EVIDENCE_KINDS, type EvidenceMap, type EvidenceSnapshot } from "./model.types";
import {
  EVIDENCE_KIND_LABELS,
  formatCellDetails,
  formatDependencyRisk,
} from "./renderer-formatters";
import { summarizeEvidenceSnapshot } from "./snapshot-summary";

function formatSuiteScope(snapshot: EvidenceSnapshot): string {
  return snapshot.suites
    .map((suite) => `${suite.id}=${suite.status}${suite.detail ? ` (${suite.detail})` : ""}`)
    .join(", ");
}

export function renderEvidenceCli(map: EvidenceMap, snapshot: EvidenceSnapshot): string {
  const summary = summarizeEvidenceSnapshot(snapshot);
  const platforms = [...new Set(snapshot.evidence.map((record) => record.platform))].sort();
  const environments = [...new Set(snapshot.evidence.map((record) => record.environment))].sort();
  const lines = [
    "Sigla 本地测试证据地图",
    `Git: ${snapshot.git.sha} · ${snapshot.git.dirty ? "dirty" : "clean"}`,
    `Generated: ${snapshot.generatedAt}`,
    `Suites: ${formatSuiteScope(snapshot)}`,
    `Platforms: ${platforms.join(", ") || "—"} · Environments: ${environments.join(", ") || "—"}`,
    `Assets: total=${summary.totalAssets} explicit=${summary.mappingCounts.explicit} inferred=${summary.mappingCounts.inferred} unmapped=${summary.mappingCounts.unmapped}`,
    `Global failures: ${summary.globalFailures.length}`,
    ...summary.globalFailures.map(
      (failure) =>
        `  [${failure.mappingSource}] ${failure.workspace} · ${failure.sourceFile} · ${failure.name}`,
    ),
    "",
  ];

  for (const capability of map.capabilities) {
    lines.push(`${capability.title} (${capability.id})`);
    lines.push("  Direct evidence:");
    for (const evidenceKind of EVIDENCE_KINDS) {
      const cell = capability.cells[evidenceKind];
      const details = cell.details?.map((detail) => detail.path).join(", ");
      lines.push(
        `    ${EVIDENCE_KIND_LABELS[evidenceKind]}: ${cell.status.toUpperCase()} · ${cell.reason} · ${formatCellDetails(capability, evidenceKind)}${details ? ` · details: ${details}` : ""}`,
      );
    }
    lines.push(`  Unproven upstream dependencies: ${formatDependencyRisk(capability, true)}`);
  }

  return `${lines.join("\n")}\n`;
}
