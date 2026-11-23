/**
 * gameOddsCopy —— 三档赔率的**档名词表**（`Moneyline` / `Spread` / `Total`）。
 *
 * 🔴 **两个面同一份**（PRD H4）：行式赛事面拿它渲**组头表头**、详情页拿它拼**三档行的行名**
 * ⇒ 行卡点哪一档、详情页就认哪个名。∴ 它住区块根而不是任一面里（兄弟面禁互引，抄第二份就等着两处漂）。
 * domain 只出稳定 key（`GameOddsTier`），档名是我们的文案故只有壳拼得出来。
 *
 * ⚠️ **不覆盖赔率格的 `aria-label`**：那三条是带插值的整句（`Moneyline {selection}, {price}`，住
 * `GameRowCard`），与本词表是**两组 msgid**——改这里不会跟着改读屏串，反之亦然。
 *
 * 🔴 **三条都带 `context`**：`Spread` 与 `Total` 这两个词在本仓已经各有主人——盘口的 `Spread` 是
 * **买卖价差**（zh 已译成「价差」）、下单票据的 `Total` 是**总计金额**。不带 context 就会共用同一条
 * msgid ⇒ 中文表头当场变成「价差」。三条一起带（含没有冲突的 `Moneyline`）是为了让这一组档名
 * 作为整体旅行，不被将来某个不相干的界面顺手改掉。
 *
 * ⚠️ Title Case（全大写是行卡表头 CSS `uppercase` 的结果，不是文案本身）；**取单数**——官网详情页
 * 用复数 `Spreads` / `Totals`，我们两处同源故统一成单数（findings/g12 §6，有意不跟官网）。
 */
import { useLingui } from "@lingui/react/macro";

import type { GameOddsTier } from "@sigla/prediction";

export function useGameOddsTierLabels(): Record<GameOddsTier, string> {
  const { t } = useLingui();
  return {
    moneyline: t({ message: "Moneyline", context: "sports odds column" }),
    spread: t({ message: "Spread", context: "sports odds column" }),
    total: t({ message: "Total", context: "sports odds column" }),
  };
}
