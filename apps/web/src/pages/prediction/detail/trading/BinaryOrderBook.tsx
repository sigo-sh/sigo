import { useState, type ReactElement } from "react";
import { Trans } from "@lingui/react/macro";
import { ArrowLeftRight } from "lucide-react";

import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";

import { OrderBookLadder } from "./OrderBookLadder";

/** 一侧的展示契约——与 `TicketSide` 同形（去掉票据才要的 price）。 */
interface BookSide {
  readonly tokenId: string;
  readonly label: string;
}

/**
 * binary / multi / game 详情页的盘口：拥有「当前看哪一侧」的状态与 `TRADE YES ⇄` 切侧钮，
 * ladder 本身是哑的（见 `OrderBookLadder`）。
 *
 * 切侧控件住在列头第一格（走 ladder 的 `priceHeader` slot），故形态与重构前逐像素一致。
 */
export function BinaryOrderBook({
  yes,
  no,
  conditionId,
  isYesNo,
}: {
  /** 该 outcome 行的两侧 token（Yes 先）——切侧看的是**各自那一本**，不镜像推导。 */
  readonly yes: BookSide;
  readonly no: BookSide;
  /** 该 market 的 `conditionId`，供 `Last` 冷启动播种。 */
  readonly conditionId: string;
  /**
   * 该行是否 `isYesNo`（`DetailOutcomeRow.isYesNo`，ADR-0139 §10）：`OutcomePanel` 也会喂 game 三档行
   * （moneyline 两队盘 / spread / total），两侧是队名或线值、不是真 Yes/No ⇒ **不能只看 `.yes`/`.no`
   * 字段名就假定要固定色**——`isYesNo` 家族固定不随冷暖轴翻转，其余跟随。
   */
  readonly isYesNo: boolean;
}): ReactElement {
  const [side, setSide] = useState<"yes" | "no">("yes");

  const sides: Readonly<Record<"yes" | "no", BookSide>> = { yes, no };
  const active = sides[side];
  const sibling = side === "yes" ? sides.no : sides.yes;
  const activeToneClass = isYesNo
    ? side === "yes"
      ? "text-outcome-yes hover:text-outcome-yes"
      : "text-outcome-no hover:text-outcome-no"
    : side === "yes"
      ? "text-long hover:text-long"
      : "text-short hover:text-short";

  return (
    <OrderBookLadder
      activeTokenId={active.tokenId}
      siblingTokenId={sibling.tokenId}
      conditionId={conditionId}
      priceHeader={
        <Button
          variant="ghost"
          size="small"
          onClick={() => setSide(side === "yes" ? "no" : "yes")}
          rightIcon={<ArrowLeftRight className="text-muted-foreground size-3" />}
          className={cn(
            "text-caption h-auto justify-self-start p-0 font-bold tracking-[0.06em] hover:bg-transparent",
            activeToneClass,
          )}
        >
          {/* 整句进 macro：把 `TRADE` 与侧名拆成两段会让语序不同的语言无法调位。 */}
          <Trans>TRADE {active.label.toUpperCase()}</Trans>
        </Button>
      }
    />
  );
}
