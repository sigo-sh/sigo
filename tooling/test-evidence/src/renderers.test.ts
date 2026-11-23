// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { TEST_EVIDENCE_CATALOG } from "./catalog";
import { evaluateEvidenceMap } from "./evaluator";
import { initializeEvidencePage, PRIORITY_CAPABILITY_RISKS } from "./evidence-page-interactions";
import { withKernelTracerScope } from "./kernel-tracer-scope";
import type { EvidenceSnapshot } from "./model.types";
import { renderEvidenceCli, renderEvidenceHtml } from "./renderers";

const snapshot: EvidenceSnapshot = withKernelTracerScope({
  schemaVersion: 1,
  generatedAt: "2026-08-09T00:00:00.000Z",
  git: { sha: "abc123", dirty: true },
  suites: [{ id: "perps-kernel", runner: "vitest", status: "executed", evidenceKinds: ["kernel"] }],
  assets: [],
  assetDiagnostics: [],
  evidence: [
    {
      id: "pnl-long-profit",
      runner: "vitest",
      workspace: "@sigla/perps",
      layer: "unit",
      platform: "core",
      environment: "node",
      sourceFile: "PnLCalculator.test.ts",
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
      id: "web:stable-id:chromium",
      runner: "playwright",
      workspace: "web",
      layer: "e2e",
      platform: "web",
      environment: "chromium",
      sourceFile: "apps/web/e2e/specs/cancel-order-flow.spec.ts",
      name: "撤单流程",
      status: "passed",
      attempts: [{ status: "passed", durationMs: 5 }],
      retry: 0,
      durationMs: 5,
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
          path: "allure-report/index.html#allure-detail-id",
          mimeType: "text/html",
          role: "detail",
        },
      ],
    },
    {
      id: "maestro:stable-id",
      runner: "maestro",
      workspace: "mobile",
      layer: "e2e",
      platform: "mobile",
      environment: "ios-simulator",
      sourceFile: "apps/mobile/.maestro/markets-nav.devclient.yaml",
      name: "Markets 行情列表可见",
      status: "passed",
      attempts: [{ status: "passed", durationMs: 1240 }],
      retry: 0,
      durationMs: 1240,
      timestamp: "2026-08-09T00:00:00.000Z",
      mappingSource: "explicit",
      evidenceSource: "real",
      associations: [
        {
          capabilityId: "perps.market-data.observe",
          evidenceKind: "mobileJourney",
          scenarioId: "observe-live-market",
        },
      ],
      artifacts: [
        {
          name: "Allure details",
          path: "allure-report/index.html#mobile-detail-id",
          mimeType: "text/html",
          role: "detail",
        },
      ],
    },
    {
      id: "maestro:recent-trade-explorer",
      runner: "maestro",
      workspace: "mobile",
      layer: "e2e",
      platform: "mobile",
      environment: "ios-simulator",
      sourceFile: "apps/mobile/.maestro/sigla-474-recent-trade-explorer.devclient.yaml",
      name: "Recent Trade testnet Explorer 往返",
      status: "passed",
      attempts: [{ status: "passed", durationMs: 980 }],
      retry: 0,
      durationMs: 980,
      timestamp: "2026-08-09T00:00:00.000Z",
      mappingSource: "explicit",
      evidenceSource: "real",
      associations: [
        {
          capabilityId: "perps.market-data.observe",
          evidenceKind: "mobileJourney",
          scenarioId: "open-recent-trade-explorer",
        },
      ],
      artifacts: [],
    },
    {
      id: "maestro:recent-trades-recovery-fixture",
      runner: "maestro",
      workspace: "mobile",
      layer: "e2e",
      platform: "mobile",
      environment: "ios-simulator",
      sourceFile: "apps/mobile/.maestro/sigla-475-recent-trades-recovery.fixture.devclient.yaml",
      name: "Recent Trades failed → ready fixture",
      status: "passed",
      attempts: [{ status: "passed", durationMs: 980 }],
      retry: 0,
      durationMs: 980,
      timestamp: "2026-08-09T00:00:00.000Z",
      mappingSource: "explicit",
      evidenceSource: "synthetic",
      associations: [
        {
          capabilityId: "perps.market-data.observe",
          evidenceKind: "mobileJourney",
          scenarioId: "recover-recent-trades-feed",
        },
      ],
      artifacts: [],
    },
  ],
});

