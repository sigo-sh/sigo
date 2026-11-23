import type { HlTradingPort } from "../../application/standing/socialStanding";

/**
 * 「该 HL 账户有过成交」的只读判定（SIGLA-2138，ADR-0252 §4 / ADR-0282 §3）：HL info `userFills` 是公开只读事实，
 * 返回该地址最近（至多 2000 条）的成交；空数组 = 一笔都没有。官方语义见
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint（`userFills`）。
 *
 * 读失败照常抛出：由社交身份用例（`createSocialStanding`）记成「未知」，放权门槛按未成交算（fail closed），
 * 运营台如实显示未知——不把「读不到」当成「成交过」。
 */
export async function hasTradedOnHyperliquid(
  apiUrl: string,
  address: string,
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  const response = await fetcher(`${apiUrl}/info`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "userFills", user: address }),
  });
  if (!response.ok) throw new Error(`hl userFills ${response.status}`);
  const body: unknown = await response.json();
  if (!Array.isArray(body)) throw new Error("hl userFills: unexpected shape");
  return body.length > 0;
}

/** 社交身份的 HL 成交读端 adapter（`createSocialStanding` 的 `trading` 端口）。 */
export function createHlTradingHistory(
  apiUrl: string,
  fetcher: typeof fetch = fetch,
): HlTradingPort {
  return { hasTraded: (address) => hasTradedOnHyperliquid(apiUrl, address, fetcher) };
}
