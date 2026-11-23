// 反手 sheet body（ADR-0233：持仓面板自持的原生 sheet 内渲染，SIGLA-1913）。
// 自包含：coin 参数定位持仓、读 market/markPrice（mid）、内部调 useMobileOrderSubmit.submitReverse
// （2×size 反向市价、非 reduceOnly、固定 8% 滑点，真签真提交，复用市价单内核）。
//
// 反馈两段：pending 走 sheet 内联 spinner，结果 toast（submitReverse 内部 notify）在 sheet 离场后落交易屏。
// 受理后才请持有者关闭（`onClose`）。仓位已平/不存在 → 持有者（`usePositionSheetTargetGuard`）收起整只 sheet。
// 注：勾「不再提示」（skipReverseConfirm）后入口直接提交、不再拉起本 sheet；故本 sheet 总是渲染确认 UI。
import { View } from "react-native";
import { Trans } from "@lingui/react/macro";

import { useMarkPrice, usePerpsOpenPositions, type PerpMarket, type Position } from "@sigla/perps";

import { useAuthedAddress } from "../../../../platform/auth/AuthGate";
import { useScreenDemand } from "../../../../platform/navigation/screenDemandContext";
import { SheetHeader } from "../../../../ui";
import { PositionSheetPending } from "../PositionSheetPending";
import { ReverseSheet } from "./ReverseSheet";

export function PositionReverseSheet({
  coin,
  onClose,
}: {
  coin: string;
  /** 已受理：请持有者关闭 sheet。 */
  onClose: () => void;
}) {
  const addr = useAuthedAddress();

  // 全 DEX 持仓（SIGLA-1076）：HIP-3 仓位不在主 DEX 摘要里。
  const { data: positions } = usePerpsOpenPositions(addr, useScreenDemand());
  // 已平 / 不存在时只渲染占位；收起由持有者按同一份持仓判。
  const visible = positions?.find((v) => v.position.coin === coin);

  if (visible === undefined) {
    return <PositionSheetPending title={<Trans>Reverse position</Trans>} />;
  }
  const { position, market } = visible;
  return <PositionReverseContent position={position} market={market} onDismiss={onClose} />;
}

function PositionReverseContent({
  position,
  market,
  onDismiss,
}: {
  position: Position;
  market: PerpMarket;
  onDismiss: () => void;
}) {
  const markPrice = useMarkPrice(position.coin, useScreenDemand());
  return (
    <>
      <SheetHeader title={<Trans>Reverse position</Trans>} />
      <View className="px-5">
        <ReverseSheet position={position} market={market} mid={markPrice} onAccepted={onDismiss} />
      </View>
    </>
  );
}
