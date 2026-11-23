import { validateCapabilityGraph } from "./capability-graph-validator";
import { readCatalog } from "./catalog-validator";
import { validateEvidenceDesignations } from "./designation-validator";
import type { EvidenceDesignation } from "./model.types";
import { validateReferences } from "./reference-validator";
import { isEvidenceSnapshot } from "./snapshot-schema";
import type { ValidationIssue } from "./validation.types";

export type { ValidationIssue } from "./validation.types";

export function validateEvidenceSystem(
  catalogInput: unknown,
  snapshotInput: unknown,
  designations: EvidenceDesignation[] = [],
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const catalog = readCatalog(catalogInput, issues);
  validateCapabilityGraph(catalog, issues);

  if (!isEvidenceSnapshot(snapshotInput)) {
    issues.push({ code: "invalid-snapshot", message: "EvidenceSnapshot 不符合 schema version 1" });
    return issues;
  }

  validateReferences(catalog, snapshotInput, issues);
  validateEvidenceDesignations(catalog, snapshotInput, designations, issues);
  return issues;
}
