import type { EvidenceCatalog, EvidenceDesignation, EvidenceSnapshot } from "./model.types";
import type { ValidationIssue } from "./validation.types";

export function validateEvidenceDesignations(
  catalog: EvidenceCatalog,
  snapshot: EvidenceSnapshot,
  designations: EvidenceDesignation[],
  issues: ValidationIssue[],
): void {
  const assetsById = new Map(snapshot.assets.map((asset) => [asset.id, asset]));
  const capabilitiesById = new Map(catalog.map((capability) => [capability.id, capability]));

  for (const designation of designations) {
    const asset = assetsById.get(designation.assetId);
    if (!asset || !asset.testNames.includes(designation.testName)) {
      issues.push({
        code: "orphaned-evidence-reference",
        message: `${designation.id} 指向不存在或已重命名的测试 ${designation.assetId}#${designation.testName}`,
      });
    }

    for (const association of designation.associations) {
      const requirement = capabilitiesById.get(association.capabilityId)?.requirements[
        association.evidenceKind
      ];
      if (
        !requirement ||
        requirement.level === "not-applicable" ||
        !requirement.scenarios.includes(association.scenarioId)
      ) {
        issues.push({
          code: "orphaned-requirement-reference",
          message: `${designation.id} 指向不存在的 requirement ${association.capabilityId}.${association.evidenceKind}.${association.scenarioId}`,
        });
      }
    }
  }
}
