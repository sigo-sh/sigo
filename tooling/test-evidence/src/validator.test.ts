import { describe, expect, it } from "vitest";

import type { EvidenceCatalog, EvidenceDesignation, EvidenceSnapshot } from "./model.types";
import { validateEvidenceSystem } from "./validator";

const validCatalog: EvidenceCatalog = [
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

const validSnapshot: EvidenceSnapshot = {
  schemaVersion: 1,
  generatedAt: "2026-08-09T00:00:00.000Z",
  git: { sha: "abc123", dirty: false },
  suites: [
    {
      id: "perps-kernel",
      runner: "vitest",
      status: "executed",
      evidenceKinds: ["kernel"],
    },
  ],
  assets: [
    {
      id: "vitest:@sigla/perps:contexts/perps/src/domain/calculators/PnLCalculator.test.ts",
      runner: "vitest",
      workspace: "@sigla/perps",
      sourceFile: "contexts/perps/src/domain/calculators/PnLCalculator.test.ts",
      suiteId: "@sigla/perps:vitest",
      layer: "unit",
      platform: "core",
      mappingSource: "explicit",
      mappedCapabilityIds: ["perps.position.pnl"],
      testNames: ["long, mark > entry → +"],
    },
  ],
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
};

const validDesignations: EvidenceDesignation[] = [
  {
    id: "perps-pnl-long-profit",
    assetId: validSnapshot.assets[0]!.id,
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

describe("validateEvidenceSystem", () => {
  it("接受 schema-valid catalog 与 snapshot", () => {
    expect(validateEvidenceSystem(validCatalog, validSnapshot, validDesignations)).toEqual([]);
  });

  it.each([
    {
      name: "指定 evidence 文件被删除",
      assets: [],
    },
    {
      name: "指定 evidence 测试被重命名",
      assets: [{ ...validSnapshot.assets[0]!, testNames: ["renamed test"] }],
    },
  ])("发现 orphaned reference：$name", ({ assets }) => {
    expect(
      validateEvidenceSystem(validCatalog, { ...validSnapshot, assets }, validDesignations),
    ).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "orphaned-evidence-reference" })]),
    );
  });

  it("指定 evidence 指向被删除或重命名的 requirement 时报告 orphan", () => {
    const orphanedRequirement: EvidenceDesignation[] = [
      {
        ...validDesignations[0]!,
        associations: [
          {
            capabilityId: "perps.position.pnl",
            evidenceKind: "kernel",
            scenarioId: "renamed-scenario",
          },
        ],
      },
    ];

    expect(validateEvidenceSystem(validCatalog, validSnapshot, orphanedRequirement)).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "orphaned-requirement-reference" })]),
    );
  });

  it.each([
    {
      name: "重复 capability ID",
      catalog: [...validCatalog, structuredClone(validCatalog[0])],
      snapshot: validSnapshot,
      code: "duplicate-capability",
    },
    {
      name: "未知依赖",
      catalog: [{ ...validCatalog[0], dependsOn: ["account.missing"] }],
      snapshot: validSnapshot,
      code: "unknown-dependency",
    },
    {
      name: "非法 dependsOn",
      catalog: [{ ...validCatalog[0], dependsOn: "account.session" }],
      snapshot: validSnapshot,
      code: "invalid-catalog",
    },
    {
      name: "依赖环",
      catalog: [
        { ...validCatalog[0], dependsOn: ["funds.withdraw"] },
        { ...validCatalog[0], id: "funds.withdraw", dependsOn: ["perps.position.pnl"] },
      ],
      snapshot: validSnapshot,
      code: "dependency-cycle",
    },
    {
      name: "重复 required scenario",
      catalog: [
        {
          ...validCatalog[0],
          requirements: {
            ...validCatalog[0]!.requirements,
            kernel: { level: "required", scenarios: ["long-profit", "long-profit"] },
          },
        },
      ],
      snapshot: validSnapshot,
      code: "duplicate-scenario",
    },
    {
      name: "非法 evidence kind",
      catalog: [
        {
          ...validCatalog[0],
          requirements: {
            ...validCatalog[0]!.requirements,
            smoke: { level: "required", scenarios: ["x"] },
          },
        },
      ],
      snapshot: validSnapshot,
      code: "invalid-evidence-kind",
    },
    {
      name: "metadata 引用未知 capability",
      catalog: validCatalog,
      snapshot: {
        ...validSnapshot,
        evidence: [
          {
            ...validSnapshot.evidence[0]!,
            associations: [
              {
                capabilityId: "funds.unknown",
                evidenceKind: "kernel",
                scenarioId: "x",
              },
            ],
          },
        ],
      },
      code: "unknown-capability-reference",
    },
    {
      name: "evidence 落入 not-applicable cell",
      catalog: validCatalog,
      snapshot: {
        ...validSnapshot,
        evidence: [
          {
            ...validSnapshot.evidence[0]!,
            associations: [
              {
                capabilityId: "perps.position.pnl",
                evidenceKind: "visual",
                scenarioId: "chart",
              },
            ],
          },
        ],
      },
      code: "evidence-not-applicable",
    },
    {
      name: "未知 snapshot schema version",
      catalog: validCatalog,
      snapshot: { ...validSnapshot, schemaVersion: 2 },
      code: "invalid-snapshot",
    },
  ])("拒绝$name", ({ catalog, snapshot, code }) => {
    expect(validateEvidenceSystem(catalog, snapshot)).toEqual(
      expect.arrayContaining([expect.objectContaining({ code })]),
    );
  });
});
