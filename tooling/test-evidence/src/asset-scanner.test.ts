import { describe, expect, it } from "vitest";

import { scanTestAssets } from "./asset-scanner";
import type { EvidenceDesignation, ScannableTestFile } from "./model.types";

const workspaceNames = {
  "apps/mobile": "mobile",
  "apps/web": "web",
  "contexts/perps": "@sigla/perps",
  "contexts/portfolio": "@sigla/portfolio",
  "contexts/staking": "@sigla/staking",
  "contexts/vaults": "@sigla/vaults",
  "packages/utils": "@sigla/utils",
};

function sourceFile(path: string, content = "it('works', () => {})"): ScannableTestFile {
  return { path, content };
}

describe("scanTestAssets", () => {
  it("盘点 Vitest、Playwright 与 Maestro，并给出稳定资产身份及 layer/platform", () => {
    const result = scanTestAssets(
      [
        sourceFile("contexts/perps/src/domain/calculators/PnLCalculator.test.ts"),
        sourceFile("contexts/perps/src/application/orderFlow.integration.test.ts"),
        sourceFile(
          "apps/web/e2e/specs/cancel-order-flow.spec.ts",
          "test('cancel', async () => {})",
        ),
        sourceFile(
          "apps/web/e2e/live-parity/trade-read.live-parity.ts",
          "test('live parity', async () => {})",
        ),
        sourceFile(
          "apps/web/e2e/testnet-write/place-order.testnet-write.ts",
          "test('testnet write', async () => {})",
        ),
        sourceFile(
          "apps/mobile/.maestro/markets-nav.devclient.yaml",
          "name: Markets 行情列表可见\n---\n- assertVisible: Markets",
        ),
      ],
      { workspaceNames },
    );

    expect(result.diagnostics).toEqual([]);
    expect(result.assets).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "vitest:@sigla/perps:contexts/perps/src/domain/calculators/PnLCalculator.test.ts",
          runner: "vitest",
          workspace: "@sigla/perps",
          layer: "unit",
          platform: "core",
        }),
        expect.objectContaining({
          runner: "vitest",
          layer: "integration",
          platform: "core",
        }),
        expect.objectContaining({
          runner: "playwright",
          workspace: "web",
          layer: "e2e",
          platform: "web",
        }),
        expect.objectContaining({
          sourceFile: "apps/web/e2e/live-parity/trade-read.live-parity.ts",
          runner: "playwright",
          suiteId: "web-live-parity",
        }),
        expect.objectContaining({
          sourceFile: "apps/web/e2e/testnet-write/place-order.testnet-write.ts",
          runner: "playwright",
          suiteId: "web-testnet-write",
        }),
        expect.objectContaining({
          runner: "maestro",
          workspace: "mobile",
          layer: "e2e",
          platform: "mobile",
          testNames: ["Markets 行情列表可见"],
        }),
      ]),
    );
  });

  it("按 Playwright 配置边界区分 journeys、differential 与专项 suite", () => {
    const result = scanTestAssets(
      [
        sourceFile("apps/web/e2e/specs/order-book.spec.ts"),
        sourceFile("apps/web/e2e/specs/differential-order-book.spec.ts"),
        sourceFile("apps/web/e2e/live-parity/trade-read.live-parity.ts"),
        sourceFile("apps/web/e2e/testnet-write/place-order.testnet-write.ts"),
      ],
      { workspaceNames },
    );

    expect(
      Object.fromEntries(result.assets.map((asset) => [asset.sourceFile, asset.suiteId])),
    ).toEqual({
      "apps/web/e2e/live-parity/trade-read.live-parity.ts": "web-live-parity",
      "apps/web/e2e/specs/differential-order-book.spec.ts": "web-differential",
      "apps/web/e2e/specs/order-book.spec.ts": "web-journeys",
      "apps/web/e2e/testnet-write/place-order.testnet-write.ts": "web-testnet-write",
    });
  });

  it("只把指定 evidence 标为 explicit，并让高信号规则保持 inferred 且可解释", () => {
    const pnlPath = "contexts/perps/src/domain/calculators/PnLCalculator.test.ts";
    const designations: EvidenceDesignation[] = [
      {
        id: "perps-pnl-long-profit",
        assetId: `vitest:@sigla/perps:${pnlPath}`,
        testName: "long, mark > entry → +",
        associations: [
          {
            capabilityId: "perps.position.pnl",
            evidenceKind: "kernel",
            scenarioId: "long-profit",
          },
        ],
      },
    ];
    const result = scanTestAssets(
      [
        sourceFile(pnlPath, 'it("long, mark > entry → +", () => {})'),
        sourceFile("apps/web/e2e/specs/cancel-order-flow.spec.ts"),
        sourceFile("apps/web/e2e/specs/navigation.spec.ts"),
      ],
      { workspaceNames, designations },
    );

    expect(result.assets.find((asset) => asset.sourceFile === pnlPath)).toMatchObject({
      mappingSource: "explicit",
      mappedCapabilityIds: ["perps.position.pnl"],
    });
    expect(
      result.assets.find((asset) => asset.sourceFile.endsWith("cancel-order-flow.spec.ts")),
    ).toMatchObject({
      mappingSource: "inferred",
      mappedCapabilityIds: ["perps.order.cancel"],
      inference: {
        ruleId: "perps-cancel-order",
        explanation: expect.stringContaining("cancel-order"),
      },
    });
    expect(
      result.assets.find((asset) => asset.sourceFile.endsWith("navigation.spec.ts")),
    ).toMatchObject({
      mappingSource: "unmapped",
      mappedCapabilityIds: [],
    });
  });

  it("保留普通低风险测试为 unmapped，不把 Vault、Staking、Portfolio 自动提升为关键 capability", () => {
    const result = scanTestAssets(
      [
        sourceFile("contexts/vaults/src/formatVault.test.ts"),
        sourceFile("contexts/staking/src/helpers.test.ts"),
        sourceFile("contexts/portfolio/src/navigation.test.ts"),
        sourceFile("packages/utils/src/errorMessage.test.ts"),
        sourceFile("notes/unknown.txt"),
      ],
      { workspaceNames },
    );

    expect(result.assets).toHaveLength(4);
    expect(result.assets.every((asset) => asset.mappingSource === "unmapped")).toBe(true);
  });

  it("对重复资产给出确定诊断并只保留一份；空仓库返回空盘点", () => {
    const duplicate = sourceFile("packages/utils/src/errorMessage.test.ts");
    const result = scanTestAssets([duplicate, duplicate], { workspaceNames });

    expect(result.assets).toHaveLength(1);
    expect(result.diagnostics).toEqual([
      {
        code: "duplicate-asset",
        assetId: "vitest:@sigla/utils:packages/utils/src/errorMessage.test.ts",
        message: expect.stringContaining("重复"),
      },
    ]);
    expect(scanTestAssets([], { workspaceNames })).toEqual({ assets: [], diagnostics: [] });
  });
});
