// 连接草稿（ADR-0289 §4 / ADR-0295 §5 §6，SIGLA-2391）：所有者点 Connect 时在所有者 DO 里建一条，存 PKCE verifier、一次性 nonce、
// 发起端与 bot 勾选；回调成功时由 DO 按勾选落授予，所以授权中途页面被关、App 被杀，回来时授予也是对的。零运行时依赖，经 `.` 门给
// 两壳解码。

import { appDeepLinkSchemeOf, type AppNetwork } from "@sigla/shared-kernel/app-scheme";

/** 发起授权的端：决定回调结束后跳到哪里（ADR-0295 §5，存在加密 `state` 里，不看 URL 参数）。 */
export const CONNECT_CLIENTS = ["web", "mobile", "desktop"] as const;
export type ConnectClient = (typeof CONNECT_CLIENTS)[number];

const APP_CONNECT_RETURN_PATH = "connections/done";

/**
 * App 端（mobile / 桌面）授权结束的回跳地址 `<scheme>://connections/done`（ADR-0295 §5，ADR-0303 §3）：
 * - mobile：共用回调 302 到这里，`openAuthSessionAsync` 截住它即关会话；
 * - 桌面：系统浏览器里的「已完成」页尝试打开它，main 只把窗口带到前台、把完成码交给渲染层。
 *
 * scheme 按网络取（`sigla` / `sigla-testnet`，桌面与 mobile 同一张表）：bot 按自己的部署网络拼，mobile 按自己的构建网络截——两网 App
 * 同装一台设备时，testnet 的回跳不会落进 mainnet App。除新账号待确认时的完成码 `?c=`（ADR-0302）外不带任何连接信息（结果从草稿状态
 * 得知）。
 */
export function appConnectReturnUrl(
  network: AppNetwork,
  completionCode: string | null = null,
): string {
  const base = `${appDeepLinkSchemeOf(network)}://${APP_CONNECT_RETURN_PATH}`;
  return completionCode === null ? base : `${base}?${CONNECT_COMPLETION_PARAM}=${completionCode}`;
}

/** 草稿 10 分钟未完成即作废（ADR-0289 §4 第 5 步），与加密 `state` 的有效期同长。 */
export const CONNECTION_DRAFT_TTL_MS = 10 * 60 * 1000;

/**
 * - `pending`：等回调；过了有效期读出来即 `expired`；
 * - `confirming`：回调成功、换到了 token，但这是一个**新的**外部账号——凭据先密封暂存在草稿里，等发起端出示完成码并确认账号与
 *   别名（ADR-0302）才落连接与授予；
 * - `active`：连接已落（`connectionId`）。同一外部账号再授权（重新授权）回调即落，不经 `confirming`；
 * - `failed`：所有者在授权页拒绝、换 token / 读账号失败、重新授权换了别的账号、或已到连接数上限。
 */
export const CONNECTION_DRAFT_STATUSES = [
  "pending",
  "confirming",
  "active",
  "failed",
  "expired",
] as const;
export type ConnectionDraftStatus = (typeof CONNECTION_DRAFT_STATUSES)[number];

/**
 * 失败原因，不带上游原文：`denied` 所有者在授权页取消；`account_mismatch` 重新授权某个连接时登录了另一个账号；`limit` 该 connector
 * 已有 {@link MAX_CONNECTIONS_PER_CONNECTOR} 个连接；`account_taken` 这个外部账号已绑给别的 Sigla 账号（Telegram 1:1，ADR-0306 §3，
 * SIGLA-2475）；其余 `error`。
 */
export const CONNECTION_DRAFT_FAILURES = [
  "denied",
  "error",
  "account_mismatch",
  "limit",
  "account_taken",
] as const;
export type ConnectionDraftFailure = (typeof CONNECTION_DRAFT_FAILURES)[number];

/** 同一 connector 的连接数上限缺省值（ADR-0294 §8；KV `connectors.maxConnectionsPerConnector` 可调）。 */
export const MAX_CONNECTIONS_PER_CONNECTOR = 5;

/**
 * 完成码（ADR-0302）：回调把新账号的草稿停在 `confirming` 时现生成，只经**发起端自己的通道**送回（web 同浏览器的 BroadcastChannel、
 * mobile 认证会话截住的 `<scheme>://` 回跳、桌面 App 的深链），所有者 DO 只存哈希。确认（以及查看待确认的账号）必须出示它：别人用自己
 * 的账号发起授权、把授权链接发给受害者，受害者同意后完成码落在受害者那一端，发起者拿不到，草稿只会过期。32 字节 base64url。
 */
export const CONNECTION_COMPLETION_CODE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** `GET /connections/drafts/:draftId` 的线上形状。 */
export interface ConnectionDraftView {
  readonly draftId: string;
  readonly connectorId: string;
  readonly status: ConnectionDraftStatus;
  /** 仅 `active`。 */
  readonly connectionId: string | null;
  /** 仅 `active`：同一外部账号再授权，写回了已有连接（ADR-0289 §9），授予与别名不变。 */
  readonly reconnected: boolean;
  /** 仅 `failed`。 */
  readonly failure: ConnectionDraftFailure | null;
  /**
   * 外部账号（邮箱）：`active` 恒带；`confirming` 只在出示了完成码的读（`POST …/review`）里带，轮询看不到——不让发起者在拿不到完成码
   * 时读出别人的邮箱。
   */
  readonly externalAccount: string | null;
  /** 别名：`active` 为连接别名；`confirming`（带完成码）为预填的默认别名（ADR-0295 §5 第 4 步）。 */
  readonly alias: string | null;
}

