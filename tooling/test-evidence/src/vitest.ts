import type {} from "@vitest/runner";

import type { EvidenceTestMetadata } from "./model.types";

declare module "@vitest/runner" {
  interface TaskMeta {
    evidence?: EvidenceTestMetadata;
  }
}

export type { EvidenceTestMetadata } from "./model.types";

export interface VitestEvidenceMeta {
  evidence: EvidenceTestMetadata;
}

export function defineEvidenceMetadata(metadata: EvidenceTestMetadata): VitestEvidenceMeta {
  return { evidence: metadata };
}
