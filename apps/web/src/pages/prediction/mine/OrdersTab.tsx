/**
 * OrdersTab — My Predictions 的 **Orders tab**（照稿 `MPOrdersTab`）：列私有挂单 + 单撤 + 全撤。
 *
 * 🔴 **本 tab 打破本页零签名性质**（ADR-0071 / CONTEXT.md §Open Order）：挂单无公开 endpoint，光列表
 * 就要 L2 creds ⇒ **显式解锁**（用户点「View open orders」→ 一次签名 → 拉表）。解锁后 list/cancel/
 * cancelAll 全程零签名。判据串（先后有序）：
 *   会话解析中 → 骨架；DEV 覆盖 → 提示（挂单只认连接的钱包，非被看的地址）；未登录 → 连接钱包；
 *   未解锁 → 解锁 CTA；解锁中 → 骨架；出错 → 重试；空 → 「无挂单」；有 → 工具条 + 表。
 *
 * 🔴 **Cancel all 二次确认**（不可逆：队列位置丢、要重挂）；单撤不确认。撤单反馈走 `submitToast`。
 * 🔴 outcome 是任意字符串 ⇒ **中性配色，不猜 Yes/No**（同 PositionsTab 教训）。
 */
import type { ReactElement, ReactNode } from "react";
import { msg, ph } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { BookOpen, Clock, Wallet, X } from "lucide-react";

import type { PredictionOrder, UsePredictionOpenOrders } from "@sigla/prediction";
import { ratioToPercent, withThousands } from "@sigla/shared-kernel";
import { cn } from "@sigla/uikit";
import { confirm } from "@sigla/uikit/ui/alert-dialog";
import { Badge } from "@sigla/uikit/ui/badge";
import { Button } from "@sigla/uikit/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@sigla/uikit/ui/empty";
import { Skeleton } from "@sigla/uikit/ui/skeleton";
import { submitToast } from "@sigla/uikit/ui/submit-toast";

import { PredThumb } from "../PredThumb";
import { formatCents, formatUsd } from "./myPredictionsViewModel";
import { TableHeadCell } from "./TableHeadCell";

/** 照稿 `MP_ORDER_GRID`：Market / Side / Price / Filled / Total / Expiration / Action。 */
const GRID = "grid-cols-[minmax(0,2.2fr)_132px_88px_120px_104px_148px_92px]";

function StateSkeleton(): ReactElement {
  const { t } = useLingui();
  return (
    <div aria-busy="true" aria-label={t`Loading`} className="flex flex-col gap-2.5 p-4">
      {[0, 1, 2, 3, 4].map((row) => (
        <Skeleton key={row} className="h-9 w-full" />
      ))}
    </div>
  );
}

/** GTD 到期日（`Jun 30, 2026`）；Sigla 只造 GTC ⇒ 绝大多数走 until-cancelled 分支。 */
function ExpirationCell({
  order,
  locale,
}: {
  readonly order: PredictionOrder;
  readonly locale: string;
}) {
  return (
    <span className="text-muted-foreground inline-flex min-w-0 items-center gap-1.5">
      <Clock className="size-3.5 shrink-0" />
      <span className="text-muted-foreground/90 text-label truncate font-medium">
        {order.isUntilCancelled ? (
          <Trans>Until cancelled</Trans>
        ) : (
          new Intl.DateTimeFormat(locale, {
            month: "short",
            day: "numeric",
            year: "numeric",
          }).format(order.expirationMs!)
        )}
      </span>
    </span>
  );
}

