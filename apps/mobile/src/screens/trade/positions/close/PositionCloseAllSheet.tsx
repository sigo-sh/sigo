// 全部平仓 sheet body（ADR-0233：持仓面板自持的原生 sheet 内渲染，SIGLA-1913）。
// 容器做数据装配 + 提交 wiring：读 account 物化全部可平持仓（有 market 的 = CloseAllItem[]），一次批量单签
// 提交（useMobileOrderSubmit.submitCloseAll，跨币 N 单一次签名）。
//
// 反馈两段：pending 走 sheet 内联 spinner，结果 toast（submitCloseAll 内部 notify）在 sheet 离场后落交易屏。
// 提交落地后才请持有者关闭（`onClose`）；「持仓清空」由持有者（`usePositionSheetTargetGuard`）收起。
//
// 内容自适应高度（原生 `content` 档，贴内容、随持仓数收放）——持仓列表内部 maxHeight 内滚见 CloseAllSheet。
import { View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import { useCloseAllPositionsAction, usePerpsOpenPositions, type CloseAllItem } from "@sigla/perps";
import { formatCloseAllFeedback } from "@sigla/perps/shell";
import { useHoldToCloseAll } from "@sigla/trade-settings";

import { useAuthedAddress } from "../../../../platform/auth/AuthGate";
import { useScreenDemand } from "../../../../platform/navigation/screenDemandContext";
import { SheetHeader } from "../../../../ui";
import { useWriteReceiptPresenter } from "../../useWriteReceiptPresenter";
import { WriteResultRow } from "../../WriteResultRow";
import { PositionSheetPending } from "../PositionSheetPending";
import { CloseAllSheet } from "./CloseAllSheet";

export function PositionCloseAllSheet({
  coins,
  onClose,
}: {
  /**
   * 可平范围 = **调用点当时可见的那些 coin**（SIGLA-774）。
   *
   * 本 sheet 自己读全部持仓，而持仓面板的「只看当前市场」会让界面上只剩一行
   * ——不收这个范围就是「看到一行、平掉全部」。批量动作的范围必须等于当时可见的行，
   * 与挂单侧 Cancel all 同口径（「只作用于当前可见的 resting 挂单」）。
   *
   * **必填、不给默认值**：默认「全部」会让下一个调用点忘了传就静默回到那个 footgun；
   * 这里让编译器逼调用点表态，比注释可靠。
   */
  readonly coins: ReadonlySet<string>;
  /** 提交已受理：请持有者关闭 sheet。 */
  readonly onClose: () => void;
}) {
  const addr = useAuthedAddress();

  // 全 DEX 持仓（SIGLA-1076，含 HIP-3），与持仓面板同源——已 join market，正是 CloseAllItem[] 形状。
  const { data: positions } = usePerpsOpenPositions(addr, useScreenDemand());
  const items: CloseAllItem[] = (positions ?? []).filter((v) => coins.has(v.position.coin));

  if (items.length === 0) {
    return <PositionSheetPending title={<Trans>Close all positions</Trans>} />;
  }
  return <PositionCloseAllContent items={items} onDismiss={onClose} />;
}

function PositionCloseAllContent({
  items,
  onDismiss,
}: {
  items: readonly CloseAllItem[];
  onDismiss: () => void;
}) {
  const { i18n } = useLingui();
  const holdToCloseAll = useHoldToCloseAll();
  // 门 × 有没有持仓 × 结果不明锁 × in-flight 全在成品写动作里（ADR-0108，补 SIGLA-445 漏掉的 App 侧）。
  // 本组件随 sheet 挂卸，锁不传 surface 即随本面生命周期：重开 sheet 即解。
  const closeAllAction = useCloseAllPositionsAction({ items });
  const locked =
    closeAllAction.reason?.kind === "action" &&
    closeAllAction.reason.reason === "awaitingConfirmation";
  // 本面就是 sheet：受理即关、toast 等 sheet 退出后露面；留面时结果行落在 sheet 里；触觉按 finality。
  const presenter = useWriteReceiptPresenter({ surface: "sheet" });

  const onConfirm = () => {
    presenter.clear();
    void closeAllAction.run().then((outcome) => {
      if (!outcome.ran) {
        presenter.presentBlocked(outcome.reason);
        return;
      }
      const receipt = outcome.result;
      if (presenter.present(receipt, formatCloseAllFeedback(receipt, i18n)) === "close") {
        onDismiss();
      }
    });
  };

  return (
    <>
      <SheetHeader title={<Trans>Close all positions</Trans>} />
      <View className="px-5">
        <CloseAllSheet
          items={items}
          isSubmitting={closeAllAction.isPending}
          locked={locked}
          holdToConfirm={holdToCloseAll}
          onConfirm={onConfirm}
        />
        <WriteResultRow
          notice={presenter.notice}
          testIDPrefix="close-all-result"
          className="mt-3.5"
        />
      </View>
    </>
  );
}
