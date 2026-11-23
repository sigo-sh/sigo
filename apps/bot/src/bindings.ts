/** Worker 运行时绑定的类型面（ADR-0188）。生成部分见 `worker-configuration.d.ts`（`pnpm cf:types`）。 */
import type {
  BotPushSubscriptionCounter,
  StarterAllowanceGrantor,
  WorkersAiSpeechRunner,
} from "@sigla/bot/server";
import type { RpcContract } from "@sigla/contract-kit";
import type { WithTraceCarrier } from "@sigla/observability";
import type { StrategyRpcContractDescriptor } from "@sigla/strategy/contract";
import type { TradeExecutionPort } from "@sigla/trade-execution/server";
import type { SessionRpcContract } from "@sigla/users/contract";
import type { TraderLeaderboardReader, UserSessionVerifier } from "@sigla/users/server";

import type { NightlyEvalParams } from "./eval/nightly";
import type { RecallEvalIndex } from "./eval/RecallEvalIndex";
import type { AnalyticsSqlPort } from "./platform/redline";

/**
 * `SERVER` 是跨 Worker 的 service binding（`apps/server` 的 `SessionRpc` 命名入口）：`wrangler types`
 * 只能给出无类型的 `Fetcher`，这里换成契约本身——会话验证住 `@sigla/users/server`、休眠判定要的推送订阅数住
 * `@sigla/bot/server`（SIGLA-1664）、起步额度领取住 `@sigla/bot/server`（`StarterAllowanceGrantor`，SIGLA-1947），不跨 app import。`STRATEGY` 同理（apps/strategy 的 `StrategyRpc` 命名入口，SIGLA-1876）：
 * 契约住 `@sigla/strategy/contract`（ADR-0231 §2，strategy 不知道 bot）。`SERVER` 的类型是 `@sigla/users/contract` 的
 * `sessionRpcContract` 线上契约（对象入参 + 末位 `TraceCarrier`，ADR-0319，SIG-73）；`STRATEGY` 同理是 `strategyRpcContract`
 *（SIG-76）。代码经 `platform/rpcClients.ts` 拿回端口形状，carrier 在那里统一补上。
 *
 * 下面的可选项不在 wrangler 配置里常驻，按需临时加（`wrangler types` 看不见，在这里手写）：
 * - `CREDENTIAL_KEK_PREVIOUS` / `TOKEN_MAC_ROOT_PREVIOUS`：两根密钥各自的轮换窗口内指向旧值（README「凭证 KEK」，SIG-82；
 *   委托根随交易执行环境搬到 apps/execution，SIG-88）；
 * - `*_BASE_URL`：provider / 检索供应商 API 根的部署期覆盖（代理 / 替身，SIGLA-1635「baseURL 可配置」），永不来自用户输入。
 *
 * `ANALYTICS_SQL`（Analytics SQL binding，红线 cron 读 AE，SIGLA-1665）只在部署配置里：它没有本地实现，`wrangler types` 读的是
 * 本地配置，故在这里手写、可选。飞书 webhook（`FEISHU_REDLINE_WEBHOOK`，开了签名校验再加 `FEISHU_REDLINE_SECRET`）是 Worker
 * secret，没录时红线只记日志不投递。
 *
 * 检索供应商 key（SIGLA-1659）是 Worker secret（`wrangler secret put`，README「检索供应商 key」），不进 wrangler 配置：
 * 缺了不挡部署，只让网页类 tool 回 `search_unavailable`；缺一家就只用另一家。
 */
/** bot 经 `SERVER` 用到的 apps/server 端口（`SessionRpc` 命名入口的子集）。 */
export type ServerRpcPort = UserSessionVerifier &
  BotPushSubscriptionCounter &
  StarterAllowanceGrantor &
  TraderLeaderboardReader;

