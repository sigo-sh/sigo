// 选币 sheet 的持有方接线（ADR-0233）：打开它的面（交易面 / 看图面）调本 hook，再就地声明 `<MarketPickerSheet picker>`。
//
// **市场切换与导航在原生关闭完成后才执行**（`open()` 拿到 confirmed 再做）：
//   · 选中 perp / spot：原地切换当前交易 / 看图面的市场；选中 outcome：直达 Outcome 交易面；
//   · 看图屏（keepSurface）没有 outcome 图表，选中 outcome 进 Outcome 完整详情屏。
// 先关后切的理由：切到另一类市场会换掉整张交易面（持有本 sheet 的组件随之卸载），导航也不应压在关闭中的模态上。
//
// **open 串行（SIGLA-1569）**：选中后 dismiss 动画未完再点触发器，不得往 session 里排队 present。
// session 会在 finish 时立刻接续 present，而紧接着的 `openTradeTarget` 可能换掉持有面 → 新 present
// 随旧面卸载被取消，表现为连点不开、开别的 sheet 后才恢复。串行 = 等本次 open（含切市场）整段跑完再开下一次。
import { useRef } from "react";
import { useRouter } from "expo-router";

import { useSheet, type SheetController } from "../../ui";
import type { MarketListRow } from "./marketListProjection";
import { outcomeDetailHref } from "./outcomeTradeEntry";
import { useTradeTargetSelection } from "./tradeTarget";

export interface MarketPicker {
  readonly controller: SheetController<MarketListRow>;
  /** 打开选币 sheet；选中后（sheet 已离场）切换市场 / 导航。 */
  readonly open: () => Promise<void>;
}

export function useMarketPicker({ keepSurface = false }: { readonly keepSurface?: boolean } = {}) {
  const tradeTarget = useTradeTargetSelection();
  const router = useRouter();
  const controller = useSheet<MarketListRow>();
  const queue = useRef(Promise.resolve());

  const follow = (row: MarketListRow): void => {
    const selection = row.display.selection;
    if (selection.kind === "outcome" && keepSurface) {
      router.push(outcomeDetailHref(selection.target.locator));
      return;
    }
    tradeTarget.open(selection.target, {
      keepSurface,
      openTrade: () => router.navigate("/(tabs)/trade"),
    });
  };

  const open = (): Promise<void> => {
    const run = queue.current.then(async () => {
      const outcome = await controller.present();
      if (outcome.status === "confirmed") follow(outcome.value);
    });
    queue.current = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
  return { controller, open } satisfies MarketPicker;
}