describe("evidence renderers", () => {
  it("维护者打开页面时先看到中文结论与优先风险，完整矩阵和资产盘点按需展开", () => {
    const html = renderEvidenceHtml(evaluateEvidenceMap(TEST_EVIDENCE_CATALOG, snapshot), snapshot);

    for (const copy of [
      "本次执行没有失败",
      "优先处理的证据缺口",
      "已证明",
      "缺少证据",
      "查看诊断详情",
      "完整能力证据",
      "测试资产盘点",
    ]) {
      expect(html, copy).toContain(copy);
    }
    expect(html).toContain("data-priority-risk");
    expect(html).toContain('data-section="capability-matrix"');
    expect(html).toContain('data-section="asset-inventory"');
    expect(html.indexOf("优先处理的证据缺口")).toBeLessThan(html.indexOf("完整能力证据"));
    expect(html.indexOf("完整能力证据")).toBeLessThan(html.indexOf("测试资产盘点"));
    expect(html).not.toContain("Test asset inventory");
    expect(html).not.toContain("Capability evidence");
    expect(html).not.toContain("Direct evidence");
    expect(html).not.toContain("Unproven upstream dependencies");
  });

  it("点击风险卡片时展开完整证据并定位能力，风险筛选会改变可见行", () => {
    const html = renderEvidenceHtml(evaluateEvidenceMap(TEST_EVIDENCE_CATALOG, snapshot), snapshot);
    const parsedPage = new DOMParser().parseFromString(html, "text/html");
    document.body.innerHTML = parsedPage.body.innerHTML;
    HTMLElement.prototype.scrollIntoView = () => undefined;
    initializeEvidencePage(document, window, PRIORITY_CAPABILITY_RISKS);

    const matrix = document.querySelector<HTMLDetailsElement>('[data-section="capability-matrix"]');
    const button = document.querySelector<HTMLButtonElement>("[data-open-capability]");
    const filter = document.querySelector<HTMLSelectElement>('[data-filter="capability-risk"]');
    expect(matrix?.open).toBe(false);

    button?.click();
    expect(matrix?.open).toBe(true);
    expect(filter?.value).toBe("all");
    expect(document.getElementById(`capability-${button?.dataset["openCapability"]}`)?.hidden).toBe(
      false,
    );

    if (filter) {
      filter.value = "largest-gaps";
      filter.dispatchEvent(new Event("change"));
    }
    expect(
      document.querySelector<HTMLElement>('[data-capability-row][data-risk="missing"]')?.hidden,
    ).toBe(true);
  });

  it("CLI 与静态 HTML 从同一 map 显示相同 capability 状态与 workspace 范围", () => {
    const map = evaluateEvidenceMap(TEST_EVIDENCE_CATALOG, snapshot);
    const cli = renderEvidenceCli(map, snapshot);
    const html = renderEvidenceHtml(map, snapshot);

    for (const output of [cli, html]) {
      expect(output).toContain("perps.position.pnl");
      expect(output).toContain("funds.withdraw");
      expect(output).toContain("perps.order.cancel");
      expect(output).toContain("perps.market-data.observe");
      expect(output).toContain("long-profit");
      expect(output).toContain("amount-validation");
      expect(output).toContain("abc123");
      expect(output).toContain("perps.market-data.observe");
    }

    expect(cli).toContain("dirty");
    expect(cli).toContain("perps-kernel");
    expect(cli).toContain("integration-tests=omitted");
    expect(cli).toContain("web-journeys=omitted");
    expect(cli).toContain("mobile-journeys=omitted");
    expect(cli).toContain("Environments:");
    expect(cli).toContain("Platforms:");
    expect(cli).toContain("Direct evidence");
    expect(cli).toContain("Unproven upstream dependencies");
    expect(html).toContain("有未提交改动");
    expect(html).toContain("领域内核");
    expect(html).toContain("本次未选");
    expect(html).toContain("查看上游依赖");

    expect(cli).toContain("MISSING · missing-scenarios");
    expect(cli).toContain(
      "required: long-profit, long-loss, short-profit, short-loss · unresolved: long-loss, short-profit, short-loss",
    );
    expect(html).toContain('data-status="missing"');
    expect(html).toContain('href="allure-report/index.html#allure-detail-id"');
    expect(html).toContain("recover-recent-trades-feed");
    expect(html).not.toContain('href="allure-report/index.html#mobile-detail-id"');
    expect(html).toContain('data-filter="capability-risk"');
    expect(html).toContain('<option value="largest-gaps" selected>重点风险</option>');
    expect(html).toContain('data-capability-row data-risk="zero-test"');
    expect(html).toContain('["failed","flaky","synthetic-only","zero-test"]');
  });

  it("缺少 explicit evidence 时，应在 evaluator、CLI 与页面一致展示 required 缺口及真实上游", () => {
    const map = evaluateEvidenceMap(TEST_EVIDENCE_CATALOG, snapshot);
    const capabilityById = new Map(
      map.capabilities.map((capability) => [capability.id, capability]),
    );
    const expectedRows = {
      "spot.order.submit": "valid-limit-order",
      "spot.order.cancel": "cancel-result",
      "funds.deposit": "deposit-credit-detection",
      "funds.withdraw": "amount-and-fee-validation",
      "prediction.market-data.observe": "ended-market",
      "prediction.trading.enable": "builder-signing-contract",
      "prediction.order.submit": "l2-credentials-and-order-signature",
      "prediction.order.cancel": "canceled-and-not-canceled-result",
      "prediction.deposit": "supported-assets-contract",
      "prediction.withdraw": "withdrawal-address-contract",
      "prediction.settlement.read": "unresolved-does-not-guess",
    } as const;

    for (const capabilityId of Object.keys(expectedRows)) {
      const capability = capabilityById.get(capabilityId);
      expect(capability, capabilityId).toBeDefined();
      for (const evidenceKind of [
        "kernel",
        "integration",
        "uiState",
        "visual",
        "webJourney",
      ] as const) {
        if (capability?.requirements[evidenceKind].level !== "required") continue;
        expect(capability.cells[evidenceKind].status, `${capabilityId}.${evidenceKind}`).toBe(
          "missing",
        );
      }
    }

    expect(
      capabilityById
        .get("prediction.order.submit")
        ?.unprovenDependencies.map((dependency) => dependency.capabilityId),
    ).toEqual([
      "prediction.market-data.observe",
      "prediction.trading.enable",
      "account.session.establish",
    ]);
    expect(
      capabilityById
        .get("prediction.deposit")
        ?.unprovenDependencies.map((dependency) => dependency.capabilityId),
    ).toEqual(["account.session.establish"]);

    const outputs = [renderEvidenceCli(map, snapshot), renderEvidenceHtml(map, snapshot)];
    for (const output of outputs) {
      for (const [capabilityId, representativeScenario] of Object.entries(expectedRows)) {
        expect(output, capabilityId).toContain(capabilityId);
        expect(output, representativeScenario).toContain(representativeScenario);
      }
    }
  });

  it("CLI 与页面共用资产、mapping、全局失败与 suite scope 统计，页面提供最小过滤", () => {
    const inventorySnapshot: EvidenceSnapshot = {
      ...snapshot,
      suites: [
        {
          id: "perps-kernel",
          runner: "vitest",
          status: "partial",
          selection: "partial",
          detail: "PnLCalculator only",
          evidenceKinds: ["kernel"],
        },
      ],
      assets: [
        {
          id: "explicit",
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
        {
          id: "inferred",
          runner: "playwright",
          workspace: "web",
          sourceFile: "cancel-order.spec.ts",
          suiteId: "web-journeys",
          layer: "e2e",
          platform: "web",
          mappingSource: "inferred",
          mappedCapabilityIds: ["perps.order.cancel"],
          testNames: ["cancel"],
          inference: { ruleId: "cancel", explanation: "cancel-order path" },
        },
        {
          id: "unmapped",
          runner: "vitest",
          workspace: "@sigla/utils",
          sourceFile: "errorMessage.test.ts",
          suiteId: "@sigla/utils:vitest",
          layer: "unit",
          platform: "core",
          mappingSource: "unmapped",
          mappedCapabilityIds: [],
          testNames: ["failure"],
        },
      ],
      evidence: [
        ...snapshot.evidence,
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
    const map = evaluateEvidenceMap(TEST_EVIDENCE_CATALOG, inventorySnapshot);
    const cli = renderEvidenceCli(map, inventorySnapshot);
    const html = renderEvidenceHtml(map, inventorySnapshot);

    expect(cli).toContain("Assets: total=3 explicit=1 inferred=1 unmapped=1");
    expect(cli).toContain("Global failures: 1");
    expect(cli).toContain("perps-kernel=partial (PnLCalculator only)");
    expect(html).toContain("共 3 个文件");
    expect(html).toContain("1 个明确关联");
    expect(html).toContain("1 个尚未归类");
    expect(html).toContain("本次失败记录");
    expect(html).toContain("部分执行");
    for (const output of [cli, html]) expect(output).toContain("unmapped failure");
    for (const filter of ["failure", "mapping", "suite", "workspace"]) {
      expect(html).toContain(`data-filter="${filter}"`);
    }
  });
});
