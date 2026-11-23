/** Worker 运行时绑定的类型面（ADR-0320 §1）。生成部分见 `worker-configuration.d.ts`（`pnpm cf:types`）。 */
import type { RpcContract } from "@sigla/contract-kit";
import type { SessionRpcContract } from "@sigla/users/contract";
import type { UserSessionVerifier } from "@sigla/users/server";

/**
 * `SERVER` 是跨 Worker 的 service binding（`apps/server` 的 `SessionRpc` 命名入口）：`wrangler types` 只能给出无类型的 `Fetcher`，这里
 * 换成 `@sigla/users/contract` 的 `sessionRpcContract` 线上契约（对象入参 + 末位 `TraceCarrier`，ADR-0319）；代码经 `platform/rpcClients.ts` 拿回端口形状。本 Worker 不绑 bot / strategy。
 */
export type ServerRpcPort = UserSessionVerifier;

export interface Env extends Omit<ExecutionWorkerBindings, "SERVER"> {
  readonly SERVER: RpcContract<SessionRpcContract>;
  /** Sentry DSN（ADR-0317，`wrangler secret`）。缺失 = 不初始化 SDK。 */
  readonly SENTRY_DSN?: string;
  /** 委托根轮换窗口内指向旧值（README「委托根轮换」，SIG-82），平时不绑。 */
  readonly DELEGATION_KEK_PREVIOUS?: SecretsStoreSecret;
  /** 发布序号：发布管线以 `--var SIGLA_RELEASE` 注入（ADR-0318 §4.2），经 `/version` 对外。 */
  readonly SIGLA_RELEASE?: string;
  /** `version_metadata` 绑定（只在部署配置 wrangler.jsonc 声明）。 */
  readonly CF_VERSION_METADATA?: { readonly id: string };
}
