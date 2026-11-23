import type { LedgerTransfer } from "../../domain/allowanceGrant";

/**
 * 读 master 的 HL 非 funding 账本首页（`userNonFundingLedgerUpdates`，`startTime: 0`），解码成入金判据要的三个字段。
 * 文档：「Non-funding ledger updates include deposits, transfers, and withdrawals.」
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals
 * 文档没列 delta 类型与分页；单页 ≤ 2000 条、从 startTime 起升序（SIGLA-1943 spike），判「有过」只看首页。
 * 读失败抛错：调用方当「这次判不了」，不当「没入金」落结论。读不懂的单行（没有 `delta.type`）跳过——判据本就只认白名单类型，
 * 一行怪数据不该让整次判定失败。
 * 带超时：判定在所有者 DO 的对话路径上，HL 慢了宁可这次判不了。
 */
const HL_TIMEOUT_MS = 3_000;

export async function fetchHlDepositLedger(
  apiUrl: string,
  master: string,
  fetcher: typeof fetch = fetch,
): Promise<readonly LedgerTransfer[]> {
  const response = await fetcher(`${apiUrl}/info`, {
    method: "POST",
    signal: AbortSignal.timeout(HL_TIMEOUT_MS),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "userNonFundingLedgerUpdates",
      user: master.toLowerCase(),
      startTime: 0,
    }),
  });
  if (!response.ok) throw new Error(`hl userNonFundingLedgerUpdates ${response.status}`);
  const body: unknown = await response.json();
  if (!Array.isArray(body)) throw new Error("hl userNonFundingLedgerUpdates: unexpected shape");
  return body.flatMap(decodeRow);
}

function decodeRow(item: unknown): LedgerTransfer[] {
  const delta = (item as { delta?: unknown } | null)?.delta as
    { type?: unknown; user?: unknown; destination?: unknown } | undefined;
  if (typeof delta?.type !== "string") return [];
  return [
    {
      type: delta.type,
      user: lowerAddress(delta.user),
      destination: lowerAddress(delta.destination),
    },
  ];
}

function lowerAddress(value: unknown): string | null {
  return typeof value === "string" ? value.toLowerCase() : null;
}
