/**
 * PredictionDepositDialog — Polymarket 充值弹窗的**入口件**（ADR-0081）。
 *
 * 充值曾是 `/prediction/deposit` 整页路由：用户在 mine 页点 Deposit，**整个页面被换掉**——正在看的
 * 持仓列表、填了一半的下单票据，全没了。而充值本身是个**十几秒的旁支动作**（实测跨链 < 30 秒）。
 * ⇒ 收进弹窗，从两个既有入口原地拉起，关掉即回到原处。
 *
 * 📌 **住区块根是两道机器闸夹出来的落点**，不是随手放的：
 * - `package-by-feature/no-sibling-face-import`（lint error）不许 `mine/` 与 `detail/` 引 `deposit/`；
 * - `arch:dir-shape` 要求区块根文件有 **≥2 个面消费者**——本件正好被 `mine/` + `detail/trading/` 消费。
 * 它的私有内部件住同名 `deposit/` 子目录（**区块根文件引任意后代是 lint 规则明文放行的**）。
 * ⇒ **两个入口必须同时存在**：只剩一个消费者时探针会红，那不是探针挑剔，是「这件不该在根上」的信号。
 *
 * 🔴 **全部数据 hook 在 `DepositDialogBody` 里、不在这一层**：Radix 关窗即卸载 ⇒ 不开窗就不发
 * `POST /deposit`（有副作用的写请求）。提到本层 = 「每次进页面都申请一次地址」的纯新增回归。
 *
 * 稿子头部左侧那个返回 chevron **不实现**——它与右上角 ✕ 调同一个 handler，却暗示「有上一步」。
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

import { DepositDialogBody } from "./deposit/DepositDialogBody";

export function PredictionDepositDialog({
  /** 拉起弹窗的按钮——由各入口自带形态（mine 页主色按钮 / 票据的 ➕ 图标钮）。 */
  trigger,
}: {
  readonly trigger: ReactNode;
}): ReactElement {
  // 开关态**不提升**：没有任何外部方需要读它，受控只会多一份可漂的状态（Radix 自管即可）。
  return (
    <Dialog>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      {/*
        宽度贴稿 452px（对齐既有 `EnableTradingModal` 的写法）。关闭 = ✕ / Esc / 点遮罩，Radix 自带。
        ⚠️ `max-h` + 自滚是必需的：本窗比 uikit 现有弹窗都高（QR + 地址 + details ≈ 600px），
        而 `DialogContent` 本身**不管高度**——矮视口下会把标题与 ✕ 顶出屏幕外（实测撞到）。
      */}
      <DialogContent
        // eslint-disable-next-line no-restricted-syntax -- prediction 非 HL context，宽度以 Polymarket 稿为判官，不入 HL 弹窗档位（ADR-0166 例外）
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-[452px]"
        data-testid="prediction-deposit-dialog"
      >
        <DialogHeader>
          <DialogTitle className="text-title text-center">
            <Trans>Deposit</Trans>
          </DialogTitle>
        </DialogHeader>

        <DepositDialogBody />
      </DialogContent>
    </Dialog>
  );
}
