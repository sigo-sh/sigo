/**
 * `OrderConfirmFrame` —— perps / spot 下单确认弹窗共用的骨架（SIGLA-1095）。
 *
 * 布局对齐稿 `https://github.com/berthlab/berth/blob/design-legacy-final/docs/design-system/Berth/pc/order-confirm-modal.jsx`：抬头「标题 + Tag」→ 参数段 dense 行 →
 * 分割线 → 费用段（值是**本单预估金额**，费率档降为标签小字）→ 告警 / gas 脚注 / 不再提示 / 方向化 CTA。
 * 两个市场只各自拼「抬头 Tag」与「参数行」，其余整段共用，免得两份弹窗再次漂移。
 *
 * 「不再提示」勾选即写全局开关 `confirmBeforeOrder`、取消勾选写回（SIGLA-1031，对齐官方与其余确认入口）；
 * 勾选态直接读共享 store，与设置面 Order confirmation 开关双向同步。
 */
import type { JSX, ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import { formatWireQuote } from "@sigla/shared-kernel";
import { setConfirmBeforeOrder, useConfirmBeforeOrder } from "@sigla/trade-settings";
import { formatFeeRatePercent } from "@sigla/trading-kernel";
import { cn } from "@sigla/uikit/lib/utils";
import { Alert, AlertDescription } from "@sigla/uikit/ui/alert";
import { BuyButton, SellButton } from "@sigla/uikit/ui/buy-sell-button";
import { Checkbox } from "@sigla/uikit/ui/checkbox";
import { Dialog, DialogFooter, DialogHeader, DialogTitle } from "@sigla/uikit/ui/dialog";
import { FlatBadge, FlatDialogContent } from "@sigla/uikit/ui/flat";
import { Separator } from "@sigla/uikit/ui/separator";

import type { WriteSurfaceState } from "@/account/components/account-activity/useWriteSurfaceLifecycle";
import { WriteSurfaceNotice } from "@/account/components/account-activity/WriteSurfaceNotice";
import { ChaseLifecycleDescription } from "@/layout/chase/ChaseLifecycleDescription";

const TIF_LABEL = { Gtc: "GTC", Ioc: "IOC", Alo: "ALO" } as const;
const DASH = "--";

/** 内核定稿的本单费用投影（perps `OrderConfirmation.fee` 与 spot `SpotOrderConfirmation.fee` 同形）。 */
interface ConfirmFee {
  readonly tier: "maker" | "taker";
  readonly rate: string | undefined;
  readonly estimated: BigNumber | undefined;
}

interface OrderConfirmFrameProps {
  /** 本次尝试冻结的确认 view model 是否存在；false = 弹窗关闭（内容区随之不渲染）。 */
  readonly open: boolean;
  /** testid 前缀：`<prefix>-confirm-dialog` / `-confirm-tags` / `-confirm-fee` / `-result-unknown`。 */
  readonly testIdPrefix: "order" | "spot-order";
  readonly state: WriteSurfaceState;
  readonly side: "buy" | "sell";
  readonly title: ReactNode;
  /** 抬头 Tag 组（方向 / 类型 / TIF / 杠杆…），由各市场自己拼 {@link ConfirmTag}。 */
  readonly tags: ReactNode;
  /** 参数段 dense 行（{@link ConfirmRow}）。 */
  readonly children: ReactNode;
  /** 弹窗关闭（无确认 VM）时为 undefined，费用段随内容区一起不渲染。 */
  readonly fee: ConfirmFee | undefined;
  /** 费用金额的计价单位（perps 恒 USDC；spot 跟币对 quote）。 */
  readonly feeQuote: string | undefined;
  /** 费率小字精度：与本市场下单区 footer 同口径（perps 3 位、spot 4 位），确认页与 footer 印同一个数。 */
  readonly feeRateDigits: 3 | 4;
  /** 夹在费用段与 gas 脚注之间的业务告警（激进限价 / TWAP 价格边界…）。 */
  readonly notices?: ReactNode;
  /** 结果未知告警正文：各市场让用户去查的权威列表不同。 */
  readonly unknownDescription: ReactNode;
  readonly onConfirm: () => void;
  /** verify 态用户确认「我已核实」（ADR-0204）。 */
  readonly onVerified: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly portalContainer?: HTMLElement | null | undefined;
}

/** 抬头 Tag：方向档带涨跌色，其余中性填充（稿 `fieldBg` + `text2`，无描边）。 */
export function ConfirmTag({
  tone,
  children,
}: {
  tone?: "long" | "short";
  children: ReactNode;
}): JSX.Element {
  return (
    <FlatBadge
      className={cn(
        "bg-fill-2 text-muted-foreground",
        tone === "long" && "bg-long/15 text-long",
        tone === "short" && "bg-short/15 text-short",
      )}
    >
      {children}
    </FlatBadge>
  );
}

/** 生效 TIF Tag：内核给 null（市价 perps / TWAP）即不出。 */
export function ConfirmTifTag({ tif }: { tif: keyof typeof TIF_LABEL | null }): JSX.Element | null {
  if (tif === null) return null;
  return <ConfirmTag>{TIF_LABEL[tif]}</ConfirmTag>;
}

/**
 * Chase 生命周期说明：perps / spot 下单确认弹窗 `order.kind === "chase"` 时塞进 `notices`，
 * 签名前强制出现、不受 `ChaseRiskBanner` 隐藏偏好影响（SIGLA-1320）。正文与运行横幅 Details /
 * 订单类型 ⓘ 同源 {@link ChaseLifecycleDescription}，不另起第二份文案。
 */
export function ChaseLifecycleNotice(): JSX.Element {
  return (
    <Alert data-testid="confirm-chase-lifecycle">
      <AlertDescription>
        <ChaseLifecycleDescription />
      </AlertDescription>
    </Alert>
  );
}

/**
 * 摘要行：标签灰、值前景色、单位 / 备注灰（稿 Row 三段式，全 12px / 400）。
 * 长值（Scale 首末腿）允许换行，标签不收缩。
 */
export function ConfirmRow({
  label,
  value,
  sub,
  valueClassName,
  testId,
}: {
  label: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
  valueClassName?: string;
  testId?: string;
}): JSX.Element {
  return (
    <div className="flex items-baseline justify-between gap-3" data-testid={testId}>
      <span className="text-muted-foreground shrink-0 font-normal">{label}</span>
      <span className="flex min-w-0 items-baseline justify-end gap-1 text-right">
        <span className={cn("font-normal", valueClassName)}>{value}</span>
        {sub !== undefined && sub !== null && (
          <span className="text-muted-foreground text-label font-normal">{sub}</span>
        )}
      </span>
    </div>
  );
}

// 非零但不足一分印 `<0.01`：舍入后同样是 0.00，那和「零费用」不可区分。缺失印 --，不补 0。
function estimatedFeeText(value: BigNumber | undefined, quote: string): string {
  if (value === undefined) return DASH;
  if (value.gt(0) && value.lt("0.01")) return `<0.01 ${quote}`;
  return `${formatWireQuote(value)} ${quote}`;
}

// CTA 文案与下单面的提交按钮同款：方向已由抬头 Tag 与按钮涨跌色表达，不再重复印。
function confirmButtonLabel(state: WriteSurfaceState): ReactNode {
  if (state === "reconciling") return <Trans>Checking order status…</Trans>;
  return <Trans>Place Order</Trans>;
}

export function OrderConfirmFrame({
  open,
  testIdPrefix,
  state,
  side,
  title,
  tags,
  children,
  fee,
  feeQuote,
  feeRateDigits,
  notices,
  unknownDescription,
  onConfirm,
  onVerified,
  onOpenChange,
  portalContainer,
}: OrderConfirmFrameProps): JSX.Element {
  const { t } = useLingui();
  const isBusy = state === "confirming" || state === "reconciling";
  const ConfirmButton = side === "buy" ? BuyButton : SellButton;
  // 「不再提示」勾选即写共享开关（与平仓 / 反手 / mobile 及官方同口径）：本笔已在弹窗里照常走完，下一笔起生效。
  const dontAskAgain = !useConfirmBeforeOrder();

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!isBusy) onOpenChange(next);
      }}
    >
      <FlatDialogContent
        {...(portalContainer !== undefined ? { portalContainer } : {})}
        data-testid={`${testIdPrefix}-confirm-dialog`}
        data-submission-state={state}
        // 稿:882：超高时弹窗内滚动（max-h = 视口 − 48）
        className="max-h-[calc(100dvh-3rem)] overflow-y-auto"
        showCloseButton={!isBusy}
        onEscapeKeyDown={(event) => {
          if (isBusy) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (isBusy) event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {open && (
            <div className="flex flex-wrap gap-1.5" data-testid={`${testIdPrefix}-confirm-tags`}>
              {tags}
            </div>
          )}
        </DialogHeader>

        {open && fee !== undefined && feeQuote !== undefined && (
          <>
            <div className="text-label flex flex-col gap-3">{children}</div>
            <Separator />
            {/* 费用段：值是本单预估费用金额，费率档降级成标签里的小字——只报费率回答不了「这笔要花多少钱」。
                chase 成交价不可知 ⇒ 内核不给预估费用，缺席即印 --。 */}
            <div className="text-label leading-4">
              <ConfirmRow
                label={
                  <>
                    <Trans>Fees</Trans>
                    <span className="text-muted-foreground text-label ml-1.5 font-normal">
                      {formatFeeRatePercent(fee.rate, feeRateDigits)}{" "}
                      {fee.tier === "maker" ? t`maker` : t`taker`}
                    </span>
                  </>
                }
                value={estimatedFeeText(fee.estimated, feeQuote)}
                valueClassName="text-muted-foreground"
                testId={`${testIdPrefix}-confirm-fee`}
              />
            </div>
            {notices}
            <p className="text-muted-foreground text-label">
              <Trans>No gas fees. The order confirms within seconds.</Trans>
            </p>
          </>
        )}
        <WriteSurfaceNotice
          state={state}
          testIdPrefix={testIdPrefix}
          unknownDescription={unknownDescription}
          onVerified={onVerified}
          onClose={() => {
            onOpenChange(false);
          }}
        />
        <label className="text-label flex cursor-pointer items-center gap-2">
          <Checkbox
            data-testid="confirm-dont-ask"
            checked={dontAskAgain}
            onCheckedChange={(c) => {
              setConfirmBeforeOrder(c !== true);
            }}
          />
          <span>
            <Trans>Don&apos;t show this again</Trans>
          </span>
        </label>
        <DialogFooter>
          <ConfirmButton
            type="button"
            data-testid="confirm-submit"
            loading={isBusy}
            disabled={state === "unknown"}
            onClick={onConfirm}
          >
            {confirmButtonLabel(state)}
          </ConfirmButton>
        </DialogFooter>
      </FlatDialogContent>
    </Dialog>
  );
}
