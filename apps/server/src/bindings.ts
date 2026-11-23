/** Worker 运行时绑定与请求作用域变量的类型面（ADR-0083 D1）。 */
import type { SessionRevokeRpcContract } from "@sigla/bot/contract";
import type { RpcContract } from "@sigla/contract-kit";
import type { OperatorActor } from "@sigla/users/server";

import type { SocialMetricsSink } from "./platform/socialMetrics";

/**
 * Workers Rate Limiting binding 的最小形状（`wrangler.jsonc` 的 `ratelimits`）。
 * https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/
 */
export interface RateLimitBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface Env extends Partial<NotificationWorkerBindings> {
  readonly USER_DB?: D1Database;
  /** 用户头像 R2 桶（SIGLA-1935）。未绑定时头像上传回 503（fail closed）。 */
  readonly USER_MEDIA?: R2Bucket;
  /** 私信图片 R2 桶（SIGLA-2144）：私有、无自定义域，只经 Worker 校验成员后读取。 */
  readonly DM_MEDIA?: R2Bucket;
  /**
   * 群对象私有 R2 桶（SIGLA-2294，PRD §E）：一桶三前缀——`group-media/`（图片）、`group-archive/`（归档段）、
   * `group-evidence/`（举报证据副本）。无自定义域：公开群图片经 Worker 验签读，私密群经群 DO 校验后读。
   */
  readonly SOCIAL_GROUP_BUCKET?: R2Bucket;
  /** Image Transformations binding（SIGLA-2144）：吃私有 R2 字节出缩略图，不暴露原图 URL。 */
  readonly IMAGES?: ImagesBinding;
  /** 头像公开读的 origin（R2 自定义域；本地为 Worker 读路由）。上传头像 URL = `<origin>/<key>`。 */
  readonly MEDIA_PUBLIC_ORIGIN?: string;
  /** 社交库（ADR-0235）。远端未建库前不绑定，社交接口应回 503（fail closed）。 */
  readonly SOCIAL_DB?: D1Database;
  /** 私信运营指标（Analytics Engine，ADR-0252 §20）。本地 / 单测不绑，静默不写。 */
  readonly SOCIAL_METRICS?: SocialMetricsSink;
  /**
   * 运营台主机名（ADR-0283 §2，SIGLA-2310）：`/api/ops/v1/*` 只在这个主机名上存在，其余主机（公共 API）一律 404。
   * 未配置 = 处处 404（fail closed）。
   */
  readonly OPS_HOSTNAME?: string;
  /**
   * 运营台自建登录的 TOTP secret 加密密钥（ADR-0369 §5，`wrangler secret`）：base64 的 32 字节。
   * 未配置 / 解码不是 32 字节 = TOTP 相关端点 503（fail closed）。
   */
  readonly OPS_CREDENTIAL_KEY?: string;
  /** Turnstile 服务端 secret（ADR-0369 §8）：`otp/start` 校验用；未配置 = 503。本地可配测试 secret。 */
  readonly TURNSTILE_SECRET?: string;
  /** Resend API key（ADR-0369 §7）：非 local 环境未配置 = `otp/start` 503（fail closed）。 */
  readonly RESEND_API_KEY?: string;
  /** Resend 的 From（如 `Sigla Ops <ops@sigla.pro>`）；配置 `RESEND_API_KEY` 时必填。 */
  readonly OPS_MAIL_FROM?: string;
  /**
   * 群分片连接票据的 HMAC 密钥（ADR-0279 §3，SIGLA-2289）：`wrangler secret put`；本地在 `wrangler.local.jsonc` vars。
   * 未配置时领票与连分片一律 503（fail closed）。
   */
  readonly SOCIAL_GROUP_TICKET_SECRET?: string;
  /**
   * Sentry 内部集成的 client secret（SIG-60）：`POST /api/ops/v1/alerts/sentry` 用它验 `Sentry-Hook-Signature`。
   * `wrangler secret put`；未配置时中继回 503（fail closed）。
   */
  readonly SENTRY_WEBHOOK_SECRET?: string;
  /**
   * Sentry 告警转发的飞书运营群机器人（SIG-60，与 bot 红线告警同名同群）：webhook URL 与可选的签名校验 secret。
   * 未配置时中继只写结构化日志。
   */
  readonly FEISHU_REDLINE_WEBHOOK?: string;
  readonly FEISHU_REDLINE_SECRET?: string;
  /** 新举报通知团队的 webhook（飞书自定义机器人同形）；未配置时只写结构化日志。 */
  readonly SOCIAL_REPORT_WEBHOOK?: string;
  /**
   * CSAM 扫描服务（SIGLA-2147）：`POST <url>`，Bearer `<token>`，body = 图片字节，回 `{ verdict: 'clean' | 'match' }`。
   * 生产未配置时上传 fail closed；staging / local 未配置时放行（便于 QA，且不把测试图发给第三方）。
   */
  readonly CSAM_SCANNER_URL?: string;
  readonly CSAM_SCANNER_TOKEN?: string;
  /** 计费库（ADR-0236）。远端未建库前不绑定，计费接口应回 503（fail closed）。 */
  readonly BILLING_DB?: D1Database;
  /** 加密预付收款的 HL 网络（`testnet` / `mainnet`，ADR-0236 修订 2026-11-03）。与收款地址同时配置才开通道。 */
  readonly BILLING_CRYPTO_NETWORK?: string;
  /** 加密预付收款地址（HL L1，小写 hex）。未配置 = 下单接口 503、cron 不拉账本（fail closed）。 */
  readonly BILLING_CRYPTO_PAY_TO?: string;
  /** HL REST 根（撤销中继提交 `/exchange`、轮询 `/info`）；按 env 指向 testnet / mainnet。 */
  readonly HYPERLIQUID_API_URL?: string;
  readonly USER_AUTH_ORIGIN?: string;
  readonly USER_AUTH_CHAIN_ID?: string;
  readonly USER_LIMIT_5?: RateLimitBinding;
  readonly USER_LIMIT_10?: RateLimitBinding;
  readonly USER_LIMIT_30?: RateLimitBinding;
  readonly USER_LIMIT_60?: RateLimitBinding;
  readonly USER_LIMIT_120?: RateLimitBinding;
  /** Sentry `sigla-server` 项目 DSN（ADR-0317，`wrangler secret`）。缺失 = 不初始化 SDK。 */
  readonly SENTRY_DSN?: string;
  /** Expo Push enhanced security access token，仅服务端 secret。 */
  readonly EXPO_ACCESS_TOKEN?: string;
  /** Builder API key 三元组 —— `wrangler secret`，不进 bundle。 */
  readonly POLY_BUILDER_API_KEY?: string;
  readonly POLY_BUILDER_SECRET?: string;
  readonly POLY_BUILDER_PASSPHRASE?: string;
  /**
   * `/api/builder/v1/sign` 按调用方（`user:<user_id>`）计的限流（CF Rate Limiting binding，跨 isolate 一致）。
   * 缺失（本地 dev / 单测未注入）时退回 per-isolate 内存限流，生产两个 Worker 都必须声明。
   */
  readonly BUILDER_SIGN_LIMITER?: RateLimitBinding;
  /**
   * 部署环境（`local` / `staging` / `production`），决定凭据面的浏览器来源白名单（`@sigla/cors-policy`，ADR-0222）。
   * 缺失或非法时浏览器跨源请求 fail-closed。
   */
  readonly SIGLA_ENV?: string;
  /** 发布序号（发布管线 `--var SIGLA_RELEASE` 注入，ADR-0318 §4.2）；经 `/version` 对外。 */
  readonly SIGLA_RELEASE?: string;
  /** 上一次成功发布的序号（发布管线 `--var SIGLA_PREV_RELEASE` 注入）：web 的最低版本线（ADR-0319 §6，SIG-81）。 */
  readonly SIGLA_PREV_RELEASE?: string;
  /**
   * 最低客户端版本闸取 `policy.json` 的哪一行（`testnet` / `mainnet`，ADR-0319 §6）。wrangler 各环境都配；缺 = 闸不启用（只有单测的裸 env）。
   */
  readonly CLIENT_VERSION_NETWORK?: string;
  /** `version_metadata` 绑定（只在部署配置 wrangler.jsonc 声明）：`/version` 回 `id` 供发布管线确认上线。 */
  readonly CF_VERSION_METADATA?: { readonly id: string };
  /**
   * CoinGecko demo API key —— **可选**（SIGLA-429 D1）：keyless 公共档优先，配了才发
   * `x-cg-demo-api-key`。故意不预先注册 secret；哪天 CF 出口 IP 被 keyless 档拒了再落。
   */
  readonly COINGECKO_API_KEY?: string;
  /**
   * apps/bot 的会话撤销推送入口（`SessionRevokeRpc` 命名入口，SIGLA-1906，ADR-0310）。未绑（如本地没起 bot）= 跳过并记日志，
   * 撤销本身照常成功；bot 侧每条消息的兜底复验收口。
   */
  readonly BOT_SESSIONS?: RpcContract<SessionRevokeRpcContract>;
}

export interface ServerVariables {
  /** 本请求的时钟（epoch 毫秒），由 composition root 注入。 */
  nowMs: number;
  /** 本请求的 trace id（32 hex，ADR-0317 §4）：同时是响应头 `X-Request-Id` 与 500 体的 `requestId`。 */
  requestId: string;
  /** Builder 会话门校验通过后写入的限流键：`user:<user_id>`（users 会话）。 */
  builderCallerId?: string;
  /** 运营台鉴权门（`middleware/opsAccess.ts`）验过 `__Host-sigla_ops` 会话并查过目录后写入的调用方。 */
  operator?: OperatorActor;
}

export interface ServerEnv {
  Bindings: Env;
  Variables: ServerVariables;
}
