/**
 * FundingFlowPrimitives — 资金流程（Deposit / Withdrawal Flow）阶段页共用原语（稿
 * `https://github.com/berthlab/berth/blob/design-legacy-final/docs/design-system/Berth/pc/deposit-flow.jsx`；ADR-0155、ADR-0156「阶段页共用同一套时间线 / 回执原语」）。
 *
 * 只管版式：金额卡、三步时间线、回执行、交易链接。文案、阶段、链接全部由各流程的阶段页传入，
 * 本文件不认识任何具体流程。充值（`deposit/`）与提现（`withdraw/`）两个面共用，故住区块根。
 */
import type { ReactNode } from "react";
import { Check, ExternalLink } from "lucide-react";

import { cn } from "@sigla/uikit/lib/utils";
import { Spinner } from "@sigla/uikit/ui/spinner";

function shortHash(hash: string): string {
  return `${hash.slice(0, 6)}…${hash.slice(-4)}`;
}

/** 缩写 hash + 外链图标的交易链接（新标签页打开区块浏览器）。 */
export function FundingFlowTxLink({
  href,
  hash,
  testId,
}: {
  href: string;
  hash: string;
  testId: string;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="text-muted-foreground hover:text-foreground text-label inline-flex items-center gap-1 font-mono"
      data-testid={testId}
    >
      {shortHash(hash)}
      <ExternalLink className="size-3" aria-hidden="true" />
    </a>
  );
}

function AssetMonogram({ asset }: { asset: string }) {
  return (
    <span
      aria-hidden="true"
      className="bg-fill-2 text-foreground text-body-lg flex size-8.5 shrink-0 items-center justify-center rounded-full"
    >
      {asset.slice(0, 1)}
    </span>
  );
}

/** 金额卡：资产首字母 + 已格式化金额 + 路线行（如「Arbitrum → Perp account」）。 */
export function FundingFlowAmountCard({
  asset,
  amount,
  route,
}: {
  asset: string;
  amount: string;
  route: ReactNode;
}) {
  return (
    <div className="bg-fill-2 rounded-container flex items-center gap-3 px-4 py-3.5">
      <AssetMonogram asset={asset} />
      <div className="flex min-w-0 flex-col">
        <span className="text-foreground text-headline font-mono leading-7">{amount}</span>
        <span className="text-muted-foreground text-label leading-4">{route}</span>
      </div>
    </div>
  );
}

export function FundingFlowTimeline({ children }: { children: ReactNode }) {
  return <ol className="flex flex-col px-0.5 pt-4.5">{children}</ol>;
}

export type FundingFlowStepState = "done" | "active" | "todo";

/** 时间线的一步：已完成打勾、进行中转圈、未开始灰点；`isWarning` 把标题转警示色（较慢态）。 */
export function FundingFlowTimelineStep({
  state,
  title,
  detail,
  isWarning = false,
  isLast = false,
  testId,
}: {
  state: FundingFlowStepState;
  title: ReactNode;
  detail: ReactNode;
  isWarning?: boolean;
  isLast?: boolean;
  testId: string;
}) {
  return (
    <li className="flex gap-3" data-testid={testId} data-state={state}>
      <div className="flex w-5.5 shrink-0 flex-col items-center">
        {state === "done" ? (
          <span className="bg-long text-on-fill flex size-5.5 items-center justify-center rounded-full">
            <Check className="size-3.5" aria-hidden="true" />
          </span>
        ) : state === "active" ? (
          <Spinner className="size-5" />
        ) : (
          <span className="bg-fill-2 size-5.5 rounded-full" />
        )}
        {isLast ? null : (
          <span
            className={cn(
              "my-1 min-h-4.5 w-0.5 flex-1 rounded-full",
              state === "done" ? "bg-long" : "bg-fill-2",
            )}
          />
        )}
      </div>
      <div className={cn("flex min-w-0 flex-col gap-0.5 pt-0.5", !isLast && "pb-3.5")}>
        <span
          className={cn(
            "text-body-lg leading-5",
            state === "todo" ? "text-muted-foreground" : "text-foreground",
            isWarning && "text-warning",
          )}
        >
          {title}
        </span>
        {detail === null ? null : (
          <span className="text-muted-foreground text-label leading-4">{detail}</span>
        )}
      </div>
    </li>
  );
}

/** 回执：一组 label / value 行，`className` 只用来给外层定位（如上边距）。 */
export function FundingFlowReceipt({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <dl
      className={cn(
        "bg-fill-2 rounded-container text-label flex w-full flex-col px-3.5 py-1.5 text-left",
        className,
      )}
    >
      {children}
    </dl>
  );
}

/**
 * 回执值的版式：`text` 普通文案；`mono` 金额 / 地址这类需要等宽对齐的值；
 * `link` 值本身是自带样式的交易链接（`FundingFlowTxLink`），外层不再加色。
 */
export type FundingFlowReceiptValueStyle = "text" | "mono" | "link";

const RECEIPT_VALUE_CLASS: Record<FundingFlowReceiptValueStyle, string | undefined> = {
  text: "text-foreground",
  mono: "text-foreground font-mono",
  link: undefined,
};

/** 回执的一行：label / value。 */
export function FundingFlowReceiptRow({
  label,
  valueStyle = "text",
  testId,
  children,
}: {
  label: ReactNode;
  valueStyle?: FundingFlowReceiptValueStyle;
  testId?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex justify-between gap-2.5 py-1.75">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={RECEIPT_VALUE_CLASS[valueStyle]} data-testid={testId}>
        {children}
      </dd>
    </div>
  );
}