export const CONNECT_METHODS = ["oauth", "link"] as const;
export type ConnectMethod = (typeof CONNECT_METHODS)[number];

/**
 * `POST /connections/:connectorId/link` 的回执（ADR-0295 §7，SIGLA-2400）：绑定链接（一次性 nonce，10 分钟）。有人在 Telegram 里点
 * Start，平台 bot 收到 `/start`：已绑过的同一个 chat 即写回；新 chat 草稿停在 `confirming`，发起端带完成码看到 Telegram 账号名、
 * 所有者确认后才落连接（SIGLA-2380 review 第 1 条：链接 / 二维码外泄时，别人的 chat 不能不经所有者确认挂上来）。
 */
export interface LinkConnectionView {
  readonly draftId: string;
  readonly linkUrl: string;
  readonly expiresAt: string;
  /**
   * 完成码（ADR-0302 同形）：只在这份发起端回执里出现、所有者 DO 只存哈希。链接本身外泄不带它，所以拿到链接的人看不到、也确认不了
   * 待确认的账号。
   */
  readonly completionCode: string;
}

/** `POST /connections/:connectorId/authorize` 的回执。 */
export interface AuthorizeConnectionView {
  readonly draftId: string;
  readonly authorizeUrl: string;
}

/**
 * 「连接」页的 connector 目录（ADR-0295 §3）：本环境已配好 OAuth app 的官方目录 connector。没连过的进 Add 段；连过的在 Connected
 * 组末尾给「Add another account」，`connected` 到 `limit` 即禁用。
 */
export interface ConnectorCatalogEntryView {
  readonly connectorId: string;
  /** connector 品牌名（`Google Calendar`），不进 i18n。 */
  readonly title: string;
  /** 授权页的提供方名（`Google`）：「Continue to Google」。 */
  readonly provider: string;
  /**
   * 怎么连（ADR-0295 §5 / §7）：`oauth` 授权码交接（弹窗 / 认证会话 / 系统浏览器）；`link` 账号绑定链接（Telegram：`t.me/<bot>?start=…`，
   * mobile 直接打开 Telegram，web / 桌面显示二维码与链接）。
   */
  readonly method: ConnectMethod;
  /** 所有者在这个 connector 上未断开的连接数。 */
  readonly connected: number;
  /** 连接数上限。 */
  readonly limit: number;
}

/**
 * 所有者状态推送：草稿有了结论（ADR-0295 §6）。发给所有者全部在连、会话有效的线程连接（同 `sigla_computer_status`，不分 bot）。
 * 只带草稿 id，不带结论本身：客户端据此立即重查 `GET /connections/drafts/:draftId` 与连接列表，结论只有一个来源。
 */
export const CONNECTION_DRAFT_FRAME = "sigla_connection_draft";

export interface ConnectionDraftFrame {
  readonly type: typeof CONNECTION_DRAFT_FRAME;
  readonly draftId: string;
}

export function connectionDraftFrameOf(draftId: string): ConnectionDraftFrame {
  return { type: CONNECTION_DRAFT_FRAME, draftId };
}

/** 坏形状 → null。 */
export function decodeConnectionDraftFrame(value: unknown): ConnectionDraftFrame | null {
  if (typeof value !== "object" || value === null) return null;
  const { type, draftId } = value as Record<string, unknown>;
  if (type !== CONNECTION_DRAFT_FRAME || typeof draftId !== "string" || draftId === "") return null;
  return { type: CONNECTION_DRAFT_FRAME, draftId };
}

/** 草稿此刻的状态：`pending` / `confirming` 过了有效期即 `expired`（不靠后台扫描，读时判）。 */
export function effectiveDraftStatus(
  draft: { readonly status: ConnectionDraftStatus; readonly expiresAt: string },
  now: number,
): ConnectionDraftStatus {
  return (draft.status === "pending" || draft.status === "confirming") &&
    Date.parse(draft.expiresAt) <= now
    ? "expired"
    : draft.status;
}

/** 回跳链接（{@link appConnectReturnUrl} 的 `?c=…` / web「已完成」页的 `#c=…`）里携带完成码的参数名。 */
export const CONNECT_COMPLETION_PARAM = "c";

/**
 * web「已完成」页把完成码交给发起页的同源广播频道（ADR-0302）：同一浏览器、同一 origin 才收得到——别人的浏览器里的完成页广播不到
 * 发起者那里。
 */
export const CONNECT_DONE_CHANNEL = "sigla-connect";

export interface ConnectDoneMessage {
  readonly type: "sigla_connect_done";
  /** 新账号待确认时的完成码；重新授权 / 失败时没有（发起端照常查草稿）。 */
  readonly code: string | null;
}

/** 坏形状 → null。 */
export function decodeConnectDoneMessage(value: unknown): ConnectDoneMessage | null {
  if (typeof value !== "object" || value === null) return null;
  const { type, code } = value as Record<string, unknown>;
  if (type !== "sigla_connect_done") return null;
  if (code === null) return { type, code: null };
  return typeof code === "string" && CONNECTION_COMPLETION_CODE_PATTERN.test(code)
    ? { type, code }
    : null;
}

/** 回跳链接里的完成码：形状不对或没带 → null。 */
export function completionCodeOf(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const code =
    parsed.searchParams.get(CONNECT_COMPLETION_PARAM) ??
    new URLSearchParams(parsed.hash.slice(1)).get(CONNECT_COMPLETION_PARAM);
  return code !== null && CONNECTION_COMPLETION_CODE_PATTERN.test(code) ? code : null;
}
