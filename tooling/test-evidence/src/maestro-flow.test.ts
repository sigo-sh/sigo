import { describe, expect, it } from "vitest";

import { readMaestroFlowMetadata } from "./maestro-flow";

describe("readMaestroFlowMetadata", () => {
  it("从 Flow env 读取结构化 evidence metadata，标题无需承载 ID", () => {
    expect(
      readMaestroFlowMetadata(`
name: Markets 行情列表可见
appId: pro.sigla.mobile.testnet
env:
  SIGLA_CAPABILITY: perps.market-data.observe
  SIGLA_EVIDENCE_KIND: mobileJourney
  SIGLA_SCENARIOS: observe-live-market
  SIGLA_PLATFORM: mobile
---
- assertVisible: Markets
`),
    ).toEqual({
      capabilityId: "perps.market-data.observe",
      evidenceKind: "mobileJourney",
      scenarioIds: ["observe-live-market"],
      platform: "mobile",
      layer: "e2e",
    });
  });

  it("缺失或错误 metadata 响亮失败", () => {
    expect(() =>
      readMaestroFlowMetadata(
        "name: Markets 行情列表可见\nappId: pro.sigla.mobile.testnet\n---\n[]",
      ),
    ).toThrow("Maestro Flow evidence metadata 无效");
  });
});
