// 保证金模式 sheet body —— sheet 由下单表单自持（ADR-0233）。目标市场由持有者**显式传入**（与 LeverageSheet
// 同口径，SIGLA-510）：下单表单在呈现时快照它，sheet 在场期间 active market 再变也改不动它绑定的市场。
// 写与 pending 留在 body 内。
//
// 回执呈现与 LeverageSheet 同一套（ADR-0311，sheet 面 `useWriteReceiptPresenter`）：accepted → onClose()、toast
// 在 sheet 退场后露面；rejected / notSent → sheet 内结果行；unknown → 结果行核实提示 + 由成品 action 的
// `awaitingConfirmation` 挡住 CTA，不诱导盲重试。
import { useState } from "react";
import { Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import {
  useMarginModeAction,
  usePositionForMarket,
  useResolvedTradingMode,
  type MarginMode,
  type PerpMarket,
} from "@sigla/perps";
import { assessMarginModeSwitch, formatTradingModeFeedback } from "@sigla/perps/shell";
import { usePerpCollateralSymbol } from "@sigla/portfolio";
import type { Address } from "@sigla/shared-kernel";

import { useAuthedAddress } from "../../../../platform/auth/AuthGate";
import { useScreenDemand } from "../../../../platform/navigation/screenDemandContext";
import { SheetHeader } from "../../../../ui";
import { useWriteReceiptPresenter } from "../../useWriteReceiptPresenter";
import { WriteResultRow } from "../../WriteResultRow";
import { MarginModeSheetView } from "./MarginModeSheetView";

export function MarginModeSheet({
  market,
  onClose,
}: {
  readonly market: PerpMarket;
  /** 写入已被 HL 受理：请持有者关闭 sheet。 */
  readonly onClose: () => void;
}) {
  const addr = useAuthedAddress();
  // key 把「market + 账户」钉成同一快照：换目标 / 切账户重挂编辑器，本地 pending 模式不串到新目标。
  return (
    <MarginModeContent
      key={`${market.coin}:${addr ?? "anonymous"}`}
      market={market}
      addr={addr}
      onClose={onClose}
    />
  );
}

function MarginModeContent({
  market,
  addr,
  onClose,
}: {
  market: PerpMarket;
  addr: Address | undefined;
  onClose: () => void;
}) {
  const quoteSymbol = usePerpCollateralSymbol(market, useScreenDemand());

  const resolved = useResolvedTradingMode(market, addr);

  const position = usePositionForMarket(market, addr, useScreenDemand());
  const gate = assessMarginModeSwitch({ market, position });

  const [sel, setSel] = useState<MarginMode>(resolved.marginMode);
  const { i18n } = useLingui();

  // 门 × 值有没有变 × in-flight × 未确认的写全在成品写动作里（ADR-0108）——与 web、与下单同一处判定。
  const marginModeAction = useMarginModeAction({
    address: addr,
    market,
    marginMode: sel,
    currentMarginMode: resolved.marginMode,
  });
  const presenter = useWriteReceiptPresenter({ surface: "sheet" });

  const onConfirm = () => {
    presenter.clear();
    void marginModeAction.run().then((outcome) => {
      if (!outcome.ran) {
        presenter.presentBlocked(outcome.reason);
        return;
      }
      const receipt = outcome.result;
      if (presenter.present(receipt, formatTradingModeFeedback(receipt, i18n)) === "close") {
        onClose();
      }
    });
  };

  // 未确认的写还没被权威态收敛（可能来自另一个入口 / 上一次打开）：CTA 已被 action 禁用；本次回执的
  // 结果行已说明时不再重复。
  const awaitingConfirmation =
    marginModeAction.reason?.kind === "action" &&
    marginModeAction.reason.reason === "awaitingConfirmation" &&
    presenter.notice === null;

  return (
    <>
      <SheetHeader title={<Trans>{market.headerName(quoteSymbol)} margin mode</Trans>} />
      <View testID="margin-mode-sheet" className="px-5">
        <WriteResultRow
          notice={presenter.notice}
          testIDPrefix="margin-mode-result"
          className="mb-1"
        />
        {awaitingConfirmation && (
          <Text className="mb-1 text-label font-semibold text-warning">
            <Trans>
              We couldn&apos;t confirm this update. Checking Hyperliquid for the latest value.
            </Trans>
          </Text>
        )}
        <MarginModeSheetView
          selected={sel}
          gate={gate}
          disabled={gate.disabled || marginModeAction.disabled}
          isPending={marginModeAction.isPending}
          onSelect={setSel}
          onConfirm={onConfirm}
        />
      </View>
    </>
  );
}