function OrderRow({
  order,
  locale,
  onCancel,
  disabled,
}: {
  readonly order: PredictionOrder;
  readonly locale: string;
  readonly onCancel: (order: PredictionOrder) => void;
  readonly disabled: boolean;
}): ReactElement {
  // 进度条宽度 = 成交比例（0..1）夹到 0..100%。**纯展示**：toNumber 用于 CSS 宽度非金融运算。
  const pct = Math.min(100, Math.max(0, ratioToPercent(order.filledFraction).toNumber()));
  const buy = order.side === "BUY";

  return (
    <div className={cn("hover:bg-fill/50 grid items-center gap-3.5 px-4 py-[13px]", GRID)}>
      {/* market：稿子这里不可点（无跳转）——照稿保持静态。缺富化 → PredThumb 占位 + 无标题降级。 */}
      <span className="flex min-w-0 items-center gap-[11px]">
        <PredThumb imageUrl={order.icon} />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-foreground text-body truncate leading-[1.3] font-semibold">
            {/* 富化缺失时退 outcome（至少给个线索），绝不空着。 */}
            {order.title ?? order.outcome}
          </span>
          {order.subtitle && (
            <span className="text-muted-foreground text-label truncate font-medium">
              {order.subtitle}
            </span>
          )}
        </span>
      </span>

      {/* side + outcome。🔴 outcome 中性 badge（不猜 Yes/No）；side 用涨跌色是**方向语义**非结果语义。 */}
      <span className="flex min-w-0 items-center gap-2">
        <span className={cn("text-label font-bold", buy ? "text-long" : "text-short")}>
          {buy ? <Trans>Buy</Trans> : <Trans>Sell</Trans>}
        </span>
        <Badge variant="secondary" className="max-w-full truncate">
          {order.outcome}
        </Badge>
      </span>

      {/* 限价（美分） */}
      <span className="text-foreground text-body text-right font-mono font-semibold">
        {formatCents(order.price)}
      </span>

      {/* filled：数值 + 进度条 */}
      <span className="flex flex-col items-end gap-[5px]">
        <span
          className={cn(
            "text-body text-right font-mono font-semibold",
            order.isPartiallyFilled ? "text-foreground" : "text-muted-foreground",
          )}
        >
          {withThousands(order.sizeMatched.toFixed())}{" "}
          <span className="text-muted-foreground/70">
            / {withThousands(order.originalSize.toFixed())}
          </span>
        </span>
        <span className="bg-fill h-[3px] w-full max-w-[88px] overflow-hidden rounded-full">
          <span
            className={cn("block h-full rounded-full", order.isPartiallyFilled && "bg-primary")}
            style={{ width: `${pct}%` }}
          />
        </span>
      </span>

      {/* total */}
      <span className="text-foreground text-body text-right font-mono font-bold">
        {formatUsd(order.total)}
      </span>

      {/* expiration */}
      <ExpirationCell order={order} locale={locale} />

      {/* cancel（单撤不确认） */}
      <span className="flex justify-end">
        <Button
          type="button"
          size="small"
          variant="ghost"
          disabled={disabled}
          onClick={() => onCancel(order)}
          className="text-short hover:bg-short/10 text-label h-[30px] px-3 font-bold"
        >
          <Trans>Cancel</Trans>
        </Button>
      </span>
    </div>
  );
}

function LockedPanel({ onUnlock }: { readonly onUnlock: () => void }) {
  return (
    <Empty className="min-h-[380px]">
      <EmptyHeader>
        <BookOpen className="text-muted-foreground mx-auto mb-2 size-6" />
        <EmptyTitle>
          <Trans>View your open orders</Trans>
        </EmptyTitle>
        <EmptyDescription className="max-w-[380px]">
          {/* 诚实说清：光看列表就要一次签名（挂单是私有 CLOB 数据，无公开端点）。 */}
          <Trans>
            Your resting orders are private to Polymarket — verifying your wallet takes one
            signature this session. Cancelling afterwards needs no further signatures.
          </Trans>
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        {/* 无 loading 态：点击后 unlock() 立即翻 unlocked → 本面板卸载换成 StateSkeleton
            （外部钱包的签名等待由钱包弹窗自身呈现）。 */}
        <Button type="button" onClick={onUnlock}>
          <Trans>View open orders</Trans>
        </Button>
      </EmptyContent>
    </Empty>
  );
}

function InfoEmpty({
  icon,
  title,
  description,
  children,
}: {
  readonly icon: ReactNode;
  readonly title: ReactNode;
  readonly description: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <Empty className="min-h-[380px]">
      <EmptyHeader>
        {icon}
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription className="max-w-[380px]">{description}</EmptyDescription>
      </EmptyHeader>
      {children && <EmptyContent>{children}</EmptyContent>}
    </Empty>
  );
}

