/** Worker 运行时绑定的类型面（ADR-0227）。生成部分见 `worker-configuration.d.ts`（`pnpm cf:types`）。 */
import type { RpcContract } from "@sigla/contract-kit";
import type { WithTraceCarrier } from "@sigla/observability";
import type { UserLastSeenReader } from "@sigla/strategy/server";
import type { TradeExecutionPort } from "@sigla/trade-execution/server";
import type { SessionRpcContract } from "@sigla/users/contract";
import type { UserSessionVerifier } from "@sigla/users/server";

import type { AnalyticsSqlPort } from "./platform/alerts";

/**
 * `SERVER` 是跨 Worker 的 service binding（`apps/server` 的 `SessionRpc` 命名入口）：`wrangler types` 只能给出无类型的
 * `Fetcher`，这里换成契约本身——`SERVER` 是 `@sigla/users/contract` 的 `sessionRpcContract` 线上契约（对象入参 + 末位
 * `TraceCarrier`，ADR-0319，SIG-73），不跨 app import（同 apps/bot）；`EXECUTION` 是端口加末位 `TraceCarrier` 的 RPC 契约
 *（`WithTraceCarrier`，ADR-0317 §4）。代码经 `platform/rpcClients.ts` 拿回端口形状。
 */
/** strategy 经 `SERVER` 用到的 apps/server 端口：会话验证 + 所有者最近一次用 App 的时刻（模拟部署的休眠判定，SIGLA-1879）。 */
export type ServerRpcPort = UserSessionVerifier & UserLastSeenReader;

export interface Env extends Omit<StrategyWorkerBindings, "SERVER" | "EXECUTION"> {
  readonly SERVER: RpcContract<SessionRpcContract>;
  /** 实盘写（SIG-90，apps/execution `TradeExecutionRpc`）：写意图、就绪、实盘名册退役 / 授权；契约住 `@sigla/trade-execution/server`。 */
  readonly EXECUTION: WithTraceCarrier<TradeExecutionPort>;
  /** Sentry `sigla-strategy` 项目 DSN（ADR-0317，`wrangler secret`）。缺失 = 不初始化 SDK。 */
  readonly SENTRY_DSN?: string;
  /**
   * 告警检查（SIGLA-1886）：Analytics SQL binding 只在部署配置里（没有本地实现，`wrangler types` 读的是本地配置），故在这里手写、
   * 可选。飞书 webhook 是 Worker secret（同 Bot），没录时告警只记日志不投递。
   */
  readonly ANALYTICS_SQL?: AnalyticsSqlPort;
  readonly FEISHU_REDLINE_WEBHOOK?: string;
  readonly FEISHU_REDLINE_SECRET?: string;
  /** 发布序号：发布管线以 `--var SIGLA_RELEASE` 注入（ADR-0318 §4.2），经 `/version` 对外。 */
  readonly SIGLA_RELEASE?: string;
  /** 上一次成功发布的序号（发布管线 `--var SIGLA_PREV_RELEASE` 注入）：web 的最低版本线（ADR-0319 §6，SIG-81）。 */
  readonly SIGLA_PREV_RELEASE?: string;

  /** `version_metadata` 绑定（只在部署配置 wrangler.jsonc 声明）：`/version` 回 `id` 供发布管线确认上线。 */
  readonly CF_VERSION_METADATA?: { readonly id: string };
}
