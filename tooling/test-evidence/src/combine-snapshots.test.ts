import { describe, expect, it } from "vitest";

import { combineEvidenceSnapshots } from "./combine-snapshots";
import type { EvidenceSnapshot } from "./model.types";

function snapshot(overrides: Partial<EvidenceSnapshot>): EvidenceSnapshot {
  return {
    schemaVersion: 1,
    generatedAt: "2026-08-09T00:00:00.000Z",
    git: { sha: "abc123", dirty: false },
    suites: [],
    assets: [],
    assetDiagnostics: [],
    evidence: [],
    ...overrides,
  };
}

describe("combineEvidenceSnapshots", () => {
  it("合并已选择 runner、保留一次资产盘点，并把详情链接改成相对统一页面可达", () => {
    const combined = combineEvidenceSnapshots(
      [
        {
          outputDirectory: "/repo/.test-evidence/kernel",
          snapshot: snapshot({
            suites: [
              {
                id: "perps-kernel",
                runner: "vitest",
                status: "partial",
                evidenceKinds: ["kernel"],
              },
              {
                id: "web-journeys",
                runner: "playwright",
                status: "omitted",
                evidenceKinds: ["webJourney"],
              },
            ],
            assets: [
              {
                id: "asset-a",
                runner: "vitest",
                workspace: "@sigla/perps",
                sourceFile: "PnLCalculator.test.ts",
                suiteId: "perps-kernel",
                layer: "unit",
                platform: "core",
                mappingSource: "explicit",
                mappedCapabilityIds: ["perps.position.pnl"],
                testNames: ["long profit"],
              },
            ],
          }),
        },
        {
          outputDirectory: "/repo/.test-evidence/web",
          snapshot: snapshot({
            suites: [
              {
                id: "kernel-tests",
                runner: "vitest",
                status: "omitted",
                evidenceKinds: ["kernel"],
              },
              {
                id: "web-journeys",
                runner: "playwright",
                status: "executed",
                evidenceKinds: ["webJourney"],
              },
            ],
            evidence: [
              {
                id: "web:cancel",
                runner: "playwright",
                workspace: "web",
                layer: "e2e",
                platform: "web",
                environment: "chromium",
                sourceFile: "apps/web/e2e/specs/cancel-order-flow.spec.ts",
                name: "撤单流程",
                status: "passed",
                attempts: [{ status: "passed", durationMs: 1 }],
                retry: 0,
                durationMs: 1,
                timestamp: "2026-08-09T00:00:00.000Z",
                mappingSource: "explicit",
                evidenceSource: "real",
                associations: [
                  {
                    capabilityId: "perps.order.cancel",
                    evidenceKind: "webJourney",
                    scenarioId: "cancel-open-order",
                  },
                ],
                artifacts: [
                  {
                    name: "Allure details",
                    path: "allure-report/index.html#detail-id",
                    role: "detail",
                  },
                ],
              },
            ],
          }),
        },
      ],
      "/repo/.test-evidence/current",
      "2026-08-09T01:00:00.000Z",
    );

    expect(combined.generatedAt).toBe("2026-08-09T01:00:00.000Z");
    expect(combined.suites).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "perps-kernel", status: "partial" }),
        expect.objectContaining({ id: "web-journeys", status: "executed" }),
      ]),
    );
    expect(combined.suites.filter((suite) => suite.evidenceKinds.includes("kernel"))).toHaveLength(
      1,
    );
    expect(combined.suites).toHaveLength(6);
    expect(combined.suites).toContainEqual(
      expect.objectContaining({ id: "mobile-journeys", status: "omitted" }),
    );
    expect(combined.assets.map((asset) => asset.id)).toEqual(["asset-a"]);
    expect(combined.evidence[0]?.artifacts).toContainEqual(
      expect.objectContaining({ path: "../web/allure-report/index.html#detail-id" }),
    );
  });
});
