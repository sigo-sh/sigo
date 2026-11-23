import { describe, expect, it } from "vitest";

import { evaluateEvidenceMap } from "./evaluator";
import type { EvidenceCatalog, EvidenceRecord, EvidenceSnapshot } from "./model.types";

const requiredKernelCatalog: EvidenceCatalog = [
  {
    id: "perps.position.pnl",
    title: "Perps 仓位 PnL",
    requirements: {
      kernel: { level: "required", scenarios: ["long-profit"] },
      integration: { level: "not-applicable", scenarios: [] },
      uiState: { level: "optional", scenarios: [] },
      visual: { level: "not-applicable", scenarios: [] },
      webJourney: { level: "not-applicable", scenarios: [] },
      mobileJourney: { level: "not-applicable", scenarios: [] },
    },
  },
];

function makePnlEvidence(overrides: Partial<EvidenceRecord> = {}): EvidenceRecord {
  return {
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
    ...overrides,
  };
}

function makeSnapshot(
  evidence: EvidenceRecord[],
  suiteStatus: EvidenceSnapshot["suites"][number]["status"] = "executed",
): EvidenceSnapshot {
  return {
    schemaVersion: 1,
    generatedAt: "2026-08-09T00:00:00.000Z",
    git: { sha: "abc123", dirty: true },
    suites: [
      {
        id: "perps-kernel",
        runner: "vitest",
        status: suiteStatus,
        evidenceKinds: ["kernel"],
      },
    ],
    assets: [],
    assetDiagnostics: [],
    evidence,
  };
}

