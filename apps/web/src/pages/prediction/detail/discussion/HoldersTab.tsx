import type { ReactElement } from "react";

import { useTopHolders, type HoldersColumnsRef, type HoldersSettlement } from "@sigla/prediction";

import { HoldersPanel } from "./HoldersPanel";

/**
 * HoldersTab — Top Holders tab 的**取数接线**（渲染全在 `HoldersPanel`）。同 `CommentsTab` 的分工：
 * 取数件与纯件分开，判据才打得动纯件。
 *
 * 挂在 Radix `TabsContent` 里且**不加 `forceMount`** ⇒ 没点开这个 tab 就没有这棵树、没有这一发请求
 * （「不预取未点开的 tab」是结构性的，不是给 hook 传 `enabled`——那种写法忘得掉）。
 */
export function HoldersTab({
  columnsRef,
  legLabel,
  settlement,
}: {
  readonly columnsRef: HoldersColumnsRef;
  readonly legLabel: string | null;
  readonly settlement: HoldersSettlement;
}): ReactElement {
  // `staleTime` **不随结算态变**（120s 不轮询）——衰减是小时级的，没有可追的实时性。
  const holders = useTopHolders(columnsRef);
  /**
   * 🔴 `key` = 榜的锚：**换盘 / 换腿 ⇒ 面板重挂、`Show more` 的展开态归零**（展开是「这个榜」的视图态，
   * 不是页面态）。`conditionId` 就是那个锚——它同时是取数键，multi 的每条腿各是一个 market、updown 的
   * 每个窗口各是一个 market ⇒ 换腿 / 切窗它必变。用 `key` 而不是 effect：重挂是结构性的，effect 忘得掉。
   */
  return (
    <HoldersPanel
      key={columnsRef.conditionId}
      holders={holders}
      legLabel={legLabel}
      settlement={settlement}
    />
  );
}
