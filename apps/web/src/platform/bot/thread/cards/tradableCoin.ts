import { classifyTradeLocator } from "@sigla/shared-kernel";

/** 卡片里只认交易面承载得了的 perp / spot；outcome 的概率图在别处、M1 研究 tool 也不产出它。 */
export function tradableCoin(coin: string): string | null {
  if (coin.trim() === "") return null;
  return classifyTradeLocator(coin).kind === "outcome" ? null : coin;
}
