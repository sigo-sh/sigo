import { describe, expect, it } from "vitest";

import { createSnapshotFromVitestJson } from "./vitest-adapter";

const metadata = {
  capabilityId: "perps.position.pnl",
  evidenceKind: "kernel" as const,
  scenarioIds: ["long-profit"],
  platform: "core" as const,
  layer: "unit" as const,
};

const invalidMetadataCases = [
  { name: "未知 evidenceKind", value: { ...metadata, evidenceKind: "unknown" } },
  { name: "未知 platform", value: { ...metadata, platform: "desktop" } },
  { name: "未知 layer", value: { ...metadata, layer: "component" } },
  { name: "capabilityId 不是字符串", value: { ...metadata, capabilityId: 1 } },
  { name: "scenarioIds 不是字符串数组", value: { ...metadata, scenarioIds: [1] } },
  { name: "metadata 不是对象", value: [] },
];

describe("createSnapshotFromVitestJson", () => {
  it("把 Vitest native meta 归一化为 explicit real EvidenceSnapshot", () => {
    const snapshot = createSnapshotFromVitestJson(
      {
        testResults: [
          {
            name: "/repo/contexts/perps/src/domain/calculators/PnLCalculator.test.ts",
            assertionResults: [
              {
                ancestorTitles: ["PnLCalculator — calcUnrealizedPnL"],
                title: "long, mark > entry → +",
                status: "passed",
                duration: 2,
                meta: {
                  evidence: {
                    capabilityId: "perps.position.pnl",
                    evidenceKind: "kernel",
                    scenarioIds: ["long-profit"],
                    platform: "core",
                    layer: "unit",
                  },
                },
              },
              {
                ancestorTitles: ["PnLCalculator — calcUnrealizedPnL"],
                title: "没有 metadata 的普通测试",
                status: "failed",
                duration: 4,
                failureMessages: ["expected true to be false"],
                meta: {},
              },
            ],
          },
        ],
      },
      {
        workspace: "@sigla/perps",
        repoRoot: "/repo",
        suiteId: "perps-kernel",
        evidenceKinds: ["kernel"],
        suiteStatus: "partial",
        selection: "partial",
        detail: "PnLCalculator long-profit only",
        defaultLayer: "unit",
        defaultPlatform: "core",
        environment: "node",
        generatedAt: "2026-08-09T00:00:00.000Z",
        git: { sha: "abc123", dirty: true },
      },
    );

    expect(snapshot).toEqual({
      schemaVersion: 1,
      generatedAt: "2026-08-09T00:00:00.000Z",
      git: { sha: "abc123", dirty: true },
      suites: [
        {
          id: "perps-kernel",
          runner: "vitest",
          status: "partial",
          evidenceKinds: ["kernel"],
          selection: "partial",
          detail: "PnLCalculator long-profit only",
        },
      ],
      assets: [],
      assetDiagnostics: [],
      evidence: [
        {
          id: "@sigla/perps:contexts/perps/src/domain/calculators/PnLCalculator.test.ts#PnLCalculator — calcUnrealizedPnL > long, mark > entry → +",
          runner: "vitest",
          workspace: "@sigla/perps",
          layer: "unit",
          platform: "core",
          environment: "node",
          sourceFile: "contexts/perps/src/domain/calculators/PnLCalculator.test.ts",
          name: "long, mark > entry → +",
          status: "passed",
          attempts: [{ status: "passed", durationMs: 2 }],
          retry: 0,
          durationMs: 2,
          timestamp: "2026-08-09T00:00:00.000Z",
          mappingSource: "explicit",
          evidenceSource: "real",
          associations: [
            {
              capabilityId: "perps.position.pnl",
              evidenceKind: "kernel",
              scenarioId: "long-profit",
            },
          ],
          artifacts: [],
        },
        {
          id: "@sigla/perps:contexts/perps/src/domain/calculators/PnLCalculator.test.ts#PnLCalculator — calcUnrealizedPnL > 没有 metadata 的普通测试",
          runner: "vitest",
          workspace: "@sigla/perps",
          layer: "unit",
          platform: "core",
          environment: "node",
          sourceFile: "contexts/perps/src/domain/calculators/PnLCalculator.test.ts",
          name: "没有 metadata 的普通测试",
          status: "failed",
          attempts: [{ status: "failed", durationMs: 4, error: "expected true to be false" }],
          retry: 0,
          durationMs: 4,
          timestamp: "2026-08-09T00:00:00.000Z",
          mappingSource: "unmapped",
          evidenceSource: "real",
          associations: [],
          artifacts: [],
        },
      ],
    });
  });

  it("拒绝无法识别的 Vitest JSON，而不是生成空绿色快照", () => {
    expect(() =>
      createSnapshotFromVitestJson(
        { success: true },
        {
          workspace: "@sigla/perps",
          repoRoot: "/repo",
          suiteId: "perps-kernel",
          evidenceKinds: ["kernel"],
          defaultLayer: "unit",
          defaultPlatform: "core",
          environment: "node",
          generatedAt: "2026-08-09T00:00:00.000Z",
          git: { sha: "abc123", dirty: false },
        },
      ),
    ).toThrow("Vitest JSON 缺少 testResults");
  });

  it.each(invalidMetadataCases)("拒绝$name", ({ value }) => {
    expect(() =>
      createSnapshotFromVitestJson(
        {
          testResults: [
            {
              name: "/repo/contexts/perps/src/PnLCalculator.test.ts",
              assertionResults: [
                {
                  ancestorTitles: ["PnLCalculator"],
                  title: "metadata contract",
                  status: "passed",
                  meta: { evidence: value },
                },
              ],
            },
          ],
        },
        {
          workspace: "@sigla/perps",
          repoRoot: "/repo",
          suiteId: "perps-kernel",
          evidenceKinds: ["kernel"],
          defaultLayer: "unit",
          defaultPlatform: "core",
          environment: "node",
          generatedAt: "2026-08-09T00:00:00.000Z",
          git: { sha: "abc123", dirty: false },
        },
      ),
    ).toThrow("Vitest evidence metadata 无效：metadata contract");
  });
});
