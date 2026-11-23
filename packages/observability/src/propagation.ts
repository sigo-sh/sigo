/**
 * 客户端（web / 桌面渲染层 / mobile）共用的 trace 传播目标与用户绑定（ADR-0317 §3 / §4）。纯 TS、无 SDK 依赖，
 * 各壳的 `platform/observability/sentry.ts` 只把壳自己的 origin 表与 SDK 的 `setSentryUser` 传进来。
 */

/**
 * API 主机上**匿名、走边缘缓存的公开读端**路径前缀（ADR-0084 D5）：`apps/server` 的 CORS 门按它给 ACAO `*`，客户端按它
 * **不加** trace 头——带 `sentry-trace` / `baggage` 的跨源 GET 不再是简单请求，每次多一趟预检（SIG-45 review #5）。
 * 新公开读面进这一个列表，两边同时生效。
 */
export const PUBLIC_READ_PATH_PREFIXES: readonly string[] = [
  "/api/prediction/v1/",
  "/api/market/v1/",
  "/api/user/v1/users/",
];

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * `tracePropagationTargets`：只放自家 api / bot / strategy 的 **origin 精确前缀**，并排除公开读端路径。
 * SDK 对字符串目标按「URL 包含该串」匹配，故一律转成锚定正则，避免别的主机碰巧含这段子串。
 * HL / Polymarket / 第三方永不入列：给它们的请求加头会触发预检被拒。非法 origin 不入列（宁可少传 trace，也不放宽匹配）。
 */
export function firstPartyTracePropagationTargets(
  origins: readonly (string | undefined)[],
): RegExp[] {
  const unique = new Set<string>();
  for (const value of origins) {
    if (!value) continue;
    try {
      unique.add(new URL(value).origin);
    } catch {
      // 非法 origin 不入列
    }
  }
  const excluded = PUBLIC_READ_PATH_PREFIXES.map(escapeRegExp).join("|");
  return [...unique].map((origin) => new RegExp(`^${escapeRegExp(origin)}(?!${excluded})(?:/|$)`));
}

/** users 会话快照的最小形状（web `webUserSession.session` / mobile `mobileUserSession`）。 */
export interface SentryUserIdSource {
  snapshot(): { readonly userId: string | null };
  subscribe(listener: () => void): () => void;
}

/**
 * 登录后 `setUser({ id: hashUserId(user_id) })`、登出清空（ADR-0317 §3）；`setSentryUser` 由运行时门给（`/browser` /
 * `/react-native`，内部做哈希）。同值不重复设。返回退订函数。
 */
export function bindSentryUser(
  session: SentryUserIdSource,
  setSentryUser: (userId: string | null) => void,
): () => void {
  let current: string | null | undefined;
  const sync = () => {
    const userId = session.snapshot().userId;
    if (userId === current) return;
    current = userId;
    setSentryUser(userId);
  };
  sync();
  return session.subscribe(sync);
}
