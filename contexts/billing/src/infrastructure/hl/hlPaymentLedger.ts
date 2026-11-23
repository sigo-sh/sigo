import { parseAmount } from "../../domain/billingRules";
import type { CryptoTransfer } from "../../domain/cryptoPrepay";

/**
 * 收款地址的 HL 非 funding 账本一页（ADR-0236 修订 决策 24）：`info {type:"userNonFundingLedgerUpdates", user, startTime}`，
 * 从 `startTime`（含）起升序；时间范围类响应每页上限 500 条，翻页用末条 `time` 作下一页 `startTime`。
 * 文档：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint（「Pagination」）·
 * 权重：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits
 *
 * 只解出「别人转进收款地址的 USDC」（变体与字段为 testnet 实测，见 docs/spikes/crypto-prepay-usdsend/FINDINGS.md）：
 * - `usdSend` → `internalTransfer`：`usdc` 是转出额，`fee` 从中扣（新地址首笔 1 USDC）⇒ 实收 = `usdc − fee`；
 * - `sendAsset` → `send`：`token === "USDC"` 且落到默认 perp（`""`）或 spot（`"spot"`）的才算，实收 = `amount − fee`。
 * 其余类型、转出、自转、读不懂的行都丢掉（不报错）：一行怪数据不该挡住整页入账。
 */
export const HL_LEDGER_PAGE_LIMIT = 500;
const HL_TIMEOUT_MS = 10_000;

export interface HlLedgerPage {
  /** 本页解出的转入（按 time 升序）。 */
  readonly transfers: readonly CryptoTransfer[];
  /** 本页原始行数（判断是否还有下一页）。 */
  readonly rowCount: number;
  /** 本页末条原始行的 time（ms）；空页为 null。 */
  readonly lastTimeMs: number | null;
}

export async function fetchHlPaymentLedgerPage(
  apiUrl: string,
  payTo: string,
  startTimeMs: number,
  fetcher: typeof fetch = fetch,
): Promise<HlLedgerPage> {
  const response = await fetcher(`${apiUrl}/info`, {
    method: "POST",
    signal: AbortSignal.timeout(HL_TIMEOUT_MS),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "userNonFundingLedgerUpdates",
      user: payTo.toLowerCase(),
      startTime: startTimeMs,
    }),
  });
  if (!response.ok) throw new Error(`hl userNonFundingLedgerUpdates ${response.status}`);
  const body: unknown = await response.json();
  if (!Array.isArray(body)) throw new Error("hl userNonFundingLedgerUpdates: unexpected shape");
  const rows = body as readonly unknown[];
  const times = rows
    .map((row) => (row as { time?: unknown } | null)?.time)
    .filter((time): time is number => typeof time === "number");
  return {
    transfers: rows
      .flatMap((row) => decodeIncomingUsdc(row, payTo.toLowerCase()))
      .sort((a, b) => (a.paidAt < b.paidAt ? -1 : a.paidAt > b.paidAt ? 1 : 0)),
    rowCount: rows.length,
    lastTimeMs: times.length === 0 ? null : Math.max(...times),
  };
}

const HASH = /^0x[0-9a-f]{64}$/;
const ADDRESS = /^0x[0-9a-f]{40}$/;

/** 解一行账本；不是转进 `payTo` 的 USDC 就返回空。导出供单测。 */
export function decodeIncomingUsdc(row: unknown, payTo: string): CryptoTransfer[] {
  const item = row as { time?: unknown; hash?: unknown; delta?: Record<string, unknown> } | null;
  const delta = item?.delta;
  if (typeof item?.time !== "number" || typeof item.hash !== "string" || !delta) return [];
  const hash = item.hash.toLowerCase();
  const from = typeof delta["user"] === "string" ? delta["user"].toLowerCase() : "";
  const destination =
    typeof delta["destination"] === "string" ? delta["destination"].toLowerCase() : "";
  if (!HASH.test(hash) || !ADDRESS.test(from) || destination !== payTo || from === payTo) return [];

  let gross: unknown;
  if (delta["type"] === "internalTransfer") {
    gross = delta["usdc"];
  } else if (
    delta["type"] === "send" &&
    delta["token"] === "USDC" &&
    (delta["destinationDex"] === "" || delta["destinationDex"] === "spot")
  ) {
    gross = delta["amount"];
  } else {
    return [];
  }
  if (typeof gross !== "string") return [];
  // `send` 的费可能以别的代币收（`feeToken`）；实测只见过 "" 与 "USDC"，只有这两种才从 USDC 实收里扣。
  const feeInUsdc =
    delta["type"] === "internalTransfer" ||
    delta["feeToken"] === undefined ||
    delta["feeToken"] === "" ||
    delta["feeToken"] === "USDC";
  const fee = feeInUsdc && typeof delta["fee"] === "string" ? delta["fee"] : "0";
  try {
    const net = parseAmount(gross, "ledger amount").minus(parseAmount(fee, "ledger fee"));
    if (!net.isGreaterThan(0)) return [];
    return [{ hash, paidAt: new Date(item.time).toISOString(), from, amount: net.toFixed() }];
  } catch {
    return [];
  }
}
