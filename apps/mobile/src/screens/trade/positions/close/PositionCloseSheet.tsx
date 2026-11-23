// 平仓 sheet body（ADR-0233：持仓面板自持的原生 sheet 内渲染，SIGLA-1913）。
// 自包含：coin 参数定位持仓、读 account/market/markPrice/mid 给统一 CloseSheet；草稿、裁决与写命令
// 都在 perps 平仓票 `usePositionCloseAction`（市价 reduceOnly + 固定 8% 滑点 / 限价反向 reduceOnly GTC / 追价）。
//
// 反馈两段：pending 走 sheet 内联 spinner，结果 toast（submit 内部 notify）在 sheet 离场后落交易屏。
// 提交落地后才请持有者关闭（`onClose`）；「持仓消失」由持有者（`usePositionSheetTargetGuard`）收起整只 sheet。
import { Trans } from "@lingui/react/macro";

import {
  useMarketMid,
  useMarkPrice,
  usePerpsOpenPositions,
  type PerpMarket,
  type Position,
} from "@sigla/perps";

import { useAuthedAddress } from "../../../../platform/auth/AuthGate";
import { useScreenDemand } from "../../../../platform/navigation/screenDemandContext";
import { PositionSheetPending } from "../PositionSheetPending";
import { CloseSheet } from "./CloseSheet";

export function PositionCloseSheet({
  coin,
  onClose,
}: {
  coin: string;
  /** 提交已落地：请持有者关闭 sheet。 */
  onClose: () => void;
}) {
  const addr = useAuthedAddress();

  // 全 DEX 持仓（SIGLA-1076）：HIP-3 仓位不在主 DEX 摘要里。
  const { data: positions } = usePerpsOpenPositions(addr, useScreenDemand());
  // 已平 / 不存在时只渲染占位；收起由持有者按同一份持仓判（不留可提交的旧仓位）。
  const visible = positions?.find((v) => v.position.coin === coin);

  if (visible === undefined) {
    return <PositionSheetPending title={<Trans>Close position</Trans>} />;
  }
  const { position, market } = visible;
  return <PositionCloseContent position={position} market={market} onDismiss={onClose} />;
}

function PositionCloseContent({
  position,
  market,
  onDismiss,
}: {
  position: Position;
  market: PerpMarket;
  onDismiss: () => void;
}) {
  const demand = useScreenDemand();
  const markPrice = useMarkPrice(position.coin, demand);
  const mid = useMarketMid(position.coin, demand);
  return (
    <CloseSheet
      position={position}
      market={market}
      markPrice={markPrice}
      mid={mid}
      onClose={onDismiss}
    />
  );
}
