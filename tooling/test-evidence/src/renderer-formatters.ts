import type { EvaluatedCapability, EvidenceKind } from "./model.types";

export const EVIDENCE_KIND_LABELS = {
  kernel: "Kernel",
  integration: "Integration",
  uiState: "UI State",
  visual: "Visual",
  webJourney: "Web Journey",
  mobileJourney: "Mobile Journey",
} as const;

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function formatScenarios(scenarios: string[]): string {
  return scenarios.join(", ") || "—";
}

export function formatCellDetails(
  capability: EvaluatedCapability,
  evidenceKind: EvidenceKind,
): string {
  const requirement = capability.requirements[evidenceKind];
  const cell = capability.cells[evidenceKind];
  if (requirement.level === "not-applicable") return "not-applicable";
  if (requirement.level === "optional") {
    return `optional: ${formatScenarios(requirement.scenarios)}`;
  }
  const unresolved = cell.status === "missing" || cell.status === "failed" ? cell.scenarios : [];
  return `required: ${formatScenarios(requirement.scenarios)} · unresolved: ${formatScenarios(unresolved)}`;
}

export function formatDependencyRisk(
  capability: EvaluatedCapability,
  includeDetails: boolean,
): string {
  if (capability.unprovenDependencies.length === 0) return "—";
  return capability.unprovenDependencies
    .map((dependency) => {
      const risks = dependency.risks
        .map(({ evidenceKind, status, reason, scenarios }) =>
          includeDetails
            ? `${EVIDENCE_KIND_LABELS[evidenceKind]} ${status}/${reason} (${formatScenarios(scenarios)})`
            : `${EVIDENCE_KIND_LABELS[evidenceKind]} ${status}`,
        )
        .join(includeDetails ? "; " : ", ");
      return `${dependency.capabilityId}: ${risks}`;
    })
    .join(" | ");
}
