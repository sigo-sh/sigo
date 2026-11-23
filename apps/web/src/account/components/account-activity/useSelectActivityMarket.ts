import { useCallback } from "react";

import { useNavigate } from "@/platform/routing/useNavigate";

/**
 * 表格 Market 单元格的统一切市场入口（perps 按 coin、spot 按 wsCoin，同 Open Orders / Positions）。
 *
 * 一律直接导航 `/trade/<coin>`（URL 裸 coin 逐字镜像 HL，ADR-0024），由交易页入向 adapter 同步回 store：
 * - Portfolio / vault 详情没有 adapter，只写 store 不会换页；
 * - 交易页上行 kind 与当前 surface 不同时，对休眠 store 的等值写入会被 no-op 吞掉（SIGLA-402，
 *   见 `useSelectTradeMarket`），导航不受影响；同市场再点是 URL 等值，无副作用。
 */
export function useSelectActivityMarket(): (coin: string) => void {
  const navigate = useNavigate();
  return useCallback((coin) => navigate(`/trade/${coin}`), [navigate]);
}
