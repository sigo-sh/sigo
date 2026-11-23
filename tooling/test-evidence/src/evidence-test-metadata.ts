import {
  EVIDENCE_KINDS,
  EVIDENCE_LAYERS,
  EVIDENCE_PLATFORMS,
  type EvidenceTestMetadata,
} from "./model.types";
import { isRecord, isStringArray } from "./snapshot-schema";

function isOneOf<T extends string>(value: unknown, options: readonly T[]): value is T {
  return typeof value === "string" && options.some((option) => option === value);
}

export function isEvidenceTestMetadata(value: unknown): value is EvidenceTestMetadata {
  return (
    isRecord(value) &&
    typeof value["capabilityId"] === "string" &&
    isOneOf(value["evidenceKind"], EVIDENCE_KINDS) &&
    isStringArray(value["scenarioIds"]) &&
    isOneOf(value["platform"], EVIDENCE_PLATFORMS) &&
    isOneOf(value["layer"], EVIDENCE_LAYERS)
  );
}
