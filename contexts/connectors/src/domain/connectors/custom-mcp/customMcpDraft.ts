import type { CustomMcpLevel } from "./customMcp";
import type { CustomMcpToolSettings, CustomMcpToolView } from "./customMcpProtocol";

// 复核页的本地草稿（SIGLA-2405）：两壳共用的纯函数，零运行时依赖。

/** 一个 tool 在复核页上的草稿。 */
export interface CustomMcpToolDraft {
  readonly enabled: boolean;
  readonly level: CustomMcpLevel;
}

/**
 * 复核页逐 tool 的本地草稿 → 提交给服务端的设置（只带和服务端给的初值不同的项，免得把整张表都发回去）。资金锁的级别恒 Send、超大的恒关，
 * 壳不用再判。
 */
export function toolSettingsDiff(
  tools: readonly CustomMcpToolView[],
  draft: Readonly<Record<string, { readonly enabled: boolean; readonly level: CustomMcpLevel }>>,
): CustomMcpToolSettings {
  const out: Record<string, { enabled?: boolean; level?: CustomMcpLevel }> = {};
  for (const tool of tools) {
    const next = draft[tool.remoteName];
    if (next === undefined) continue;
    const enabled = tool.oversized ? false : next.enabled;
    const level = tool.moneyLocked ? "send" : next.level;
    if (enabled !== tool.enabled || level !== tool.level) out[tool.remoteName] = { enabled, level };
  }
  return out;
}

/** 当前草稿里启用了几个（与每 server 上限比，超了禁用保存）。 */
export function enabledToolCount(
  tools: readonly CustomMcpToolView[],
  draft: Readonly<Record<string, { readonly enabled: boolean }>>,
): number {
  return tools.filter(
    (tool) => !tool.oversized && (draft[tool.remoteName]?.enabled ?? tool.enabled),
  ).length;
}
