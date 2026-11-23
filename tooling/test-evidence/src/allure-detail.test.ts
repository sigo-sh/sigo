import { describe, expect, it } from "vitest";

import { addAllureDetailLinks, readAllureSingleFileResults } from "./allure-detail";
import type { EvidenceSnapshot } from "./model.types";

const snapshot: EvidenceSnapshot = {
  schemaVersion: 1,
  generatedAt: "2026-08-09T00:00:00.000Z",
  git: { sha: "abc123", dirty: false },
  suites: [
    {
      id: "mobile-journeys",
      runner: "maestro",
      status: "executed",
      evidenceKinds: ["mobileJourney"],
    },
  ],
  assets: [],
  assetDiagnostics: [],
  evidence: [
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
      artifacts: [],
    },
  ],
};

describe("Allure detail links", () => {
  it("从单文件报告读取内嵌 Maestro result", () => {
    const detail = { id: "detail-id", name: "Markets 行情列表可见", labels: [] };
    const encoded = Buffer.from(JSON.stringify(detail)).toString("base64");

    expect(
      readAllureSingleFileResults(
        `<script>d("data/test-results/detail-id.json","${encoded}")</script>`,
      ),
    ).toEqual([detail]);
  });

  it("把 capability/scenario 对应的精确 Allure hash 深链写回 snapshot", () => {
    const linked = addAllureDetailLinks(
      snapshot,
      [
        {
          id: "detail-id",
          name: "Markets 行情列表可见",
          labels: [
            { name: "capability", value: "perps.market-data.observe" },
            { name: "evidenceKind", value: "mobileJourney" },
            { name: "scenario", value: "observe-live-market" },
          ],
        },
      ],
      "allure-report/index.html",
    );

    expect(linked.evidence[0]?.artifacts).toContainEqual({
      name: "Allure details",
      path: "allure-report/index.html#detail-id",
      mimeType: "text/html",
      role: "detail",
    });
  });

  it("对应详情缺失时响亮失败", () => {
    expect(() => addAllureDetailLinks(snapshot, [], "allure-report/index.html")).toThrow(
      "Allure report 缺少 Maestro 详情",
    );
  });
});
