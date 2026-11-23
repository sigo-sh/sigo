/**
 * `OrderAccountLines` —— 下单面板「Available to Trade / Current Position」两行（结构走稿 Trade.dc.html:496-499）。
 * 标签文案走 ADR-0061 / ADR-0165 parity 轴照官方 `Available to Trade`（与 spot 下单区同 msgid）；
 * 稿的 `Available` 经 SIGLA-374 §2 / SIGLA-1107 裁决不采用，勿照稿改回。
 * 标签 muted、值 400 无等宽。仓位印「绝对量 + 方向词」并按方向着色，无仓印 0（无方向词）、仓位未读到印 --；
 * 不印带符号的 szi（稿 curPos 的负号与 CONTEXT.md「下单区当前仓位」冲突，以统一语言为准，与 mobile 同口径）。
 * 数量格式化复用持仓表同一个 `formatSizeFormatted(absSize)`，不另写公式。
 */
import type { JSX, ReactNode } from "react";
import { Trans } from "@lingui/react/macro";

import type { PerpMarket, Position } from "@sigla/perps";
import { maskBalance } from "@sigla/trade-settings";

import { useMaskBalances } from "@/account";

export function OrderAccountLines({
  market,
  available,
  position,
  positionLoaded,
}: {
  readonly market: PerpMarket;
  /** 已按入口模式投影好的可用额文案（dual 双值 / single 当前方向）。 */
  readonly available: string;
  readonly position: Position | undefined;
  /** 仓位读态已落地：区分「无仓」（印 0）与「未读到」（印 --）。 */
  readonly positionLoaded: boolean;
}): JSX.Element {
  // 可用额是余额，属 Hide Balances 辖域；Current Position 是数量，不遮。
  const maskBalances = useMaskBalances();
  // 方向与绝对量只从 Position getter 取，壳不判 szi 符号。
  const direction = position?.direction ?? "flat";
  const positionDisplay: { readonly text: ReactNode; readonly tone: string } =
    position !== undefined && direction !== "flat"
      ? {
          text: (
            <>
              {market.formatSizeFormatted(position.absSize)} {market.coin}{" "}
              {direction === "long" ? <Trans>Long</Trans> : <Trans>Short</Trans>}
            </>
          ),
          tone: direction === "long" ? "text-long" : "text-short",
        }
      : {
          text: positionLoaded ? `${market.formatSizeFormatted(0)} ${market.coin}` : "--",
          tone: "text-foreground",
        };

  return (
    <div className="text-muted-foreground flex flex-col gap-1 font-normal">
      <div className="flex items-center justify-between gap-2">
        <span>
          <Trans>Available to Trade</Trans>
        </span>
        <span className="text-foreground" data-testid="available-balance">
          {maskBalance(available, maskBalances)}
        </span>
      </div>
      <div className="flex items-center justify-between gap-2">
        <span>
          <Trans>Current Position</Trans>
        </span>
        <span className={positionDisplay.tone} data-testid="current-position">
          {positionDisplay.text}
        </span>
      </div>
    </div>
  );
}
