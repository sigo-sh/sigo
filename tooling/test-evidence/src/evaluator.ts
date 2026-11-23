import {
  EVIDENCE_KINDS,
  type CapabilityDefinition,
  type DependencyEvidenceRisk,
  type EvaluatedCapability,
  type EvidenceCatalog,
  type EvidenceCell,
  type EvidenceKind,
  type EvidenceMap,
  type EvidenceRecord,
  type EvidenceSnapshot,
  type UnprovenDependency,
} from "./model.types";

type DirectlyEvaluatedCapability = CapabilityDefinition & {
  cells: Record<EvidenceKind, EvidenceCell>;
};

function matchesCell(
  record: EvidenceRecord,
  capabilityId: string,
  evidenceKind: EvidenceKind,
): boolean {
  return record.associations.some(
    (association) =>
      association.capabilityId === capabilityId && association.evidenceKind === evidenceKind,
  );
}

function evaluateCell(
  capability: CapabilityDefinition,
  evidenceKind: EvidenceKind,
  snapshot: EvidenceSnapshot,
): EvidenceCell {
  const requirement = capability.requirements[evidenceKind];

  if (requirement.level === "not-applicable") {
    return { status: "not-applicable", reason: "not-applicable", scenarios: [] };
  }

  if (requirement.level === "optional") {
    return { status: "optional", reason: "optional", scenarios: requirement.scenarios };
  }

  const matchingEvidence = snapshot.evidence.filter((record) =>
    matchesCell(record, capability.id, evidenceKind),
  );
  const details = matchingEvidence.flatMap((record) =>
    record.artifacts.filter((artifact) => artifact.role === "detail"),
  );
  const detailFields = details.length > 0 ? { details } : {};
  const acceptedEvidence = matchingEvidence.filter(
    (record) => record.mappingSource === "explicit" && record.evidenceSource === "real",
  );
  const hasFailedAttempt = acceptedEvidence.some((record) =>
    record.attempts.some((attempt) => attempt.status === "failed"),
  );

  if (hasFailedAttempt) {
    return {
      status: "failed",
      reason: "failed-attempt",
      scenarios: requirement.scenarios,
      ...detailFields,
    };
  }

  const passedScenarios = new Set(
    acceptedEvidence
      .filter((record) => record.status === "passed")
      .flatMap((record) =>
        record.associations
          .filter(
            (association) =>
              association.capabilityId === capability.id &&
              association.evidenceKind === evidenceKind,
          )
          .map((association) => association.scenarioId),
      ),
  );
  const missingScenarios = requirement.scenarios.filter(
    (scenario) => !passedScenarios.has(scenario),
  );

  if (missingScenarios.length === 0) {
    return {
      status: "passed",
      reason: "complete",
      scenarios: requirement.scenarios,
      ...detailFields,
    };
  }

  if (
    matchingEvidence.length > 0 &&
    matchingEvidence.every((record) => record.evidenceSource === "synthetic")
  ) {
    return {
      status: "missing",
      reason: "synthetic-only",
      scenarios: missingScenarios,
      ...detailFields,
    };
  }

  if (
    matchingEvidence.length > 0 &&
    matchingEvidence.every((record) => record.mappingSource !== "explicit")
  ) {
    return {
      status: "missing",
      reason: "inferred-only",
      scenarios: missingScenarios,
      ...detailFields,
    };
  }

  const wasRelevantSuiteExecuted = snapshot.suites.some(
    (suite) => suite.status === "executed" && suite.evidenceKinds.includes(evidenceKind),
  );
  const wasRelevantSuitePartial = snapshot.suites.some(
    (suite) => suite.status === "partial" && suite.evidenceKinds.includes(evidenceKind),
  );
  if (!wasRelevantSuiteExecuted && wasRelevantSuitePartial) {
    return { status: "missing", reason: "suite-partial", scenarios: missingScenarios };
  }
  if (!wasRelevantSuiteExecuted) {
    return { status: "missing", reason: "suite-not-executed", scenarios: missingScenarios };
  }

  return {
    status: "missing",
    reason: "missing-scenarios",
    scenarios: missingScenarios,
    ...detailFields,
  };
}

function buildDependencyEvidenceRisk(
  evidenceKind: EvidenceKind,
  cell: EvidenceCell,
): DependencyEvidenceRisk | null {
  if (cell.status === "failed") {
    return { evidenceKind, status: "failed", reason: "failed-attempt", scenarios: cell.scenarios };
  }
  if (cell.status !== "missing") return null;
  switch (cell.reason) {
    case "missing-scenarios":
    case "suite-not-executed":
    case "suite-partial":
    case "synthetic-only":
    case "inferred-only":
      return { evidenceKind, status: "missing", reason: cell.reason, scenarios: cell.scenarios };
    default:
      return null;
  }
}

function collectUnprovenDependencies(
  capability: CapabilityDefinition,
  directlyEvaluatedById: Map<string, DirectlyEvaluatedCapability>,
): UnprovenDependency[] {
  const visited = new Set<string>();
  const dependencies: UnprovenDependency[] = [];

  function visitDependency(dependencyId: string): void {
    if (visited.has(dependencyId)) return;
    visited.add(dependencyId);
    const dependency = directlyEvaluatedById.get(dependencyId);
    if (!dependency) return;

    const risks = EVIDENCE_KINDS.flatMap((evidenceKind) => {
      const risk = buildDependencyEvidenceRisk(evidenceKind, dependency.cells[evidenceKind]);
      return risk ? [risk] : [];
    });
    if (risks.length > 0) {
      dependencies.push({ capabilityId: dependency.id, title: dependency.title, risks });
    }
    for (const ancestorId of dependency.dependsOn ?? []) visitDependency(ancestorId);
  }

  for (const dependencyId of capability.dependsOn ?? []) visitDependency(dependencyId);
  return dependencies;
}

export function evaluateEvidenceMap(
  catalog: EvidenceCatalog,
  snapshot: EvidenceSnapshot,
): EvidenceMap {
  const directlyEvaluated: DirectlyEvaluatedCapability[] = catalog.map((capability) => ({
    ...capability,
    cells: Object.fromEntries(
      EVIDENCE_KINDS.map((evidenceKind) => [
        evidenceKind,
        evaluateCell(capability, evidenceKind, snapshot),
      ]),
    ) as Record<EvidenceKind, EvidenceCell>,
  }));
  const directlyEvaluatedById = new Map(
    directlyEvaluated.map((capability) => [capability.id, capability]),
  );

  return {
    capabilities: directlyEvaluated.map((capability) => ({
      ...capability,
      unprovenDependencies: collectUnprovenDependencies(capability, directlyEvaluatedById),
    })) satisfies EvaluatedCapability[],
  };
}
