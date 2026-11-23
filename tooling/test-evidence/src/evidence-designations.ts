import type { EvidenceDesignation } from "./model.types";

export const TEST_EVIDENCE_DESIGNATIONS = [
  {
    id: "perps-pnl-long-profit",
    assetId: "vitest:@sigla/perps:contexts/perps/src/domain/calculators/PnLCalculator.test.ts",
    testName: "long, mark > entry → +",
    associations: [
      {
        capabilityId: "perps.position.pnl",
        evidenceKind: "kernel",
        scenarioId: "long-profit",
      },
    ],
  },
] satisfies EvidenceDesignation[];
