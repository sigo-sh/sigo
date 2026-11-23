import { describe, expect, it } from "vitest";

import { createSnapshotFromMaestroJUnit } from "./maestro-adapter";

const metadata = {
  capabilityId: "perps.market-data.observe",
  evidenceKind: "mobileJourney" as const,
  scenarioIds: ["observe-live-market"],
  platform: "mobile" as const,
  layer: "e2e" as const,
};

const context = {
  workspace: "mobile",
  repoRoot: "/repo",
  suiteId: "mobile-journeys",
  environment: "ios-simulator",
  generatedAt: "2026-08-09T00:00:00.000Z",
  git: { sha: "abc123", dirty: false },
  flowPath: "/repo/apps/mobile/.maestro/markets-nav.devclient.yaml",
  metadata,
  evidenceSource: "synthetic" as const,
  artifacts: [
    { name: "Maestro screenshot", path: "/repo/out/01-markets-perp.png", mimeType: "image/png" },
  ],
};

const invalidMetadataCases = [
  { name: "未知 evidenceKind", value: { ...metadata, evidenceKind: "unknown" } },
  { name: "未知 platform", value: { ...metadata, platform: "desktop" } },
  { name: "未知 layer", value: { ...metadata, layer: "component" } },
  { name: "capabilityId 不是字符串", value: { ...metadata, capabilityId: 1 } },
  { name: "scenarioIds 不是字符串数组", value: { ...metadata, scenarioIds: [1] } },
  { name: "metadata 不是对象", value: [] },
];

const invalidMaestroConstraintCases = [
  { name: "evidenceKind 不是 mobileJourney", value: { ...metadata, evidenceKind: "webJourney" } },
  { name: "scenarioIds 为空", value: { ...metadata, scenarioIds: [] } },
  { name: "platform 不是 mobile", value: { ...metadata, platform: "web" } },
  { name: "layer 不是 e2e", value: { ...metadata, layer: "integration" } },
];

function junit(body = "", attributes = ""): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
    <testsuites tests="1">
      <testsuite name="Sigla Mobile" tests="1">
        <testcase classname="markets-nav.devclient" name="Markets 行情列表可见" time="1.240" ${attributes}>
          ${body}
        </testcase>
      </testsuite>
    </testsuites>`;
}

describe("createSnapshotFromMaestroJUnit", () => {
  it.each([
    {
      name: "passed",
      xml: junit(),
      expected: { status: "passed", attempts: [{ status: "passed", durationMs: 1240 }] },
    },
    {
      name: "failed",
      xml: junit('<failure message="assertVisible failed">BTC row not visible</failure>'),
      expected: {
        status: "failed",
        attempts: [
          {
            status: "failed",
            durationMs: 1240,
            error: "assertVisible failed\nBTC row not visible",
          },
        ],
      },
    },
    {
      name: "skipped",
      xml: junit("<skipped />"),
      expected: { status: "skipped", attempts: [{ status: "skipped", durationMs: 1240 }] },
    },
  ])("映射 $name、duration 与失败详情", ({ xml, expected }) => {
    const snapshot = createSnapshotFromMaestroJUnit(xml, context);

    expect(snapshot.evidence[0]).toMatchObject(expected);
    expect(snapshot.evidence[0]).toMatchObject({
      runner: "maestro",
      workspace: "mobile",
      platform: "mobile",
      evidenceSource: "synthetic",
      sourceFile: "apps/mobile/.maestro/markets-nav.devclient.yaml",
      associations: [
        {
          capabilityId: "perps.market-data.observe",
          evidenceKind: "mobileJourney",
          scenarioId: "observe-live-market",
        },
      ],
    });
    expect(snapshot.suites).toEqual([
      {
        id: "mobile-journeys",
        runner: "maestro",
        status: "executed",
        evidenceKinds: ["mobileJourney"],
      },
    ]);
  });

  it("malformed XML 响亮失败", () => {
    expect(() => createSnapshotFromMaestroJUnit("<testsuites><testcase>", context)).toThrow(
      "Maestro JUnit XML 无效",
    );
  });

  it("缺失 metadata 响亮失败", () => {
    expect(() =>
      createSnapshotFromMaestroJUnit(junit(), { ...context, metadata: undefined }),
    ).toThrow("Maestro Flow evidence metadata 无效");
  });

  it.each(invalidMetadataCases)("拒绝$name", ({ value }) => {
    expect(() => createSnapshotFromMaestroJUnit(junit(), { ...context, metadata: value })).toThrow(
      "Maestro Flow evidence metadata 无效",
    );
  });

  it.each(invalidMaestroConstraintCases)("拒绝 Maestro 特有约束：$name", ({ value }) => {
    expect(() => createSnapshotFromMaestroJUnit(junit(), { ...context, metadata: value })).toThrow(
      "Maestro Flow evidence metadata 无效",
    );
  });

  it("缺失 artifact 时保留测试证据但不伪造引用", () => {
    const snapshot = createSnapshotFromMaestroJUnit(junit(), { ...context, artifacts: [] });

    expect(snapshot.evidence[0]?.artifacts).toEqual([]);
  });

  it("稳定 identity 不随可见标题、执行时间、状态或 artifact 改变", () => {
    const first = createSnapshotFromMaestroJUnit(junit(), context);
    const second = createSnapshotFromMaestroJUnit(
      junit('<failure message="failed" />').replace("Markets 行情列表可见", "行情页展示市场"),
      {
        ...context,
        generatedAt: "2026-08-10T00:00:00.000Z",
        artifacts: [],
      },
    );

    expect(first.evidence[0]?.id).toBe(second.evidence[0]?.id);
    expect(first.evidence[0]?.artifacts).toEqual([
      {
        name: "Maestro screenshot",
        path: "out/01-markets-perp.png",
        mimeType: "image/png",
      },
    ]);
  });
});