export interface Env extends Omit<BotWorkerBindings, "SERVER" | "STRATEGY" | "EXECUTION"> {
  readonly SERVER: RpcContract<SessionRpcContract>;
  readonly STRATEGY: RpcContract<StrategyRpcContractDescriptor>;
  /** 交易执行环境（apps/execution `TradeExecutionRpc`，ADR-0320 §2 D3）：写意图只能经它提交，bot 碰不到签名。 */
  readonly EXECUTION: WithTraceCarrier<TradeExecutionPort>;
  /** Sentry `sigla-bot` 项目 DSN（ADR-0317，`wrangler secret`）。缺失 = 不初始化 SDK。 */
  readonly SENTRY_DSN?: string;
  readonly CREDENTIAL_KEK_PREVIOUS?: SecretsStoreSecret;
  readonly TOKEN_MAC_ROOT_PREVIOUS?: SecretsStoreSecret;
  readonly ANTHROPIC_BASE_URL?: string;
  readonly OPENAI_BASE_URL?: string;
  readonly DEEPSEEK_BASE_URL?: string;
  readonly OPENROUTER_BASE_URL?: string;
  readonly KIMI_BASE_URL?: string;
  readonly GLM_BASE_URL?: string;
  readonly EXA_API_KEY?: string;
  readonly TAVILY_API_KEY?: string;
  readonly EXA_BASE_URL?: string;
  readonly TAVILY_BASE_URL?: string;
  readonly ANALYTICS_SQL?: AnalyticsSqlPort;
  /**
   * Workers AI（SIGLA-2474，ADR-0306 §10）：Channel 语音转写。只在两个部署 env 的 wrangler 配置里（`ai` 无本地实现，`wrangler types` 读本地
   * 配置看不见），故手写、可选：没绑 = 语音回「转写不了」。集成测由 vitest 换成替身 RPC 入口。只用到语音转写那一种调用，类型取结构子集。
   */
  readonly AI?: WorkersAiSpeechRunner;
  readonly FEISHU_REDLINE_WEBHOOK?: string;
  /**
   * 冷归档 staging 实测入口的 token（SIGLA-2009，Worker secret）：只在 `SIGLA_ENV = staging` 时有意义，没录 = 入口不存在（404）。
   * 生产永不录。
   */
  readonly ARCHIVE_PROBE_TOKEN?: string;
  /**
   * 云电脑运营后台的 token（SIGLA-2207，Worker secret）：录入 = `POST /internal/computer-admin/:ownerId` 可用（按所有者
   * 封禁 / 解封），没录 = 404。staging 与生产都可录（封禁是在生产处置滥用）。
   */
  readonly COMPUTER_ADMIN_TOKEN?: string;
  /**
   * 云电脑内存替身的桥（SIGLA-2196）：🔒 只在 vitest 配置的 miniflare bindings 里出现（接 `@sigla/bot/testing` 的替身），部署 /
   * 本地配置永不出现（wranglerConfig 单测守）。有它时 `BotComputer` 不碰 `ctx.container`。
   */
  readonly COMPUTER_MACHINE?: Fetcher;
  /**
   * 删旧 snapshot 镜像仓库 tag 的凭据（SIGLA-2199，Worker secret）：`<accountId>:<apiToken>`，token 需 Containers 写权限。没录 =
   * 旧 snapshot 不删（只留痕），靠平台 30 天 TTL 过期。
   */
  readonly COMPUTER_REGISTRY_TOKEN?: string;
  readonly FEISHU_REDLINE_SECRET?: string;
  /**
   * nightly eval（SIGLA-2017）：Workflow 绑定与它专用的 DeepSeek key（Worker secret）都只在 staging 部署配置里，生产与本地没有。
   * `wrangler types` 读本地配置看不见，在这里手写、可选。
   */
  readonly NIGHTLY_EVAL?: Workflow<NightlyEvalParams>;
  readonly BOT_EVAL_DEEPSEEK_API_KEY?: string;
  /** nightly 召回段的 eval 专用 DO（SIGLA-2021）：同样只在 staging 绑定。 */
  readonly RECALL_EVAL?: DurableObjectNamespace<RecallEvalIndex>;
  /**
   * Google OAuth app（SIGLA-2391，ADR-0289 §10）：client id 是部署期 var，client secret 是 Worker secret（`wrangler secret put`）。
   * 缺任一（空串）= Google connector 在本环境不可用。client id 三环境都声明（mainnet / local 留空），testnet 已录。
   */
  readonly GOOGLE_OAUTH_CLIENT_ID: string;
  readonly GOOGLE_OAUTH_CLIENT_SECRET?: string;
  /** 只在 `SIGLA_ENV = local` 认：指向本机 Google 替身（`scripts/fake-google.mjs`）的回环 origin，部署环境带了即按未配置处理。 */
  readonly GOOGLE_OAUTH_BASE_URL?: string;
  /**
   * Google Picker（SIGLA-2401）：浏览器 API key（按 referrer 限定到 bot 域名，不是 secret）与 Cloud 项目号（`setAppId`，`drive.file` 下
   * 选中即授权给这个 app）。部署期 var；缺任一 = Google Drive 在本环境不可用（Calendar 不受影响）。
   */
  readonly GOOGLE_PICKER_API_KEY: string;
  readonly GOOGLE_CLOUD_PROJECT_NUMBER: string;
  /**
   * Notion 远端 MCP（SIGLA-2399）：不需要预注册的 OAuth app（CIMD / DCR）。生产（`SIGLA_ENV = production`）缺省不开放，设 `"1"` 才开
   *（staging 真连核对冻结哈希之后，见 `notionOverlay.ts`）；其余环境缺省开放。
   */
  readonly NOTION_MCP_ENABLED?: string;
  /** 只在 `SIGLA_ENV = local` 认：指向本机 Notion 替身（`scripts/fake-notion.mjs`）的回环 origin，部署环境带了即按未配置处理。 */
  readonly NOTION_MCP_BASE_URL?: string;
  /**
   * 只在 `SIGLA_ENV = local` 认（SIGLA-2405）：所有者自加 MCP 的本机替身 server 的回环 origin（`http://127.0.0.1:<port>`，
   * `scripts/fake-mcp.mjs`）。部署环境带了即忽略（记一条日志），自加 MCP 的 URL 照常只收 https 公网域名。
   */
  readonly CUSTOM_MCP_DEV_LOOPBACK_ORIGIN?: string;
  /**
   * Telegram 平台 bot（SIGLA-2400 / SIGLA-2382）：token 与 webhook secret token 是 Worker secret，用户名是部署期 var。缺任一 =
   * Telegram connector 在本环境不可用、webhook 一律拒。
   */
  readonly TELEGRAM_BOT_TOKEN?: string;
  readonly TELEGRAM_WEBHOOK_SECRET?: string;
  /** 只在 `SIGLA_ENV = local` 认：指向本机 Telegram 替身（`scripts/fake-telegram.mjs`）的回环 origin，部署环境带了即按未配置处理。 */
  readonly TELEGRAM_API_BASE_URL?: string;
  /**
   * Routine 入站 webhook 的 MAC key 环（SIGLA-2439，ADR-0305 §3，Worker secret；对外 origin `WEBHOOK_PUBLIC_ORIGIN` 是部署期 var）。
   * 没录 = 谁都过不了 MAC（入口恒 404）、生成地址回 503。
   */
  readonly ROUTINE_WEBHOOK_MAC_KEYS?: string;
  /** 发布序号：发布管线以 `--var SIGLA_RELEASE` 注入、不在 wrangler 配置里（ADR-0318 §4.2），经 `/version` 对外。 */
  readonly SIGLA_RELEASE?: string;
  /** 上一次成功发布的序号（发布管线 `--var SIGLA_PREV_RELEASE` 注入）：web 的最低版本线（ADR-0319 §6，SIG-81）。 */
  readonly SIGLA_PREV_RELEASE?: string;

  /** `version_metadata` 绑定（只在部署配置 wrangler.jsonc 声明）：`/version` 回 `id` 供发布管线确认上线。 */
  readonly CF_VERSION_METADATA?: { readonly id: string };
}
