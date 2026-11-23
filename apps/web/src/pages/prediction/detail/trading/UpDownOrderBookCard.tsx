import type { ReactElement } from "react";
import { Trans } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import { formatVolume } from "@sigla/prediction/shell";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";

import { OrderBookLadder } from "./OrderBookLadder";
import type { TicketSide } from "./PredictionTicket";

/**
 * crypto up/down 详情页的盘口卡（设计稿 `UDOrderBook`）：主列**常驻展开**。
 *
 * ⚠️ **稿与官网在此冲突，判照稿**：官网该 section 可折叠且默认折叠。判定默认展开——
 * 5 分钟窗口里盘口是这一页的核心决策信息（`89%` 背后可能只挂着几十股），折起来等于默认不给。
 *
 * 与 binary 页的差别只在**卡壳与切侧控件**：ladder 本体是同一个哑组件（`OrderBookLadder`），
 * 形态差异经 `priceHeader` slot 表达而非组件内的 variant 开关。
 *
 * **刻意不做**：`Maker Rebate` / `Rewards` chip。官网确实有这两个 chip，但它们属 Polymarket 的
 * 流动性激励域（ADR-0065 标 Phase-2 未接），`/book` 响应里也没有这两个数 ⇒ 照画只能是静态假 chip。
 * **向用户承诺一个不存在的功能，比缺件更糟。** 卡头与 tab 行都留了 `ml-auto` 的右侧插入位，
 * 等 rewards 域接入时直接插入即可。
 * 同样不做：官网标题旁的 info 图标（tooltip 文案未取到，不放一个没内容的图标）。
 */
export function UpDownOrderBookCard({
  sides,
  activeTokenId,
  onSelectSide,
  volume,
  conditionId,
}: {
  /** Up 在前、Down 在后——与票据**共享同一份**页面级选中侧状态（官网实测两处联动）。 */
  readonly sides: readonly [TicketSide, TicketSide];
  readonly activeTokenId: string;
  readonly onSelectSide: (tokenId: string) => void;
  readonly volume: BigNumber;
  /** 该 market 的 `conditionId`，供 `Last` 冷启动播种——5m 窗口下没有它分隔条基本恒显 `—`。 */
  readonly conditionId: string;
}): ReactElement {
  const [up, down] = sides;
  const active = activeTokenId === down.tokenId ? down : up;
  const sibling = active === up ? down : up;

  return (
    <section className="bg-card rounded-container flex flex-col pt-3.5 pb-2">
      {/* 卡头：标题 + 右侧 Vol.（`ml-auto` 之前即 chip 的预留插入位） */}
      <div className="flex items-center gap-1.5 px-4 pb-2.5">
        <span className="text-foreground text-body-lg font-bold">
          <Trans>Order Book</Trans>
        </span>
        <span className="text-muted-foreground text-label ml-auto font-mono font-semibold tabular-nums">
          <Trans>{formatVolume(volume)} Vol.</Trans>
        </span>
      </div>

      {/* 切侧 tab：双下划线，逐字 `Trade Up` / `Trade Down`（与官网一致） */}
      <div className="flex items-center gap-[18px] px-4 pb-2.5">
        {sides.map((side) => (
          <SideTab
            key={side.tokenId}
            side={side}
            selected={side.tokenId === active.tokenId}
            onSelect={() => onSelectSide(side.tokenId)}
          />
        ))}
      </div>

      <OrderBookLadder
        activeTokenId={active.tokenId}
        siblingTokenId={sibling.tokenId}
        conditionId={conditionId}
        priceHeader={
          // updown 不需要第二个切侧入口——官网在此另有一个 `TRADE UP` + 切换图标与上方 tab 并存，
          // 既有 tab 行后它是冗余，稿也没画。这一格退回纯列头字样。
          <span className="text-muted-foreground text-caption font-bold tracking-[0.04em]">
            <Trans>PRICE</Trans>
          </span>
        }
      />
    </section>
  );
}

/** 一个切侧 tab：选中态下划线取该侧 tone 色（Up = 涨色 / Down = 跌色）。 */
function SideTab({
  side,
  selected,
  onSelect,
}: {
  readonly side: TicketSide;
  readonly selected: boolean;
  readonly onSelect: () => void;
}): ReactElement {
  return (
    <Button
      variant="ghost"
      size="small"
      onClick={onSelect}
      aria-pressed={selected}
      className={cn(
        "text-body relative h-auto rounded-none p-0 pb-1.5 font-bold hover:bg-transparent",
        selected ? "text-foreground hover:text-foreground" : "text-muted-foreground",
      )}
    >
      {/* 整句进 macro：把 `Trade` 与侧名拆成两段会让语序不同的语言无法调位。 */}
      <Trans>Trade {side.label}</Trans>
      {selected && (
        <span
          aria-hidden
          className={cn(
            "absolute inset-x-0 bottom-0 h-0.5 rounded-full",
            // tone 由调用方显式给出，不从 label 字面量推（`side === "yes"` 那套在 Up/Down 上会落空）。
            side.tone === "long" ? "bg-long" : "bg-short",
          )}
        />
      )}
    </Button>
  );
}
