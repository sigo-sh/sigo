import { describe, expect, it } from "vitest";

import { addAllureDetailLinks, readAllureSingleFileResults } from "./allure-adapter";
import type { EvidenceSnapshot } from "./model.types";

const snapshot: EvidenceSnapshot = {
  schemaVersion: 1,
  generatedAt: "2026-08-09T00:00:00.000Z",
  git: { sha: "abc123", dirty: false },
  suites: [
    { id: "web-journey", runner: "playwright", status: "executed", evidenceKinds: ["webJourney"] },
  ],
  assets: [],
  assetDiagnostics: [],
  evidence: [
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
      artifacts: [],
    },
  ],
};

describe("addAllureDetailLinks", () => {
  it("从单文件报告读取内嵌 test result", () => {
    const detail = { id: "detail-id", name: "撤单流程", labels: [] };
    const encoded = Buffer.from(JSON.stringify(detail)).toString("base64");

    expect(
      readAllureSingleFileResults(
        `<script>d("data/test-results/detail-id.json","${encoded}")</script>`,
      ),
    ).toEqual([detail]);
  });

  it("按 capability/scenario labels 把静态报告的测试详情深链写回 canonical evidence", () => {
    const result = addAllureDetailLinks(
      snapshot,
      [
        {
          id: "allure-detail-id",
          name: "撤单流程",
          labels: [
            { name: "capability", value: "perps.order.cancel" },
            { name: "evidenceKind", value: "webJourney" },
            { name: "scenario", value: "cancel-open-order" },
          ],
        },
      ],
      "allure-report/index.html",
    );

    expect(result.evidence[0]?.artifacts).toEqual([
      {
        name: "Allure details",
        path: "allure-report/index.html#allure-detail-id",
        mimeType: "text/html",
        role: "detail",
      },
    ]);
  });

  it("没有对应 Allure result 时响亮失败", () => {
    expect(() => addAllureDetailLinks(snapshot, [], "allure-report/index.html")).toThrow(
      "Allure report 缺少 Playwright 详情：撤单流程",
    );
  });
});
