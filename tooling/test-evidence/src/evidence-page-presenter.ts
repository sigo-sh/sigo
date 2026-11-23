import {
  EVIDENCE_KINDS,
  type CellReason,
  type CellStatus,
  type EvaluatedCapability,
  type EvidenceKind,
  type EvidenceSnapshot,
  type MappingSource,
  type SuiteScope,
} from "./model.types";

export type CapabilityRisk =
  "failed" | "flaky" | "synthetic-only" | "zero-test" | "missing" | "ready";

export const EVIDENCE_KIND_LABELS_ZH: Record<EvidenceKind, string> = {
  kernel: "领域内核",
  integration: "集成契约",
  uiState: "界面状态",
  visual: "视觉布局",
  webJourney: "Web 用户旅程",
  mobileJourney: "Mobile 用户旅程",
};

export const CELL_STATUS_LABELS: Record<CellStatus, string> = {
  passed: "已证明",
  failed: "执行失败",
  missing: "缺少证据",
  optional: "可选",
  "not-applicable": "不适用",
};

export const CELL_REASON_LABELS: Record<CellReason, string> = {
  complete: "要求的场景已全部通过",
  "failed-attempt": "存在失败记录",
  "missing-scenarios": "已运行，但场景覆盖不完整",
  "suite-not-executed": "本次未运行这类测试",
  "suite-partial": "本次只运行了部分测试",
  "synthetic-only": "只有模拟数据，不算真实证明",
  "inferred-only": "只有路径推断，不算可靠证明",
  optional: "不影响关键能力结论",
  "not-applicable": "这项能力不需要此类证据",
};

export const RISK_LABELS: Record<CapabilityRisk, string> = {
  failed: "有失败记录",
  flaky: "重试后通过",
  "synthetic-only": "只有模拟证据",
  "zero-test": "尚无可靠测试",
  missing: "证据未覆盖完整",
  ready: "证据完整",
};

export const MAPPING_LABELS: Record<MappingSource, string> = {
  explicit: "明确关联",
  inferred: "路径推断",
  unmapped: "尚未归类",
};

const SUITE_LABELS: Record<string, string> = {
  "perps-kernel": "领域内核",
  "integration-tests": "集成契约",
  "ui-state-tests": "界面状态",
  "visual-tests": "视觉布局",
  "web-journeys": "Web 用户旅程",
  "mobile-journeys": "Mobile 用户旅程",
};

const SUITE_STATUS_LABELS: Record<SuiteScope["status"], string> = {
  executed: "已执行",
  partial: "部分执行",
  omitted: "本次未选",
  failed: "执行失败",
  unavailable: "当前不可用",
};

export function getSuiteLabel(suite: SuiteScope): string {
  return SUITE_LABELS[suite.id] ?? suite.id;
}

export function getSuiteStatusLabel(suite: SuiteScope): string {
  return SUITE_STATUS_LABELS[suite.status];
}

export function getCapabilityRisk(
  capability: EvaluatedCapability,
  snapshot: EvidenceSnapshot,
): CapabilityRisk {
  const cells = EVIDENCE_KINDS.map((kind) => capability.cells[kind]);
  const records = snapshot.evidence.filter((record) =>
    record.associations.some((association) => association.capabilityId === capability.id),
  );
  const isFlaky = records.some(
    (record) =>
      record.status === "passed" && record.attempts.some((attempt) => attempt.status === "failed"),
  );
  if (isFlaky) return "flaky";
  if (cells.some((cell) => cell.status === "failed")) return "failed";
  if (cells.some((cell) => cell.reason === "synthetic-only")) return "synthetic-only";
  const hasMappedTest = snapshot.assets.some((asset) =>
    asset.mappedCapabilityIds.includes(capability.id),
  );
  if (records.length === 0 && !hasMappedTest) return "zero-test";
  if (cells.some((cell) => cell.status === "missing")) return "missing";
  return "ready";
}

export function getFirstRequiredGap(
  capability: EvaluatedCapability,
): { evidenceKind: EvidenceKind; reason: CellReason; scenarios: string[] } | null {
  for (const evidenceKind of EVIDENCE_KINDS) {
    const cell = capability.cells[evidenceKind];
    if (cell.status === "missing" || cell.status === "failed") {
      return { evidenceKind, reason: cell.reason, scenarios: cell.scenarios };
    }
  }
  return null;
}

export function formatCellDescription(
  capability: EvaluatedCapability,
  evidenceKind: EvidenceKind,
): string {
  const requirement = capability.requirements[evidenceKind];
  const cell = capability.cells[evidenceKind];
  if (requirement.level === "not-applicable") return "这项能力不需要此类证据";
  if (requirement.level === "optional") {
    return requirement.scenarios.length > 0
      ? `可选场景：${requirement.scenarios.join("、")}`
      : "没有强制要求";
  }
  if (cell.status === "passed") return `已覆盖：${requirement.scenarios.join("、")}`;
  return `要求：${requirement.scenarios.join("、")} · 仍缺：${cell.scenarios.join("、") || "—"}`;
}

export function formatDependencySummary(capability: EvaluatedCapability): string {
  if (capability.unprovenDependencies.length === 0) return "没有未证明的上游依赖";
  return capability.unprovenDependencies
    .map((dependency) => `${dependency.title}（${dependency.risks.length} 类证据未完成）`)
    .join("；");
}
