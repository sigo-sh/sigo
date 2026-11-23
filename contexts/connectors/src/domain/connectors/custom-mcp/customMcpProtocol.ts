import type {
  CustomMcpAuth,
  CustomMcpLevel,
  CustomMcpStatus,
  CustomMcpUrlError,
} from "./customMcp";

// 自加 MCP 添加 / 复核页的线上形状（SIGLA-2405，ADR-0293 §3 / §4，ADR-0295 §6）。零运行时依赖：两壳经 `.` 门解码与渲染。
// - `POST /connections/mcp/probe` 探测（`initialize` + `tools/list`）→ 复核行 + 快照哈希，不落库；
// - `POST /connections/mcp` 保存即冻结（服务端再探测一次，快照哈希须与复核时一致）；
// - `GET /connections/:id/mcp` 复核页（已保存的）· `PATCH` 改叠加层 / 备注（不重新冻结）；
// - `POST /connections/:id/mcp/refresh` 刷新 = 重新探测出 diff · `PUT /connections/:id/mcp` 确认 diff 后重新冻结；
// - `PUT /connections/mcp/keep` 降档后选保留哪几个。

/** 复核页一行（与服务端 `ReviewedMcpTool` 同构，去掉冻结哈希）。 */
export interface CustomMcpToolView {
  readonly remoteName: string;
  readonly name: string;
  /** server 写的，按 untrusted 纯文本原样显示（不渲染 markdown 链接与图片），标「From the server, unverified」。 */
  readonly description: string;
  readonly inputSchema: Readonly<Record<string, unknown>>;
  /** 「Server says read-only」。 */
  readonly readOnlyHint: boolean;
  /** 有 URL 类参数：下调成只读时提示参数闸风险。 */
  readonly urlParams: boolean;
  /** 疑似动钱：级别锁在 Send。 */
  readonly moneyLocked: boolean;
  /** 定义超过约 2k token：不可启用。 */
  readonly oversized: boolean;
  readonly enabled: boolean;
  readonly level: CustomMcpLevel;
  /** diff 复核（刷新）里才有：新增 / 改过 / 没变。 */
  readonly change?: "new" | "changed" | "unchanged";
}

export interface CustomMcpProbeRequest {
  readonly url: string;
  readonly auth: CustomMcpAuth;
  /** 仅 `api_key`：`Authorization` 或 `X-…`。 */
  readonly header?: string | undefined;
  readonly key?: string | undefined;
  /**
   * 仅 `oauth2`（SIGLA-2406）：授权草稿与本端拿到的完成码（ADR-0302）。授权先于探测——草稿里暂存着密封的 URL 与 token，`url` 须与发起
   * 授权时的一致。
   */
  readonly draftId?: string | undefined;
  readonly completionCode?: string | undefined;
}

/**
 * `POST /connections/mcp/authorize { url, client }` → `{ draftId, authorizeUrl }`（SIGLA-2406，ADR-0293 §2）：新加 OAuth server 先发现
 * 授权服务器（RFC 9728 → RFC 8414）、建授权草稿，之后交接同官方目录 connector（ADR-0295 §5 / ADR-0302）。
 */
export interface CustomMcpAuthorizeRequest {
  readonly url: string;
  readonly client: "web" | "mobile" | "desktop";
}

export interface CustomMcpProbeView {
  readonly origin: string;
  /** 仅 `oauth2`：授权服务器的 origin（复核页显示「Sign-in by …」，冻结进快照，ADR-0293 §4）。 */
  readonly authOrigin: string | null;
  readonly suggestedSlug: string;
  readonly snapshotHash: string;
  readonly tools: readonly CustomMcpToolView[];
  /** 每 server 启用 tool 上限（KV，缺省 40）。 */
  readonly maxEnabledTools: number;
}

export type CustomMcpToolSettings = Readonly<
  Record<
    string,
    { readonly enabled?: boolean | undefined; readonly level?: CustomMcpLevel | undefined }
  >
>;

export interface CustomMcpSaveRequest extends CustomMcpProbeRequest {
  readonly slug: string;
  readonly ownerNote: string;
  readonly snapshotHash: string;
  readonly tools: CustomMcpToolSettings;
}