export function OrdersTab({
  view,
  isSignedOut,
  isSessionResolving,
  isDebugOverride,
  onConnect,
  locale,
}: {
  readonly view: UsePredictionOpenOrders;
  readonly isSignedOut: boolean;
  readonly isSessionResolving: boolean;
  readonly isDebugOverride: boolean;
  readonly onConnect: () => void;
  readonly locale: string;
}): ReactElement {
  const { t, i18n } = useLingui();
  const { orders } = view;

  const onCancel = (order: PredictionOrder): void => {
    void submitToast({
      loading: t`Cancelling order…`,
      run: () => view.cancel(order.id),
      resolve: () => ({ tone: "success", message: t`Order cancelled.` }),
      resolveError: () => t`Couldn't cancel the order. Please try again.`,
    });
  };

  const onCancelAll = async (): Promise<void> => {
    const ok = await confirm({
      title: t`Cancel all orders?`,
      description: i18n._(
        msg({
          message: `This cancels all ${ph({ count: orders.length })} open orders. Their queue position is lost and can't be undone.`,
        }),
      ),
      confirmText: t`Cancel all`,
      cancelText: t`Keep orders`,
      confirmProps: { variant: "destructive" },
    });
    if (!ok) return;
    void submitToast({
      loading: t`Cancelling all orders…`,
      run: () => view.cancelAll(),
      resolve: () => ({ tone: "success", message: t`All orders cancelled.` }),
      resolveError: () => t`Couldn't cancel all orders. Please try again.`,
    });
  };

  // —— 判据串（先后有序，见文件头）——
  if (isSessionResolving) return <StateSkeleton />;

  if (isDebugOverride) {
    return (
      <InfoEmpty
        icon={<Wallet className="text-muted-foreground mx-auto mb-2 size-6" />}
        title={<Trans>Orders follow your connected wallet</Trans>}
        description={
          <Trans>
            Open orders are private and can only be read for the wallet you signed in with — not the
            address you&apos;re viewing here.
          </Trans>
        }
      />
    );
  }

  if (isSignedOut) {
    return (
      <InfoEmpty
        icon={<Wallet className="text-muted-foreground mx-auto mb-2 size-6" />}
        title={<Trans>Connect your wallet</Trans>}
        description={<Trans>Connect a wallet to view and manage your open orders.</Trans>}
      >
        <Button type="button" onClick={onConnect}>
          <Trans>Connect wallet</Trans>
        </Button>
      </InfoEmpty>
    );
  }

  if (!view.unlocked) return <LockedPanel onUnlock={view.unlock} />;

  if (view.isLoading) return <StateSkeleton />;

  if (view.isError) {
    return (
      <InfoEmpty
        icon={<X className="text-warning mx-auto mb-2 size-6" />}
        title={<Trans>Couldn&apos;t load your orders</Trans>}
        description={<Trans>Verifying your wallet or fetching orders failed.</Trans>}
      >
        <Button type="button" variant="secondary" onClick={view.unlock}>
          <Trans>Try again</Trans>
        </Button>
      </InfoEmpty>
    );
  }

  if (orders.length === 0) {
    return (
      <InfoEmpty
        icon={<BookOpen className="text-muted-foreground mx-auto mb-2 size-6" />}
        title={<Trans>No open orders</Trans>}
        description={
          <Trans>
            Your resting limit orders will appear here. Place one from any market to get started.
          </Trans>
        }
      />
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {/* toolbar：N open orders + Cancel all */}
      <div className="flex items-center justify-between gap-3">
        <span className="text-muted-foreground text-body font-semibold">
          {/* 复数由 Lingui `<Plural>` 处理，别手拼 `order(s)`（9 个 locale 复数规则各异）。 */}
          <Plural value={orders.length} one="# open order" other="# open orders" />
        </span>
        <Button
          type="button"
          variant="secondary"
          size="small"
          disabled={view.isCancelling}
          leftIcon={<X className="size-3.5" />}
          onClick={() => void onCancelAll()}
          className="text-short text-body h-[34px] px-3.5 font-bold"
        >
          <Trans>Cancel all</Trans>
        </Button>
      </div>

      {/* table */}
      <div className="bg-card rounded-container overflow-hidden">
        <div className={cn("border-border grid gap-3.5 border-b px-4 py-[11px]", GRID)}>
          <TableHeadCell>
            <Trans context="prediction-market-column">Market</Trans>
          </TableHeadCell>
          <TableHeadCell>
            <Trans>Side</Trans>
          </TableHeadCell>
          <TableHeadCell align="right">
            <Trans>Price</Trans>
          </TableHeadCell>
          <TableHeadCell align="right">
            <Trans>Filled</Trans>
          </TableHeadCell>
          <TableHeadCell align="right">
            <Trans context="order-total">Total</Trans>
          </TableHeadCell>
          <TableHeadCell>
            <Trans>Expiration</Trans>
          </TableHeadCell>
          <TableHeadCell align="right">
            <Trans>Action</Trans>
          </TableHeadCell>
        </div>

        {orders.map((order, index) => (
          <div
            key={order.id}
            className={cn(index > 0 && "border-border border-t")}
            data-testid="prediction-order-row"
          >
            <OrderRow
              order={order}
              locale={locale}
              onCancel={onCancel}
              disabled={view.isCancelling}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
