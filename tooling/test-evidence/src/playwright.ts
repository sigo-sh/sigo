import { isEvidenceTestMetadata } from "./evidence-test-metadata";
import type { EvidenceTestMetadata } from "./model.types";
import { isRecord } from "./snapshot-schema";

export const PLAYWRIGHT_EVIDENCE_ANNOTATION = "sigla:test-evidence";

export interface PlaywrightEvidenceAnnotation {
  type: typeof PLAYWRIGHT_EVIDENCE_ANNOTATION;
  description: string;
}

export interface PlaywrightEvidenceDetails {
  annotation: PlaywrightEvidenceAnnotation;
}

export function definePlaywrightEvidenceMetadata(
  metadata: EvidenceTestMetadata,
): PlaywrightEvidenceDetails {
  return {
    annotation: {
      type: PLAYWRIGHT_EVIDENCE_ANNOTATION,
      description: JSON.stringify(metadata),
    },
  };
}

export function readPlaywrightEvidenceMetadata(
  annotations: unknown,
): EvidenceTestMetadata | undefined {
  if (!Array.isArray(annotations)) return undefined;
  const annotation = (annotations as unknown[]).find(
    (candidate) => isRecord(candidate) && candidate["type"] === PLAYWRIGHT_EVIDENCE_ANNOTATION,
  );
  if (!annotation || !isRecord(annotation) || typeof annotation["description"] !== "string") {
    return undefined;
  }

  let metadata: unknown;
  try {
    metadata = JSON.parse(annotation["description"]) as unknown;
  } catch {
    throw new Error("Playwright evidence metadata 无效：annotation 不是 JSON");
  }
  if (!isEvidenceTestMetadata(metadata)) {
    throw new Error("Playwright evidence metadata 无效：字段不完整");
  }
  return metadata;
}
