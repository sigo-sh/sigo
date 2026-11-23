// 写意图来源事实的共享词表（ADR-0320 §2 / §8，SIG-234 从 bot 与 trade-execution 下沉）：bot 申报、策略闸与审批卡读，两边不再各抄一份对拍。
// 零运行时依赖。

/**
 * Run 的入口（ADR-0320 §8，SIG-80）：所有者从哪个面发起这一轮——App（web / mobile / desktop 聊天，以及 Routine / webhook / 后台命令这类服务端
 * 发起的 Run）/ Telegram Channel。策略闸只对 `user` 来源读它：Telegram 来文的交易写永不闸内自动，转手机审批。
 */
export const RUN_ENTRIES = ["app", "telegram"] as const;
export type RunEntry = (typeof RUN_ENTRIES)[number];

/**
 * 写意图的来源执行端（ADR-0260 §2、ADR-0261 §9）：本 Run 调用过哪些执行端包，由服务端从 `run_tool_calls` 判，不由模型提供；不是经济参数，
 * 不进 `intentHash`。审批卡据此逐行列出「本次对话用过 <执行端>」。执行端 = 工具包前缀（`computer__*` / `desktop__*`）。
 */
export const EXECUTION_TARGETS = ["computer", "desktop"] as const;
export type ExecutionTargetKind = (typeof EXECUTION_TARGETS)[number];

/** 写意图的来源：聊天、Routine，或 strategy 的实盘部署（SIGLA-2041，没有 bot / Run / 模型）。 */
export type WriteIntentSource = "user" | "routine" | "strategy_deployment";
