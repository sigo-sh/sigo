/**
 * PredictionWithdrawDialog — Polymarket 提现弹窗的**入口件**（ADR-0082）。
 *
 * 用户能把钱充进来却取不出去——一个只能进不能出的产品在用户心里就是不可信的。这个弹窗是那个出口。
 *
 * 📌 **住 `mine/withdraw/` 而不是区块根**（与充值弹窗的落点刻意不同）：`arch:dir-shape` 的判据是
 * **扇入面数**——充值弹窗被 `mine/` + `detail/trading/` 两个面消费才上的根；**提现只有 mine 一个入口**，
 * 放根上探针立刻红。两者共用的展示原语（`AssetCombobox` / `CoinDisc` / 品牌色表）则上提到区块根
 * ——兄弟面禁互引不许 `mine/` 直接引 `deposit/`，上提是规则指定的唯一出路。
 *
 * 🔴 **全部数据 hook 在 `WithdrawDialogBody` 里、不在这一层**：Radix 关窗即卸载 ⇒ 不开窗不取数。
 * （提现地址本就**只在点 CTA 那一刻**才申请，见 `executeWithdrawal`；这条约束在提现侧更强。）
 *
 * 稿子头部左侧那个返回 chevron **不实现**——它与右上角 ✕ 调同一个 handler，却暗示「有上一步」（同 ADR-0081）。
 */
import type { ReactElement, ReactNode } from "react";
import { Trans } from "@lingui/react/macro";

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@sigla/uikit/ui/dialog";

import { WithdrawDialogBody } from "./WithdrawDialogBody";

export function PredictionWithdrawDialog({
  /** 拉起弹窗的按钮（mine 页的次要样式按钮——Deposit 保持主色）。 */
  trigger,
}: {
  readonly trigger: ReactNode;
}): ReactElement {
  // 开关态**不提升**：没有任何外部方需要读它（在途进度住持久化的记录里，不住这里）。
  return (
    <Dialog>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      {/*
        宽度贴稿 452px（对齐 `PredictionDepositDialog` / `EnableTradingModal`）。关闭 = ✕ / Esc / 点遮罩。
        ⚠️ `max-h` + 自滚是必需的：`DialogContent` 本身**不管高度**，矮视口下会把标题与 ✕ 顶出屏幕外（已撞过）。
      */}
      <DialogContent
        // eslint-disable-next-line no-restricted-syntax -- prediction 非 HL context，宽度以 Polymarket 稿为判官，不入 HL 弹窗档位（ADR-0166 例外）
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-[452px]"
        data-testid="prediction-withdraw-dialog"
      >
        <DialogHeader>
          <DialogTitle className="text-title text-center">
            <Trans>Withdraw</Trans>
          </DialogTitle>
        </DialogHeader>

        <WithdrawDialogBody />
      </DialogContent>
    </Dialog>
  );
}
