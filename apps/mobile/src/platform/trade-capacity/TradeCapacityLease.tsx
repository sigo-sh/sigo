// 壳级常驻租约（ADR-0130 修订）——App 前台期间替「当前交易对 + 全部持仓币」持有 HL `activeAssetData`，
// 不随 tab 焦点与 sheet 遮挡退订。调整杠杆 / 保证金模式的面只认这份权威帧，入口点下去时它永远已在手，
// 弹出前的预取门在正常路径上同步放行、零等待。
//
// 挂在 tab 需求边界之外（根部），故不吃 `ScreenDemandBoundary`：只有 App 进后台才释放（`inactive`
// 这类 Face ID / 系统弹窗的短暂打断不释放）。
// 渲染 null；币集合变化只在持仓开 / 平或切交易对时发生，不随账户推送重渲。
import { useActiveCoin, useTradeCapacityLease } from "@sigla/perps";
import { DATA_ONLY_MARKET_DATA_DEMAND, IDLE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";

import { useAuthedAddress } from "../auth/AuthGate";
import { useIsAppInBackground } from "../navigation/appForeground";

export function TradeCapacityLease(): null {
  const inBackground = useIsAppInBackground();
  useTradeCapacityLease(
    useAuthedAddress(),
    useActiveCoin(),
    inBackground ? IDLE_MARKET_DATA_DEMAND : DATA_ONLY_MARKET_DATA_DEMAND,
  );
  return null;
}
