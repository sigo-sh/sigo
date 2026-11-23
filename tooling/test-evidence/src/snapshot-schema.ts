import {
  ARTIFACT_ROLES,
  EVIDENCE_KINDS,
  EVIDENCE_LAYERS,
  EVIDENCE_PLATFORMS,
  type EvidenceAttempt,
  type EvidenceRecord,
  type EvidenceSnapshot,
  type SuiteScope,
  type TestAsset,
} from "./model.types";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOneOf<T extends string>(value: unknown, options: readonly T[]): value is T {
  return typeof value === "string" && options.includes(value as T);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isAttempt(value: unknown): value is EvidenceAttempt {
  if (!isRecord(value)) return false;
  return (
    isOneOf(value["status"], ["passed", "failed", "skipped"] as const) &&
    typeof value["durationMs"] === "number" &&
    (value["error"] === undefined || typeof value["error"] === "string")
  );
}

function isSuite(value: unknown): value is SuiteScope {
  if (!isRecord(value)) return false;
  return (
    typeof value["id"] === "string" &&
    typeof value["runner"] === "string" &&
    isOneOf(value["status"], [
      "executed",
      "partial",
      "omitted",
      "failed",
      "unavailable",
    ] as const) &&
    Array.isArray(value["evidenceKinds"]) &&
    value["evidenceKinds"].every((kind) => isOneOf(kind, EVIDENCE_KINDS)) &&
    (value["selection"] === undefined ||
      isOneOf(value["selection"], ["all", "partial", "none"] as const)) &&
    (value["detail"] === undefined || typeof value["detail"] === "string")
  );
}

function isTestAsset(value: unknown): value is TestAsset {
  if (!isRecord(value)) return false;
  const inference = value["inference"];
  return (
    typeof value["id"] === "string" &&
    isOneOf(value["runner"], ["vitest", "playwright", "maestro"] as const) &&
    typeof value["workspace"] === "string" &&
    typeof value["sourceFile"] === "string" &&
    typeof value["suiteId"] === "string" &&
    isOneOf(value["layer"], EVIDENCE_LAYERS) &&
    isOneOf(value["platform"], EVIDENCE_PLATFORMS) &&
    isOneOf(value["mappingSource"], ["explicit", "inferred", "unmapped"] as const) &&
    isStringArray(value["mappedCapabilityIds"]) &&
    isStringArray(value["testNames"]) &&
    (inference === undefined ||
      (isRecord(inference) &&
        typeof inference["ruleId"] === "string" &&
        typeof inference["explanation"] === "string"))
  );
}

function isEvidenceRecord(value: unknown): value is EvidenceRecord {
  if (!isRecord(value)) return false;
  const attempts = value["attempts"];
  const associations = value["associations"];
  const artifacts = value["artifacts"];
  return (
    typeof value["id"] === "string" &&
    typeof value["runner"] === "string" &&
    typeof value["workspace"] === "string" &&
    isOneOf(value["layer"], EVIDENCE_LAYERS) &&
    isOneOf(value["platform"], EVIDENCE_PLATFORMS) &&
    typeof value["environment"] === "string" &&
    typeof value["sourceFile"] === "string" &&
    typeof value["name"] === "string" &&
    isOneOf(value["status"], ["passed", "failed", "skipped"] as const) &&
    Array.isArray(attempts) &&
    attempts.every(isAttempt) &&
    typeof value["retry"] === "number" &&
    typeof value["durationMs"] === "number" &&
    typeof value["timestamp"] === "string" &&
    isOneOf(value["mappingSource"], ["explicit", "inferred", "unmapped"] as const) &&
    isOneOf(value["evidenceSource"], ["real", "synthetic"] as const) &&
    Array.isArray(associations) &&
    associations.every(
      (association) =>
        isRecord(association) &&
        typeof association["capabilityId"] === "string" &&
        isOneOf(association["evidenceKind"], EVIDENCE_KINDS) &&
        typeof association["scenarioId"] === "string",
    ) &&
    Array.isArray(artifacts) &&
    artifacts.every(
      (artifact) =>
        isRecord(artifact) &&
        typeof artifact["name"] === "string" &&
        typeof artifact["path"] === "string" &&
        (artifact["mimeType"] === undefined || typeof artifact["mimeType"] === "string") &&
        (artifact["attempt"] === undefined || typeof artifact["attempt"] === "number") &&
        (artifact["role"] === undefined || isOneOf(artifact["role"], ARTIFACT_ROLES)),
    )
  );
}

export function isEvidenceSnapshot(value: unknown): value is EvidenceSnapshot {
  if (!isRecord(value)) return false;
  const git = value["git"];
  const suites = value["suites"];
  const assets = value["assets"];
  const assetDiagnostics = value["assetDiagnostics"];
  const evidence = value["evidence"];
  return (
    value["schemaVersion"] === 1 &&
    typeof value["generatedAt"] === "string" &&
    isRecord(git) &&
    typeof git["sha"] === "string" &&
    typeof git["dirty"] === "boolean" &&
    Array.isArray(suites) &&
    suites.every(isSuite) &&
    Array.isArray(assets) &&
    assets.every(isTestAsset) &&
    Array.isArray(assetDiagnostics) &&
    assetDiagnostics.every(
      (diagnostic) =>
        isRecord(diagnostic) &&
        diagnostic["code"] === "duplicate-asset" &&
        typeof diagnostic["assetId"] === "string" &&
        typeof diagnostic["message"] === "string",
    ) &&
    Array.isArray(evidence) &&
    evidence.every(isEvidenceRecord)
  );
}

export { isRecord, isStringArray };
