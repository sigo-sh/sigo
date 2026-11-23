// 策略脚本 tool 的名字（SIGLA-1876，核心层不带前缀，ADR-0231 §2）。零依赖：`.` 门也发布它，壳据此给 tool part 配人话名。
export const STRATEGY_TOOL_NAMES = [
  "get_strategy_guide",
  "list_strategies",
  "get_strategy",
  "save_strategy_version",
  "run_backtest",
  // 观察点库（SIG-202）
  "list_custom_observations",
  "get_custom_observation",
  "save_custom_observation",
] as const;
export type StrategyToolName = (typeof STRATEGY_TOOL_NAMES)[number];

/**
 * 部署管理：模拟（SIGLA-1880，ADR-0231 §1）与实盘（SIGLA-2056，spec §11.7）。`persistent_change`，调用即建确认卡
 *（`strategy.deployment`），用户批准后才执行。与上面五个分开列：它们走审批，不经 `StrategyToolService.run`。实盘只有开、暂停、
 * 停止——恢复与换版本只在 App 里做；开实盘只能在手机上批准。
 */
export const STRATEGY_DEPLOYMENT_TOOL_NAMES = [
  "start_paper_deployment",
  "pause_paper_deployment",
  "stop_paper_deployment",
  "switch_deployment_version",
  "start_live_deployment",
  "pause_live_deployment",
  "stop_live_deployment",
] as const;
export type StrategyDeploymentToolName = (typeof STRATEGY_DEPLOYMENT_TOOL_NAMES)[number];