/** 已保存的 server（复核页 / 连接详情）。 */
export interface CustomMcpServerView {
  readonly connectionId: string;
  readonly slug: string;
  readonly origin: string;
  readonly auth: CustomMcpAuth;
  /** 仅 `oauth2`：冻结的授权服务器 origin。 */
  readonly authOrigin: string | null;
  /**
   * 重新授权时发现授权服务器换了（ADR-0293 §4）：新的 origin。复核确认前该 server 的 tool 一律不可用（`mcp_tool_changed`），确认 diff
   * 后它成为冻结值。
   */
  readonly pendingAuthOrigin: string | null;
  readonly ownerNote: string;
  readonly status: CustomMcpStatus;
  /** 超出档位停用中（ADR-0298 §5）。 */
  readonly planLimited: boolean;
  readonly maxEnabledTools: number;
  readonly tools: readonly CustomMcpToolView[];
}

/** diff 复核：刷新出的新快照（New 默认关、Changed 级别重置为 Send），`removed` 是将被移除的原名。 */
export interface CustomMcpRefreshView {
  readonly snapshotHash: string;
  /** 授权服务器换了（重新授权时发现）：确认 diff 即接受新的。没换为 null。 */
  readonly authOriginChange: { readonly from: string | null; readonly to: string } | null;
  readonly tools: readonly CustomMcpToolView[];
  readonly removed: readonly { readonly remoteName: string; readonly name: string }[];
  readonly maxEnabledTools: number;
}

export interface CustomMcpOverlayRequest {
  readonly ownerNote?: string | undefined;
  readonly tools: CustomMcpToolSettings;
}

export interface CustomMcpRefreezeRequest {
  readonly snapshotHash: string;
  readonly tools: CustomMcpToolSettings;
}

/** 「连接」页的一个自加 server（列表 / 降档选保留）。 */
export interface CustomMcpServerSummaryView {
  readonly connectionId: string;
  readonly slug: string;
  readonly origin: string;
  readonly status: CustomMcpStatus;
  /** 超出档位停用中（ADR-0298 §5）。 */
  readonly planLimited: boolean;
  /** 所有者选了保留。 */
  readonly keep: boolean;
  readonly createdAt: string;
}

/** `GET /connections/mcp`：「Custom MCP server · 2 of 10」与降档提示。 */
export interface CustomMcpServersView {
  /** 未删除的自加 server 数。 */
  readonly used: number;
  /** 本档上限；null = 不限。 */
  readonly max: number | null;
  readonly servers: readonly CustomMcpServerSummaryView[];
}

/**
 * 失败码（400 / 409 的 `error`）：
 * - URL：`CustomMcpUrlError`；`invalid_auth` header 名 / key 不合规；
 * - `unreachable` 连不上或不是 MCP server（不保存）；`no_tools` server 没有 tool；
 * - `plan_limit` 本档的 server 数已满（带 `max`，壳出升级引导）；
 * - `invalid_slug` / `slug_taken` / `invalid_note`；
 * - `snapshot_changed` 复核到保存之间 server 的清单变了（重新复核）；
 * - `authorization_required`（`oauth2`）授权草稿不在 / 过期 / 完成码不对 / URL 与发起授权时不同（重新授权）；
 * - `auth_server_invalid`（`oauth2`）server 没给可用的授权服务器（发现失败、授权服务器 URL 不合规、不支持 PKCE S256）；
 * - `unknown_tool` / `money_locked` / `oversized` / `too_many_enabled` 叠加层不合规。
 */
export type CustomMcpFailure =
  | CustomMcpUrlError
  | "invalid_auth"
  | "unreachable"
  | "no_tools"
  | "plan_limit"
  | "invalid_slug"
  | "slug_taken"
  | "invalid_note"
  | "snapshot_changed"
  | "authorization_required"
  | "auth_server_invalid"
  | "unknown_tool"
  | "money_locked"
  | "oversized"
  | "too_many_enabled"
  | "not_found";

export const CUSTOM_MCP_FAILURES: readonly CustomMcpFailure[] = [
  "invalid_url",
  "not_https",
  "port_not_allowed",
  "credentials_in_url",
  "fragment_not_allowed",
  "host_not_allowed",
  "too_long",
  "invalid_auth",
  "unreachable",
  "no_tools",
  "plan_limit",
  "invalid_slug",
  "slug_taken",
  "invalid_note",
  "snapshot_changed",
  "authorization_required",
  "auth_server_invalid",
  "unknown_tool",
  "money_locked",
  "oversized",
  "too_many_enabled",
  "not_found",
];
