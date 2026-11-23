export const EVIDENCE_KINDS = [
  "kernel",
  "integration",
  "uiState",
  "visual",
  "webJourney",
  "mobileJourney",
] as const;

export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];
export const EVIDENCE_LAYERS = ["unit", "integration", "e2e"] as const;
export type EvidenceLayer = (typeof EVIDENCE_LAYERS)[number];
export const EVIDENCE_PLATFORMS = ["core", "web", "mobile", "server"] as const;
export type EvidencePlatform = (typeof EVIDENCE_PLATFORMS)[number];
export type RequirementLevel = "required" | "optional" | "not-applicable";
export type EvidenceStatus = "passed" | "failed" | "skipped";
export type MappingSource = "explicit" | "inferred" | "unmapped";
export type EvidenceSource = "real" | "synthetic";
export const ARTIFACT_ROLES = [
  "detail",
  "log",
  "trace",
  "screenshot",
  "source",
  "result",
  "other",
] as const;
export type ArtifactRole = (typeof ARTIFACT_ROLES)[number];

export interface EvidenceRequirement {
  level: RequirementLevel;
  scenarios: string[];
}

export type EvidenceRequirements = Record<EvidenceKind, EvidenceRequirement>;

export interface CapabilityDefinition {
  id: string;
  title: string;
  dependsOn?: string[];
  requirements: EvidenceRequirements;
}

export type EvidenceCatalog = CapabilityDefinition[];

export interface EvidenceAttempt {
  status: EvidenceStatus;
  durationMs: number;
  error?: string;
}

export interface ArtifactReference {
  name: string;
  path: string;
  mimeType?: string;
  attempt?: number;
  role?: ArtifactRole;
}

export interface EvidenceAssociation {
  capabilityId: string;
  evidenceKind: EvidenceKind;
  scenarioId: string;
}

export interface EvidenceDesignation {
  id: string;
  assetId: string;
  testName: string;
  associations: EvidenceAssociation[];
}

export interface ScannableTestFile {
  path: string;
  content: string;
}

export interface TestAssetInference {
  ruleId: string;
  explanation: string;
}

export interface TestAsset {
  id: string;
  runner: "vitest" | "playwright" | "maestro";
  workspace: string;
  sourceFile: string;
  suiteId: string;
  layer: EvidenceLayer;
  platform: EvidencePlatform;
  mappingSource: MappingSource;
  mappedCapabilityIds: string[];
  testNames: string[];
  inference?: TestAssetInference;
}

export interface AssetScanDiagnostic {
  code: "duplicate-asset";
  assetId: string;
  message: string;
}

export interface TestAssetScanResult {
  assets: TestAsset[];
  diagnostics: AssetScanDiagnostic[];
}

export interface EvidenceRecord {
  id: string;
  runner: string;
  workspace: string;
  layer: EvidenceLayer;
  platform: EvidencePlatform;
  environment: string;
  sourceFile: string;
  name: string;
  status: EvidenceStatus;
  attempts: EvidenceAttempt[];
  retry: number;
  durationMs: number;
  timestamp: string;
  mappingSource: MappingSource;
  evidenceSource: EvidenceSource;
  associations: EvidenceAssociation[];
  artifacts: ArtifactReference[];
}

export interface SuiteScope {
  id: string;
  runner: string;
  status: "executed" | "partial" | "omitted" | "failed" | "unavailable";
  evidenceKinds: EvidenceKind[];
  selection?: "all" | "partial" | "none";
  detail?: string;
}

export interface EvidenceSnapshot {
  schemaVersion: 1;
  generatedAt: string;
  git: {
    sha: string;
    dirty: boolean;
  };
  suites: SuiteScope[];
  assets: TestAsset[];
  assetDiagnostics: AssetScanDiagnostic[];
  evidence: EvidenceRecord[];
}

export type CellStatus = "passed" | "failed" | "missing" | "optional" | "not-applicable";
export type CellReason =
  | "complete"
  | "failed-attempt"
  | "missing-scenarios"
  | "suite-not-executed"
  | "suite-partial"
  | "synthetic-only"
  | "inferred-only"
  | "optional"
  | "not-applicable";

export interface EvidenceCell {
  status: CellStatus;
  reason: CellReason;
  scenarios: string[];
  details?: ArtifactReference[];
}

export interface EvidenceMap {
  capabilities: EvaluatedCapability[];
}

interface DependencyEvidenceRiskBase {
  evidenceKind: EvidenceKind;
  scenarios: string[];
}

export type DependencyEvidenceRisk =
  | (DependencyEvidenceRiskBase & {
      status: "failed";
      reason: "failed-attempt";
    })
  | (DependencyEvidenceRiskBase & {
      status: "missing";
      reason:
        | "missing-scenarios"
        | "suite-not-executed"
        | "suite-partial"
        | "synthetic-only"
        | "inferred-only";
    });

export interface UnprovenDependency {
  capabilityId: string;
  title: string;
  risks: DependencyEvidenceRisk[];
}

export interface EvaluatedCapability extends CapabilityDefinition {
  cells: Record<EvidenceKind, EvidenceCell>;
  unprovenDependencies: UnprovenDependency[];
}
export interface EvidenceTestMetadata {
  capabilityId: string;
  evidenceKind: EvidenceKind;
  scenarioIds: string[];
  platform: EvidenceRecord["platform"];
  layer: EvidenceRecord["layer"];
}
