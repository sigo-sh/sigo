import {
  ConnectionGrantIntentSchema,
  connectionGrantWidens,
  PROPOSE_CONNECTION_GRANT_TOOL,
} from "@sigla/connectors/server";
import { START_LIVE_DEPLOYMENT_ACTION } from "@sigla/trade-execution/server";

// 持久变更闸：放宽权限的提议（ADR-0292 §7，SIGLA-2396；跨 connectors / 交易执行环境的判据，住组合根，SIG-234）。污染 Run 里它们直接 `deny`（理由码 `tainted_context`），不出卡——注入最有价值
// 的目标就是让所有者亲手给它放权，而一张由注入内容诱导出来的卡所有者很难识别。
//
// ADR 列的四类在本仓的落点：
// - 升级连接授予 / 切 `auto_own`：`propose_connection_grant`，按意图的改前改后判；
// - 给 Routine 开「允许自动下单」或调高预算：`propose_routine` / `propose_routine_update` 的入参是 strictObject，不含这两项（只能在
//   Routine 设置面开），模型带上即 `invalid_input`；
// - 调松交易限额：没有任何 tool 能提（策略只在手机上改，ADR-0197）；
// - 开实盘部署（`start_live_deployment`，SIGLA-2380 review 第 5 条）：让脚本拿所有者的钱自动下单，是权限最大的一种放宽——无论意图如何
//   都算放宽（卡虽只能在手机上批，污染内容诱导出的卡同样难识别）。
// 第 2、3 类由契约在结构上挡住；将来给它们加提议路径，必须在这里登记。

/** 开实盘部署：恒算放宽权限。 */
const ALWAYS_WIDENING: ReadonlySet<string> = new Set([START_LIVE_DEPLOYMENT_ACTION]);

/** 这份已规范化的提议意图会放宽权限吗。不认识的动作 / 坏形状 → false（它们本就不能放权，见上）。 */
export function proposalWidensPermission(action: string, intent: unknown): boolean {
  if (ALWAYS_WIDENING.has(action)) return true;
  if (action !== PROPOSE_CONNECTION_GRANT_TOOL) return false;
  const parsed = ConnectionGrantIntentSchema.safeParse(intent);
  // 坏形状按放宽算（fail-closed）：意图是 harness 自己拼的，走到这里只可能是代码错
  return parsed.success ? connectionGrantWidens(parsed.data) : true;
}
