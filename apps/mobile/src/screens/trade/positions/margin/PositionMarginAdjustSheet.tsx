// 逐仓调整保证金 sheet body（ADR-0233：持仓面板自持的原生 sheet 内渲染，SIGLA-1913）。
// 自包含：coin 参数定位持仓，读 account/market；写经 @sigla/perps 逐仓保证金票（真签真提交 HL
// updateIsolatedMargin，加/减）。
//
// mark 快照语义（对齐 web resolveMark）：mark 由持仓行**点击瞬间**冻进 sheet 主体、经 `markPx` prop 传入（值天然
// 不可变 = 快照，编辑期预览不跟价），sheet 不订阅 live mark；缺省时 sheet 容忍（maxReducible 0、提交禁用）。
//
// 反馈（ADR-0311）：内核回执经 MarginAdjustSheet 的 sheet 面 presenter 呈现——受理即 `onClose()`（toast 在
// sheet 退场后露面）；被拒 / 未发出 / 结果不明留在 sheet 内结果行（结果不明时票锁提交，不重发同一 delta）。
// 仓位已平/不存在/非逐仓（打开后被其他途径平掉或切全仓）→ 持有者（`usePositionSheetTargetGuard`）收起整只 sheet。
import { View } from "react-native";
import { Trans } from "@lingui/react/macro";

import { usePerpsOpenPositions, type PerpMarket, type Position } from "@sigla/perps";
import { useMarginAdjustMaxAddable } from "@sigla/portfolio";
import type { Address, MarketDataDemand } from "@sigla/shared-kernel";

import { useAuthedAddress } from "../../../../platform/auth/AuthGate";
import { useScreenDemand } from "../../../../platform/navigation/screenDemandContext";
import { SheetHeader } from "../../../../ui";
import { PositionSheetPending } from "../PositionSheetPending";
import { MarginAdjustSheet } from "./MarginAdjustSheet";

export function PositionMarginAdjustSheet({
  coin,
  markPx,
  onClose,
}: {
  coin: string;
  markPx?: string;
  /** 已受理：请持有者关闭 sheet。 */
  onClose: () => void;
}) {
  const addr = useAuthedAddress();

  // 持仓走全 DEX 读（SIGLA-1076，HIP-3 不在主 DEX 摘要里）；加保证金上限另按 SIGLA-1311 四分支裁决。
  const demand = useScreenDemand();
  const { data: positions } = usePerpsOpenPositions(addr, demand);
  // 已平 / 不存在 / 转全仓（逐仓才有单仓加减语义）时只渲染占位；收起由持有者按同一份持仓判。
  const visible = positions?.find((v) => v.position.coin === coin);

  if (visible === undefined || !visible.position.isIsolated) {
    return <PositionSheetPending title={<Trans>Adjust margin</Trans>} />;
  }
  return (
    <PositionMarginAdjustContent
      position={visible.position}
      market={visible.market}
      address={addr}
      demand={demand}
      markPx={markPx}
      onDismiss={onClose}
    />
  );
}

function PositionMarginAdjustContent({
  position,
  market,
  address,
  demand,
  markPx,
  onDismiss,
}: {
  position: Position;
  market: PerpMarket;
  address: Address | undefined;
  demand: MarketDataDemand;
  /** 点击瞬间 mark 快照（sheet 主体冻结，不可变）；缺省时 sheet 容忍（maxReducible 0、提交禁用）。 */
  markPx: string | undefined;
  onDismiss: () => void;
}) {
  const { maxAddable, collateralSymbol } = useMarginAdjustMaxAddable(address, market, demand);
  return (
    <>
      <SheetHeader title={<Trans>Adjust margin</Trans>} />
      <View className="px-5">
        <MarginAdjustSheet
          position={position}
          market={market}
          markPrice={markPx}
          maxAddable={maxAddable}
          collateralSymbol={collateralSymbol}
          onDismiss={onDismiss}
        />
      </View>
    </>
  );
}
