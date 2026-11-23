import type { TaintSource } from "@sigla/agent-tooling";

// 不可训练内容不经 skill 洗出去（ADR-0307 §7.6 不变量 2，SIGLA-2490）：版本的污染来源含 `dataUse: "no_training"` connector 时，该版本为
// 不可训练内容——当前模型不是不训练的模型时 `read_skill` / 点名返回 ADR-0299 §5 的占位，详情页与确认卡标出。标记从污染来源派生，不另存字段。
// 零运行时依赖：两壳经 `.` 门用它标详情页与确认卡，Worker 经 `/server` 门用它判读取。

/**
 * 清单 `dataUse: "no_training"` 的 connector id（v1 = Google Workspace）。两壳拿不到 connector 清单（带 tool 实现），故在此列名；
 * `skillNoTraining.test.ts` 对照全部官方清单的 `dataUse`，新增 / 改动 connector 不同步即红。
 */
export const NO_TRAINING_CONNECTOR_IDS: readonly string[] = [
  "google_calendar",
  "google_drive",
  "gmail",
];

/** 这组污染来源含不可训练内容吗（有 `no_training` connector 的来源）。 */
export function taintHasNoTrainingContent(sources: readonly TaintSource[]): boolean {
  return sources.some(
    (source) =>
      source.kind === "connector" &&
      source.connector !== undefined &&
      NO_TRAINING_CONNECTOR_IDS.includes(source.connector),
  );
}
