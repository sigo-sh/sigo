import { z } from "zod";

// 云电脑里脚本经连接代理读 connector 的 exec 级汇总（ADR-0300 §2「留痕」）：connectors 的代理产出，execution-target 的
// `computer__exec` 输出与终端卡消费，两边都不能反向依赖，故形状与上限住这里（ADR-0327 §3 规则一）。

/** 每次 exec 经代理的调用次数上限（`computer__exec` 的说明文案也引它）。 */
export const CONNECTOR_PROXY_MAX_CALLS = 100;

/**
 * 一次 exec 里对某个 (tool, 连接) 的调用汇总：`connection` 是连接别名；`title` 是 connector 显示名（终端卡汇总行
 * 直接用，壳不必再查清单）。
 */
export interface ConnectorCallSummary {
  readonly tool: string;
  readonly title: string;
  readonly connection: string;
  readonly count: number;
  readonly errors: number;
}

export const ConnectorCallSummarySchema = z.strictObject({
  tool: z.string(),
  title: z.string(),
  connection: z.string(),
  count: z.int().min(1),
  errors: z.int().min(0),
});
