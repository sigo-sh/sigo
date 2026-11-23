import type { DesktopNotificationRequest } from "@sigla/desktop-bridge";

/** 系统通知文案上限：成交 / 强平只有一行标题一行正文，超长 = 渲染层出错或被注入，截断而不是整条丢。 */
const MAX_TITLE_LENGTH = 128;
const MAX_BODY_LENGTH = 512;
const MAX_ROUTE_LENGTH = 512;
/** 通知 id：不透明 ID（私信会话 ID `dm_…`），只许字母数字与 `_:-`。 */
const NOTIFICATION_ID = /^[A-Za-z0-9_:-]{1,128}$/;

/**
 * App 内路由：单个 `/` 开头的绝对路径（`/trade/ETH`、`/trade/xyz:TSLA`、`/trade/PURR/USDC`）。
 * 挡 `//host`（协议相对 URL）、反斜杠与空白 / 控制字符——route 原样回传渲染层，只许落在本 origin 内。
 */
const APP_ROUTE = /^\/(?![/\\])[^\s\\]*$/;

/** 渲染层发来的 show 请求 → 校验后的请求；形状不对返回 `null`（单向 send，静默丢弃）。 */
export function parseNotificationRequest(raw: unknown): DesktopNotificationRequest | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { title, body, route, id, silent } = raw as Record<string, unknown>;
  if (typeof title !== "string" || title.trim() === "") return null;
  if (typeof body !== "string") return null;
  if (typeof route !== "string" || route.length > MAX_ROUTE_LENGTH || !APP_ROUTE.test(route))
    return null;
  if (id !== undefined && parseNotificationId(id) === null) return null;
  if (silent !== undefined && typeof silent !== "boolean") return null;
  return {
    title: title.slice(0, MAX_TITLE_LENGTH),
    body: body.slice(0, MAX_BODY_LENGTH),
    route,
    ...(typeof id === "string" ? { id } : {}),
    ...(typeof silent === "boolean" ? { silent } : {}),
  };
}

/** 渲染层发来的通知 id（撤销用）；形状不对返回 `null`。 */
export function parseNotificationId(raw: unknown): string | null {
  return typeof raw === "string" && NOTIFICATION_ID.test(raw) ? raw : null;
}

/** 渲染层发来的角标数：非负整数，封顶 9999；形状不对返回 `null`。 */
export function parseBadgeCount(raw: unknown): number | null {
  return typeof raw === "number" && Number.isSafeInteger(raw) && raw >= 0
    ? Math.min(raw, 9999)
    : null;
}

/**
 * 只在窗口失焦时弹（ADR-0210 §6）：聚焦时用户正看着 App，交易页自有 toast / 提示音。
 * 最小化或藏到后台的窗口不算聚焦。
 */
export function shouldShowNotification(window: {
  isFocused: () => boolean;
  isMinimized: () => boolean;
  isVisible: () => boolean;
}): boolean {
  return !window.isFocused() || window.isMinimized() || !window.isVisible();
}
