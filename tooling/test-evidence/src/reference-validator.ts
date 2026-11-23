import type { EvidenceCatalog, EvidenceSnapshot } from "./model.types";
import type { ValidationIssue } from "./validation.types";

export function validateReferences(
  catalog: EvidenceCatalog,
  snapshot: EvidenceSnapshot,
  issues: ValidationIssue[],
): void {
  const byId = new Map(catalog.map((capability) => [capability.id, capability]));
  for (const record of snapshot.evidence) {
    for (const association of record.associations) {
      const capability = byId.get(association.capabilityId);
      if (!capability) {
        issues.push({
          code: "unknown-capability-reference",
          message: `${record.id} 引用未知能力 ${association.capabilityId}`,
        });
        continue;
      }

      const requirement = capability.requirements[association.evidenceKind];
      if (requirement.level === "not-applicable") {
        issues.push({
          code: "evidence-not-applicable",
          message: `${record.id} 落入 ${association.capabilityId}.${association.evidenceKind} not-applicable cell`,
        });
      } else if (!requirement.scenarios.includes(association.scenarioId)) {
        issues.push({
          code: "unknown-scenario-reference",
          message: `${record.id} 引用未知 scenario ${association.scenarioId}`,
        });
      }
    }
  }
}