describe("evaluateEvidenceMap", () => {
  it("只让 scenario 齐全的 explicit real evidence 变绿，并保留零测试 capability", () => {
    const result = evaluateEvidenceMap(
      [
        {
          id: "perps.position.pnl",
          title: "Perps 仓位 PnL",
          requirements: {
            kernel: { level: "required", scenarios: ["long-profit"] },
            integration: { level: "not-applicable", scenarios: [] },
            uiState: { level: "optional", scenarios: ["profit-and-loss"] },
            visual: { level: "not-applicable", scenarios: [] },
            webJourney: { level: "not-applicable", scenarios: [] },
            mobileJourney: { level: "not-applicable", scenarios: [] },
          },
        },
        {
          id: "funds.withdraw",
          title: "资金提现",
          requirements: {
            kernel: { level: "required", scenarios: ["amount-validation"] },
            integration: { level: "required", scenarios: ["submit-contract"] },
            uiState: { level: "required", scenarios: ["invalid-and-ready"] },
            visual: { level: "optional", scenarios: ["withdraw-dialog"] },
            webJourney: { level: "required", scenarios: ["submit"] },
            mobileJourney: { level: "optional", scenarios: ["submit"] },
          },
        },
      ],
      {
        schemaVersion: 1,
        generatedAt: "2026-08-09T00:00:00.000Z",
        git: { sha: "abc123", dirty: true },
        suites: [
          {
            id: "perps-kernel",
            runner: "vitest",
            status: "executed",
            evidenceKinds: ["kernel"],
          },
        ],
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
        ],
      },
    );

    expect(result.capabilities.map(({ id }) => id)).toEqual([
      "perps.position.pnl",
      "funds.withdraw",
    ]);
    expect(result.capabilities[0]?.cells.kernel).toEqual({
      status: "passed",
      reason: "complete",
      scenarios: ["long-profit"],
    });
    expect(result.capabilities[1]?.cells.kernel).toEqual({
      status: "missing",
      reason: "missing-scenarios",
      scenarios: ["amount-validation"],
    });
  });

  it.each([
    {
      name: "complete",
      catalog: requiredKernelCatalog,
      evidenceKind: "kernel" as const,
      snapshot: makeSnapshot([makePnlEvidence()]),
      expected: { status: "passed", reason: "complete" },
    },
    {
      name: "missing required scenario",
      catalog: requiredKernelCatalog,
      evidenceKind: "kernel" as const,
      snapshot: makeSnapshot([]),
      expected: { status: "missing", reason: "missing-scenarios" },
    },
    {
      name: "单次 failed attempt",
      catalog: requiredKernelCatalog,
      evidenceKind: "kernel" as const,
      snapshot: makeSnapshot([
        makePnlEvidence({
          status: "failed",
          attempts: [{ status: "failed", durationMs: 10, error: "assertion" }],
        }),
      ]),
      expected: { status: "failed", reason: "failed-attempt" },
    },
    {
      name: "failed attempt 后 retry 通过",
      catalog: requiredKernelCatalog,
      evidenceKind: "kernel" as const,
      snapshot: makeSnapshot([
        makePnlEvidence({
          attempts: [
            { status: "failed", durationMs: 10, error: "timeout" },
            { status: "passed", durationMs: 2 },
          ],
          retry: 1,
        }),
      ]),
      expected: { status: "failed", reason: "failed-attempt" },
    },
    {
      name: "只有 synthetic fixture",
      catalog: requiredKernelCatalog,
      evidenceKind: "kernel" as const,
      snapshot: makeSnapshot([makePnlEvidence({ evidenceSource: "synthetic" })]),
      expected: { status: "missing", reason: "synthetic-only" },
    },
    {
      name: "只有 inferred mapping",
      catalog: requiredKernelCatalog,
      evidenceKind: "kernel" as const,
      snapshot: makeSnapshot([makePnlEvidence({ mappingSource: "inferred" })]),
      expected: { status: "missing", reason: "inferred-only" },
    },
    {
      name: "相关 suite 未执行",
      catalog: requiredKernelCatalog,
      evidenceKind: "kernel" as const,
      snapshot: makeSnapshot([], "omitted"),
      expected: { status: "missing", reason: "suite-not-executed" },
    },
    {
      name: "suite 只执行部分选择",
      catalog: requiredKernelCatalog,
      evidenceKind: "kernel" as const,
      snapshot: makeSnapshot([], "partial"),
      expected: { status: "missing", reason: "suite-partial" },
    },
    {
      name: "optional",
      catalog: requiredKernelCatalog,
      evidenceKind: "uiState" as const,
      snapshot: makeSnapshot([]),
      expected: { status: "optional", reason: "optional" },
    },
    {
      name: "not-applicable",
      catalog: requiredKernelCatalog,
      evidenceKind: "integration" as const,
      snapshot: makeSnapshot([]),
      expected: { status: "not-applicable", reason: "not-applicable" },
    },
  ])("解释证据状态：$name", ({ catalog, evidenceKind, snapshot, expected }) => {
    const cell = evaluateEvidenceMap(catalog, snapshot).capabilities[0]?.cells[evidenceKind];

    expect(cell).toMatchObject(expected);
  });

  it("单独报告依赖图中未证明的上游，不递归改写下游直接证据", () => {
    const dependencyCatalog: EvidenceCatalog = [
      {
        ...requiredKernelCatalog[0]!,
        id: "account.session.establish",
        title: "Account 登录会话建立",
      },
      {
        ...requiredKernelCatalog[0]!,
        id: "account.trading.enable",
        title: "Account 开启交易",
        dependsOn: ["account.session.establish"],
      },
      {
        ...requiredKernelCatalog[0]!,
        id: "perps.order.submit",
        title: "Perps 订单提交",
        dependsOn: ["account.trading.enable"],
      },
    ];
    const tradingEvidence = makePnlEvidence({
      id: "trading-ready",
      associations: [
        {
          capabilityId: "account.trading.enable",
          evidenceKind: "kernel",
          scenarioId: "long-profit",
        },
      ],
    });
    const submitEvidence = makePnlEvidence({
      id: "submit-accepted",
      associations: [
        {
          capabilityId: "perps.order.submit",
          evidenceKind: "kernel",
          scenarioId: "long-profit",
        },
      ],
    });

    const result = evaluateEvidenceMap(
      dependencyCatalog,
      makeSnapshot([tradingEvidence, submitEvidence]),
    );
    const trading = result.capabilities.find(({ id }) => id === "account.trading.enable");
    const submit = result.capabilities.find(({ id }) => id === "perps.order.submit");

    expect(trading?.unprovenDependencies).toEqual([
      {
        capabilityId: "account.session.establish",
        title: "Account 登录会话建立",
        risks: [
          {
            evidenceKind: "kernel",
            status: "missing",
            reason: "missing-scenarios",
            scenarios: ["long-profit"],
          },
        ],
      },
    ]);
    expect(submit?.cells.kernel).toMatchObject({ status: "passed", reason: "complete" });
    expect(submit?.unprovenDependencies).toEqual([
      {
        capabilityId: "account.session.establish",
        title: "Account 登录会话建立",
        risks: [
          {
            evidenceKind: "kernel",
            status: "missing",
            reason: "missing-scenarios",
            scenarios: ["long-profit"],
          },
        ],
      },
    ]);
  });
});
