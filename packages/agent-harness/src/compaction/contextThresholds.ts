import { CONTEXT_BASELINE_TOKENS } from "../budget/contextBudget";

// 上下文阈值（ADR-0242 §6 / §14）：一档模型接入何时后台压缩、何时同步压缩、压完留多少热尾，以及这一档自洽的校验。
// KV `BOT_CONFIG.contextBudget` 的解析归核心配置（`contextThresholdsOf`），合并后按这里的校验决定整档是否回退缺省。

/** 一档模型接入的上下文阈值（真实 `prompt_tokens` 口径，ADR-0242 §6）。 */
export interface ContextThresholds {
  /** 软阈值：`onTurnEnd` 后台压缩。 */
  readonly softTokens: number;
  /** 硬上限：聊天 Run 首调前同步压缩。 */
  readonly hardTokens: number;
  /** 压缩后保留的热尾。 */
  readonly tailTokens: number;
}

export interface ContextThresholdsConfig {
  readonly hosted: ContextThresholds;
  readonly byok: ContextThresholds;
}

/** 代码缺省（ADR-0242 §6）：托管 64K / 80K / 16K，BYOK 100K / 128K / 20K。 */
export const DEFAULT_CONTEXT_THRESHOLDS: ContextThresholdsConfig = {
  hosted: { softTokens: 64_000, hardTokens: 80_000, tailTokens: 16_000 },
  byok: { softTokens: 100_000, hardTokens: 128_000, tailTokens: 20_000 },
};

/** 一档阈值自洽：`尾部 + 基线 < 软阈值 < 硬上限`（压缩后仍超软阈值会反复压缩）。 */
export function contextThresholdsValid(thresholds: ContextThresholds): boolean {
  return (
    thresholds.tailTokens + CONTEXT_BASELINE_TOKENS < thresholds.softTokens &&
    thresholds.softTokens < thresholds.hardTokens
  );
}

/**
 * 这次调用按哪一档阈值判（ADR-0242 §6 / §14）：托管 / BYOK 各一档；自定义端点窗口未知，一律用托管值。
 */
export function contextThresholdsFor(
  config: ContextThresholdsConfig,
  mode: "hosted" | "byok",
  provider: string,
): ContextThresholds {
  return mode === "hosted" || provider === "custom" ? config.hosted : config.byok;
}
