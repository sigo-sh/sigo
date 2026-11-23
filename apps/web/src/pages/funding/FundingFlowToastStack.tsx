/**
 * FundingFlowToastStack — 资金流程（Deposit / Withdrawal Flow）共用的右下角常驻 toast 宿主
 * （稿 `https://github.com/berthlab/berth/blob/design-legacy-final/docs/design-system/Berth/pc/deposit-flow.jsx` 的 `PCDepositToast`；ADR-0155、ADR-0156 决策 6）。
 *
 * 每种流程至多一条，按传入顺序堆叠、互不遮挡；各流程只负责把自己的 Flow 投影成一条
 * `FundingFlowToastItem`，本组件不认识任何具体流程。
 *
 * 不复用 `@sigla/uikit` 的 sonner toast：sonner 是命令式 fire-and-forget，把一条持久 store 投影上去
 * 得在 effect 里逐阶段 show / update / dismiss；且它的 `onDismiss` 在程序化 dismiss（弹窗打开时隐藏）
 * 时同样触发，分不出「用户手动关掉」；再者常驻条目会和下单等瞬时 toast 挤进同一个折叠牌堆被压住。
 * 视觉 token 跟 sonner toast 对齐（card 面 / border / overlay 阴影 / 12px 圆角）。
 */
import { useState, type ReactNode } from "react";
import { useLingui } from "@lingui/react/macro";
import { AlertTriangle, Check, X } from "lucide-react";

import { Button } from "@sigla/uikit/ui/button";
import { Spinner } from "@sigla/uikit/ui/spinner";

export type FundingFlowKind = "deposit" | "withdraw";

export interface FundingFlowToastItem {
  /** 流程种类；同种至多一条，也是该条的 React key。 */
  readonly kind: FundingFlowKind;
  /**
   * 手动关掉的作用域：关掉后只要 scope 不变就不再显示，scope 变了（如 入账中 → 已到账）重新出现。
   * 流程结束（条目消失）即清空——下一条流程从头显示。
   */
  readonly dismissScope: string;
  /** 进行中转圈 / 已完成对勾 / 需要用户处理（如提现无法确认）警示。 */
  readonly tone: "progress" | "success" | "warning";
  readonly title: ReactNode;
  readonly description: ReactNode;
  /** 对应弹窗开着时隐藏（弹窗本身就在展示同一条流程）。 */
  readonly isHidden: boolean;
  /** 点击 toast：打开对应弹窗，显示当前进度。 */
  readonly onOpen: () => void;
}

function FundingFlowToast({ item }: { item: FundingFlowToastItem }) {
  const { t } = useLingui();
  // 条目隐藏时组件仍挂着，手动关掉的记录不会因为开合弹窗而丢；流程结束条目卸载，记录随之清空。
  const [dismissedScope, setDismissedScope] = useState<string | null>(null);
  if (item.isHidden || dismissedScope === item.dismissScope) return null;

  return (
    <div
      className="bg-card border-border shadow-overlay rounded-container pointer-events-auto relative w-full border sm:w-80"
      data-testid={`funding-flow-toast-${item.kind}`}
      data-tone={item.tone}
    >
      {/* eslint-disable-next-line no-restricted-syntax -- 整张卡片是点击区（稿 PCDepositToast 整卡 onClick），uikit Button 的尺寸 / 居中 / 单行预设都得逐条覆盖掉 */}
      <button
        type="button"
        onClick={item.onOpen}
        className="rounded-container flex w-full items-center gap-3 py-3 pr-11 pl-3.5 text-left"
        data-testid={`funding-flow-toast-${item.kind}-open`}
      >
        {item.tone === "success" ? (
          <span className="bg-long/15 text-long flex size-7.5 shrink-0 items-center justify-center rounded-full">
            <Check className="size-4" aria-hidden="true" />
          </span>
        ) : item.tone === "warning" ? (
          <span className="bg-warning/15 text-warning flex size-7.5 shrink-0 items-center justify-center rounded-full">
            <AlertTriangle className="size-4" aria-hidden="true" />
          </span>
        ) : (
          <span className="flex size-7.5 shrink-0 items-center justify-center">
            <Spinner className="size-5.5" />
          </span>
        )}
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-foreground text-body-lg truncate leading-5 font-medium">
            {item.title}
          </span>
          <span className="text-muted-foreground text-label leading-4">{item.description}</span>
        </span>
      </button>
      <Button
        variant="ghost"
        size="small"
        iconOnly
        aria-label={t`Dismiss`}
        onClick={() => setDismissedScope(item.dismissScope)}
        className="text-muted-foreground absolute top-1/2 right-2.5 -translate-y-1/2"
        data-testid={`funding-flow-toast-${item.kind}-dismiss`}
      >
        <X className="size-3.5" aria-hidden="true" />
      </Button>
    </div>
  );
}

export function FundingFlowToastStack({ items }: { items: readonly FundingFlowToastItem[] }) {
  const { t } = useLingui();
  return (
    // 层级压在模态之下：别的资金弹窗开着时它在遮罩后面，不抢焦点。窄屏抬高一截，让开 H5 底部下单条。
    <section
      aria-label={t`Funding progress`}
      aria-live="polite"
      className="pointer-events-none fixed right-4 bottom-[calc(env(safe-area-inset-bottom)+72px)] left-4 z-[calc(var(--z-modal)-10)] flex flex-col items-end gap-2 sm:bottom-5 sm:left-auto"
    >
      {items.map((item) => (
        <FundingFlowToast key={item.kind} item={item} />
      ))}
    </section>
  );
}
