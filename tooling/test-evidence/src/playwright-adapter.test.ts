import { describe, expect, it } from "vitest";

import { definePlaywrightEvidenceMetadata, PLAYWRIGHT_EVIDENCE_ANNOTATION } from "./playwright";
import { createSnapshotFromPlaywrightJson } from "./playwright-adapter";

const metadata = {
  capabilityId: "perps.order.cancel",
  evidenceKind: "webJourney" as const,
  scenarioIds: ["cancel-open-order"],
  platform: "web" as const,
  layer: "e2e" as const,
};

function makePlaywrightJson(
  results: Array<Record<string, unknown>>,
  annotations = definePlaywrightEvidenceMetadata(metadata).annotation,
): unknown {
  return {
    suites: [
      {
        specs: [
          {
            id: "stable-playwright-id",
            title: "撤单流程",
            file: "specs/cancel-order-flow.spec.ts",
            tests: [{ projectName: "chromium", annotations: [annotations], results }],
          },
        ],
      },
    ],
    stats: { startTime: "2026-08-09T00:00:00.000Z" },
  };
}

const context = {
  workspace: "web",
  repoRoot: "/repo",
  sourceRoot: "/repo/apps/web/e2e",
  suiteId: "web-journey",
  environment: "chromium",
  generatedAt: "2026-08-09T00:00:01.000Z",
  git: { sha: "abc123", dirty: false },
};

const invalidMetadataCases = [
  { name: "未知 evidenceKind", value: { ...metadata, evidenceKind: "unknown" } },
  { name: "未知 platform", value: { ...metadata, platform: "desktop" } },
  { name: "未知 layer", value: { ...metadata, layer: "component" } },
  { name: "capabilityId 不是字符串", value: { ...metadata, capabilityId: 1 } },
  { name: "scenarioIds 不是字符串数组", value: { ...metadata, scenarioIds: [1] } },
  { name: "metadata 不是对象", value: [] },
];

describe("createSnapshotFromPlaywrightJson", () => {
  it.each([
    {
      name: "直接通过",
      results: [{ retry: 0, status: "passed", duration: 8, attachments: [] }],
      expected: { status: "passed", retry: 0, attempts: [{ status: "passed", durationMs: 8 }] },
    },
    {
      name: "首次失败后 retry 通过",
      results: [
        {
          retry: 0,
          status: "failed",
          duration: 10,
          error: { message: "detached" },
          attachments: [
            { name: "trace", contentType: "application/zip", path: "/repo/out/retry-0/trace.zip" },
          ],
        },
        {
          retry: 1,
          status: "passed",
          duration: 6,
          attachments: [
            { name: "screenshot", contentType: "image/png", path: "/repo/out/retry-1/page.png" },
          ],
        },
      ],
      expected: {
        status: "passed",
        retry: 1,
        attempts: [
          { status: "failed", durationMs: 10, error: "detached" },
          { status: "passed", durationMs: 6 },
        ],
      },
    },
    {
      name: "最终失败",
      results: [
        {
          retry: 0,
          status: "timedOut",
          duration: 10,
          error: { message: "timeout" },
          attachments: [],
        },
      ],
      expected: {
        status: "failed",
        retry: 0,
        attempts: [{ status: "failed", durationMs: 10, error: "timeout" }],
      },
    },
    {
      name: "缺少 artifact",
      results: [{ retry: 0, status: "passed", duration: 4 }],
      expected: { status: "passed", retry: 0, attempts: [{ status: "passed", durationMs: 4 }] },
    },
  ])("归一化$name", ({ results, expected }) => {
    const snapshot = createSnapshotFromPlaywrightJson(makePlaywrightJson(results), context);
    expect(snapshot.evidence[0]).toMatchObject(expected);
  });

  it("保留全部 attempt artifact，并让稳定身份不随 attempt 改变", () => {
    const retrySnapshot = createSnapshotFromPlaywrightJson(
      makePlaywrightJson([
        {
          retry: 0,
          status: "failed",
          duration: 10,
          attachments: [
            { name: "trace", contentType: "application/zip", path: "/repo/out/retry-0/trace.zip" },
          ],
        },
        {
          retry: 1,
          status: "passed",
          duration: 6,
          attachments: [
            { name: "screenshot", contentType: "image/png", path: "/repo/out/retry-1/page.png" },
          ],
        },
      ]),
      context,
    );
    const directSnapshot = createSnapshotFromPlaywrightJson(
      makePlaywrightJson([{ retry: 0, status: "passed", duration: 6, attachments: [] }]),
      context,
    );

    expect(retrySnapshot.evidence[0]?.id).toBe(directSnapshot.evidence[0]?.id);
    expect(retrySnapshot.evidence[0]?.artifacts).toEqual([
      {
        name: "trace",
        path: "out/retry-0/trace.zip",
        mimeType: "application/zip",
        role: "trace",
        attempt: 0,
      },
      {
        name: "screenshot",
        path: "out/retry-1/page.png",
        mimeType: "image/png",
        role: "screenshot",
        attempt: 1,
      },
    ]);
  });

  it("拒绝缺失或损坏的 evidence metadata", () => {
    expect(() =>
      createSnapshotFromPlaywrightJson(
        makePlaywrightJson([{ retry: 0, status: "passed", duration: 1 }], {
          type: "sigla:test-evidence",
          description: "not-json",
        }),
        context,
      ),
    ).toThrow("Playwright evidence metadata 无效");
  });

  it.each(invalidMetadataCases)("拒绝$name", ({ value }) => {
    expect(() =>
      createSnapshotFromPlaywrightJson(
        makePlaywrightJson([{ retry: 0, status: "passed", duration: 1 }], {
          type: PLAYWRIGHT_EVIDENCE_ANNOTATION,
          description: JSON.stringify(value),
        }),
        context,
      ),
    ).toThrow("Playwright evidence metadata 无效：字段不完整");
  });
});
