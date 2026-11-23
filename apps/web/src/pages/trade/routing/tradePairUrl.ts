/**
 * Trade URL helpers —— `/trade/{coin}` 单命名空间（ADR-0024）。
 *
 * URL 形式：`/trade/{coin}`（裸 coin，无 locale prefix，由 useNavigate 自动加），coin =
 * HL coin 字符串原文，逐字镜像：perp `BTC` / spot `PURR/USDC` / HIP-3 `xyz:SPCX`。
 * 主键 coin（HL universe 升级稳定，HIP-3 / delist 不漂）。
 */

import { DEFAULT_TRADE_COIN } from "@/platform/routing/appEntry";

/**
 * coin → `/trade/{coin}`（裸 coin，逐字镜像 HL，不带 locale；caller 用 useNavigate 补 locale）。
 * coin verbatim：spot `PURR/USDC`、HIP-3 `xyz:SPCX` 的 `/` `:` 原样保留（ADR-0024）。
 */
export function buildTradeUrl(coin: string): string {
  return `/trade/${coin}`;
}

/**
 * splat（`/trade/` 之后的尾路径）→ coin 原文。**lenient**：不做字符集校验——coin 是否在活
 * universe 由 owning context 权威校验（防御纵深，ADR-0025）。仅挡空/空白。
 */
export function parseTradeCoin(splat: string | undefined | null): string | null {
  if (!splat) return null;
  const coin = splat.trim();
  return coin === "" ? null : coin;
}

/** 默认市场 URL（裸 coin）：`/trade/ETH`。 */
export const DEFAULT_TRADE_URL = buildTradeUrl(DEFAULT_TRADE_COIN);
