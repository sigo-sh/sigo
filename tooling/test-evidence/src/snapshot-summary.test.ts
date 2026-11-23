import { describe, expect, it } from "vitest";

import type { EvidenceSnapshot } from "./model.types";
import { summarizeEvidenceSnapshot } from "./snapshot-summary";

const snapshot: EvidenceSnapshot = {
  schemaVersion: 1,
  generatedAt: "2026-08-09T00:00:00.000Z",
  git: { sha: "abc123", dirty: true },
  suites: [
    {
      id: "perps-kernel",
      runner: "vitest",
      status: "partial",
      selection: "partial",
      detail: "PnLCalculator only",
      evidenceKinds: ["kernel"],
    },
    {
      id: "mobile-journeys",
      runner: "maestro",
      status: "unavailable",
      selection: "none",
      detail: "Maestro CLI unavailable",
      evidenceKinds: ["mobileJourney"],
    },
  ],
  assets: [
    {
      id: "a",
      runner: "vitest",
      workspace: "@sigla/perps",
      sourceFile: "a.test.ts",
      suiteId: "perps-kernel",
      layer: "unit",
      platform: "core",
      mappingSource: "explicit",
      mappedCapabilityIds: ["perps.position.pnl"],
      testNames: ["pnl"],
    },
    {
      id: "b",
      runner: "playwright",
      workspace: "web",
      sourceFile: "b.spec.ts",
      suiteId: "web-journeys",
      layer: "e2e",
      platform: "web",
      mappingSource: "inferred",
      mappedCapabilityIds: ["perps.order.cancel"],
      testNames: ["cancel"],
      inference: { ruleId: "cancel", explanation: "path rule" },
    },
    {
      id: "c",
      runner: "maestro",
      workspace: "mobile",
      sourceFile: "c.yaml",
      suiteId: "mobile-journeys",
      layer: "e2e",
      platform: "mobile",
      mappingSource: "unmapped",
      mappedCapabilityIds: [],
      testNames: ["mobile"],
    },
  ],
  assetDiagnostics: [],
  evidence: [
    {
      id: "retry-passed",
      runner: "vitest",
      workspace: "@sigla/perps",
      layer: "unit",
      platform: "core",
      environment: "node",
      sourceFile: "a.test.ts",
      name: "retry passed",
      status: "passed",
      attempts: [
        { status: "failed", durationMs: 2, error: "first failure" },
        { status: "passed", durationMs: 1 },
      ],
      retry: 1,
      durationMs: 3,
      timestamp: "2026-08-09T00:00:00.000Z",
      mappingSource: "explicit",
      evidenceSource: "real",
      associations: [],
      artifacts: [],
    },
    {
      id: "unmapped-failure",
      runner: "vitest",
      workspace: "@sigla/utils",
      layer: "unit",
      platform: "core",
      environment: "node",
      sourceFile: "errorMessage.test.ts",
      name: "unmapped failure",
      status: "failed",
      attempts: [{ status: "failed", durationMs: 1, error: "boom" }],
      retry: 0,
      durationMs: 1,
      timestamp: "2026-08-09T00:00:00.000Z",
      mappingSource: "unmapped",
      evidenceSource: "real",
      associations: [],
      artifacts: [],
    },
  ],
};

describe("summarizeEvidenceSnapshot", () => {
  it("用同一口径汇总资产、三类 mapping、所有失败 attempt 与 scope", () => {
    expect(summarizeEvidenceSnapshot(snapshot)).toEqual({
      totalAssets: 3,
      mappingCounts: { explicit: 1, inferred: 1, unmapped: 1 },
      globalFailures: [
        expect.objectContaining({ id: "retry-passed" }),
        expect.objectContaining({ id: "unmapped-failure" }),
      ],
      suites: [
        expect.objectContaining({ id: "perps-kernel", status: "partial" }),
        expect.objectContaining({ id: "mobile-journeys", status: "unavailable" }),
      ],
      workspaces: ["@sigla/perps", "mobile", "web"],
    });
  });
});
