// 止盈止损 sheet body（ADR-0233：持仓面板自持的原生 sheet 内渲染，SIGLA-1913），镜像
// PositionCloseSheet。coin 参数定位持仓，读 account/market/markPrice/openOrders 给 PositionTpslSheetView；
// 提交把 draft 交回 useMobileOrderSubmit.submitPositionTpsl（先撤后建 + 中文 toast，编排在内核
// useSubmitPositionTpsl）。提交落地后才请持有者关闭（`onClose`）；持仓消失由持有者（`usePositionSheetTargetGuard`）收起。
import { Trans } from "@lingui/react/macro";

import {
  useMarkPrice,
  useOpenOrders,
  usePerpsOpenPositions,
  type Order,
  type PerpMarket,
  type Position,
} from "@sigla/perps";

import { useAuthedAddress } from "../../../../platform/auth/AuthGate";
import { useScreenDemand } from "../../../../platform/navigation/screenDemandContext";
import { PositionSheetPending } from "../PositionSheetPending";
import { PositionTpslSheetView } from "./PositionTpslSheetView";

export function PositionTpslSheet({
  coin,
  onClose,
}: {
  coin: string;
  /** 提交已落地：请持有者关闭 sheet。 */
  onClose: () => void;
}) {
  const addr = useAuthedAddress();

  const { data: orders } = useOpenOrders(addr, useScreenDemand());
  // 全 DEX 持仓（SIGLA-1076）：HIP-3 仓位不在主 DEX 摘要里。
  const { data: positions } = usePerpsOpenPositions(addr, useScreenDemand());
  // 已平 / 不存在时只渲染占位；收起由持有者按同一份持仓判。
  const visible = positions?.find((v) => v.position.coin === coin);

  if (visible === undefined) {
    return <PositionSheetPending title={<Trans>Take profit / Stop loss</Trans>} />;
  }
  const { position, market } = visible;
  return (
    <PositionTpslContent
      position={position}
      market={market}
      existingOrders={orders ?? []}
      onDismiss={onClose}
    />
  );
}

function PositionTpslContent({
  position,
  market,
  existingOrders,
  onDismiss,
}: {
  position: Position;
  market: PerpMarket;
  existingOrders: ReadonlyArray<Order>;
  onDismiss: () => void;
}) {
  const markPrice = useMarkPrice(position.coin, useScreenDemand());
  return (
    <PositionTpslSheetView
      position={position}
      market={market}
      markPrice={markPrice}
      existingOrders={existingOrders}
      onClose={onDismiss}
    />
  );
}
