/**
 * EnableTradingExplainer —— Enable Trading 连签触发前的「签名说明窗」（account ui）。
 * CONTEXT「Enable Trading 说明窗」。
 *
 * 透明度开示（**非法务 gate、不持久化**）：用大白话讲清这次要签的两道授权各「为了什么」——
 * 授权 agent 代你下单、免逐单签名（动不了资金）+ 批准平台 builder fee（**明示数字**，读
 * networkConfig 单一源，改费率不漂）。确认后留窗显示签名进度，成功才关闭；失败留窗展示错误。
 *
 * 文案按钱包类型分叉（Q2=a）：内嵌钱包静默签（本窗即唯一签名界面）；外部钱包追加
 * 「钱包将弹出 2 次确认」提示——底层 2 次原生框我们盖不掉。
 *
 * jojo 稿（Trade.dc.html:1099）：竖向步骤条，每道授权带签名状态（待签 / 签名中 / 已批准），
 * 状态全由连签流程已有的 activeStep + isPending 派生，本窗不另起状态。
 *
 * 非静默签名器停在等切链 / 等签名时（如等手机确认），主按钮下挂「Cancel request」文字钮放弃这次等待（稿外增补，
 * 2026-09-29 大佬拍板位置）；放弃后按钮回到可确认，下方提示去钱包里拒掉旧请求。
 *
 * i18n（ADR-0059）：step 文案走 `<Trans>`（JSX 插值免 React Compiler bail）；按钮 / 错误的
 * 字符串位文案走 `i18n._(msg`…`)`（module-scope helper 收 i18n 参）。
 */
import type { JSX, ReactNode } from "react";
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { Check, Lock, Smartphone, Wallet } from "lucide-react";

import type {
  ApprovalStep,
  EnableTradingExplainerProps as HeadlessEnableTradingExplainerProps,
  WalletErrorKind,
  WalletOperationPhase,
} from "@sigla/account";
import { walletErrorKindOf } from "@sigla/account/shell";
import { cn } from "@sigla/uikit/lib/utils";
import { Alert, AlertDescription, AlertTitle } from "@sigla/uikit/ui/alert";
import { Button } from "@sigla/uikit/ui/button";
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from "@sigla/uikit/ui/dialog";
import { FlatDialogContent } from "@sigla/uikit/ui/flat";
import { Spinner } from "@sigla/uikit/ui/spinner";

import { platformRuntime } from "@/boot/platformRuntime";
import { usePhoneSignPending } from "@/platform/auth/paired-phone/usePhoneSignPending";
import { PresentationErrorMessage } from "@/platform/shell/PresentationErrorMessage";

import { walletErrorMessages } from "../walletErrorMessages";

export interface EnableTradingExplainerProps extends HeadlessEnableTradingExplainerProps {
  readonly portalContainer?: HTMLElement | null | undefined;
  /** master 是配对手机（ADR-0207）：整批一条请求发到手机，一次 Face ID 批完。 */
  readonly approvesOnPhone?: boolean;
}

export function EnableTradingExplainer({
  open,
  onOpenChange,
  onConfirm,
  signsSilently,
  steps,
  activeStep,
  phase,
  isPending,
  error,
  approvesOnPhone = false,
  needsDeposit,
  onOpenDeposit,
  canCancel,
  onCancel,
  cancelled,
  portalContainer,
}: EnableTradingExplainerProps): JSX.Element {
  const { i18n } = useLingui();
  // 手机态下请求一发出，进度与结局由「在手机上确认」弹窗接管（同一条请求），说明窗让位，免得叠两层。
  const phoneRequest = usePhoneSignPending();
  const handedOffToPhone =
    approvesOnPhone && (phoneRequest?.kind === "enableTrading" || phoneRequest?.kind === "renew");
  const maxFeeRate = platformRuntime.network.getBuilderMaxFeeRate(); // "0.05%"，单一源
  const minDeposit = platformRuntime.network.getMinDepositUsdc();

  // 各授权道的说明文案；实际展示哪几道、第几步由 steps 决定（NeedsBuilderFee 只一道）。
  const stepMeta: Record<ApprovalStep, StepCopy> = {
    agent: {
      title: <Trans>Authorize trading agent</Trans>,
      body: (
        <Trans comment="An API wallet is Hyperliquid's delegated trading signer; do not translate it as a generic software agent.">
          An API wallet submits orders for your account, so you don&apos;t sign each one.
        </Trans>
      ),
      // 权限边界：这把签名器能交易、改杠杆 / 逐仓保证金；划转与提现仍要主钱包。
      facts: [
        {
          allowed: true,
          text: <Trans>Place and cancel orders, adjust leverage and isolated margin</Trans>,
        },
        {
          allowed: false,
          text: approvesOnPhone ? (
            <Trans>Can’t withdraw or transfer — those are always approved on your phone</Trans>
          ) : (
            <Trans>Transfers and withdrawals still require your master wallet</Trans>
          ),
        },
      ],
    },
    builderFee: {
      title: <Trans>Approve builder fee</Trans>,
      body: (
        <Trans comment="Builder fee is charged on filled notional, not on order submission or total account value.">
          Allow Sigla to charge up to {maxFeeRate} of filled notional. Nothing is charged until an
          order fills.
        </Trans>
      ),
    },
  };
  const errorKind = walletErrorKindOf(error ? error : null);
  const dialogError =
    errorKind === null ? null : getDialogError(errorKind, needsDeposit, minDeposit, i18n);

  const confirmLabel = getConfirmLabel({
    activeStep,
    phase,
    signsSilently,
    approvesOnPhone,
    isPending,
    needsDeposit,
    hasDepositAction: Boolean(onOpenDeposit),
    hasError: Boolean(error),
    steps,
    i18n,
  });

  const handlePrimaryAction = () => {
    if (needsDeposit && onOpenDeposit) {
      onOpenChange(false);
      onOpenDeposit();
      return;
    }
    onConfirm();
  };

  return (
    <Dialog open={open && !handedOffToPhone} onOpenChange={onOpenChange}>
      <FlatDialogContent
        {...(portalContainer !== undefined ? { portalContainer } : {})}
        data-testid="enable-trading-explainer"
      >
        <DialogHeader>
          <DialogTitle>
            <Trans>Enable Trading</Trans>
          </DialogTitle>
          <DialogDescription className="text-pretty">
            <Trans>
              A one-time, {steps.length}-step authorization. After this, orders are signed
              automatically — no wallet prompt per trade.
            </Trans>
          </DialogDescription>
        </DialogHeader>

        <ol aria-label={i18n._(msg`Authorization steps`)} className="flex flex-col">
          {steps.map((s, i) => {
            const status = getStepStatus(i, steps, activeStep, isPending);
            return (
              <StepItem
                key={s}
                index={i + 1}
                status={status}
                statusText={getStepStatusText(status, phase, signsSilently, approvesOnPhone, i18n)}
                isLast={i === steps.length - 1}
                {...stepMeta[s]}
              />
            );
          })}
        </ol>

        {approvesOnPhone && (
          <div
            className="text-muted-foreground text-label flex items-start gap-2 leading-4"
            data-testid="enable-trading-explainer-phone-note"
          >
            <Smartphone className="mt-px size-3.5 shrink-0" />
            <span>
              {steps.length > 1 ? (
                <Trans>
                  Sigla sends one request to your phone. A single Face ID approves both.
                </Trans>
              ) : (
                <Trans>Sigla sends one request to your phone. Approve it with Face ID.</Trans>
              )}
            </span>
          </div>
        )}

        {!signsSilently && !approvesOnPhone && (
          <div className="text-muted-foreground text-label flex items-start gap-2 leading-4">
            <Wallet className="mt-px size-3.5 shrink-0" />
            <span>
              {steps.length > 1 ? (
                <Trans>Your wallet will ask you to confirm twice — approve both to finish.</Trans>
              ) : (
                <Trans>Your wallet will ask you to confirm once to finish.</Trans>
              )}
            </span>
          </div>
        )}

        {dialogError && (
          <Alert
            variant="destructive"
            data-testid="enable-trading-explainer-error"
            className="rounded-control px-3 py-2.5"
          >
            <AlertTitle>{dialogError.title}</AlertTitle>
            <AlertDescription className="text-label">
              <PresentationErrorMessage summary={dialogError.description} cause={error} />
              {errorKind === "agentLimitReached" && (
                <ManageApiWalletsLink onNavigate={() => onOpenChange(false)} />
              )}
            </AlertDescription>
          </Alert>
        )}

        <Button
          type="button"
          variant="primary"
          size="large"
          data-testid="enable-trading-explainer-confirm"
          loading={isPending}
          className="w-full"
          onClick={handlePrimaryAction}
        >
          {confirmLabel}
        </Button>

        {canCancel && (
          <Button
            type="button"
            variant="ghost"
            size="small"
            data-testid="enable-trading-explainer-cancel"
            className="justify-self-center"
            onClick={onCancel}
          >
            <Trans comment="Stops waiting for the pending wallet request in the Enable Trading dialog.">
              Cancel request
            </Trans>
          </Button>
        )}

        {cancelled && (
          <p
            data-testid="enable-trading-explainer-cancelled"
            className="text-muted-foreground text-label text-center leading-4 text-pretty"
          >
            {approvesOnPhone ? (
              <Trans>Request cancelled. If your phone still shows it, decline it there.</Trans>
            ) : (
              <Trans>Request cancelled. If your wallet still shows it, reject it there.</Trans>
            )}
          </p>
        )}
      </FlatDialogContent>
    </Dialog>
  );
}

type StepStatus = "idle" | "active" | "done";

/** 连签进行中：当前道之前的已批准、当前道签名中；未在签（含失败后）一律待签。 */
function getStepStatus(
  index: number,
  steps: ReadonlyArray<ApprovalStep>,
  activeStep: "idle" | ApprovalStep,
  isPending: boolean,
): StepStatus {
  if (!isPending || activeStep === "idle") return "idle";
  const activeIndex = steps.indexOf(activeStep);
  if (activeIndex < 0) return "idle";
  if (index < activeIndex) return "done";
  return index === activeIndex ? "active" : "idle";
}

function getStepStatusText(
  status: StepStatus,
  phase: WalletOperationPhase | null,
  signsSilently: boolean,
  approvesOnPhone: boolean,
  i18n: I18n,
): string | null {
  if (status === "done") return i18n._(msg({ message: "Approved", context: "approval-status" }));
  if (status === "idle") return null;
  if (phase === "submitting") return i18n._(msg`Submitting…`);
  if (approvesOnPhone) return i18n._(msg`On your phone`);
  return signsSilently ? i18n._(msg`Signing…`) : i18n._(msg`Confirm in wallet`);
}

interface ConfirmLabelParams {
  readonly activeStep: "idle" | ApprovalStep;
  readonly phase: WalletOperationPhase | null;
  readonly signsSilently: boolean;
  readonly approvesOnPhone: boolean;
  readonly isPending: boolean;
  readonly needsDeposit: boolean;
  readonly hasDepositAction: boolean;
  readonly hasError: boolean;
  readonly steps: ReadonlyArray<ApprovalStep>;
  readonly i18n: I18n;
}

function getConfirmLabel({
  activeStep,
  phase,
  signsSilently,
  approvesOnPhone,
  isPending,
  needsDeposit,
  hasDepositAction,
  hasError,
  steps,
  i18n,
}: ConfirmLabelParams): string {
  if (isPending) {
    if (activeStep === "idle") {
      return i18n._(msg`Enabling trading…`);
    }
    const index = steps.indexOf(activeStep);
    const position = index >= 0 ? index + 1 : 1;
    const total = steps.length || 1;
    // 哪一道由步骤条标出，按钮只报进度 i/N。
    const part = `${position}/${total}`;
    if (phase === "submitting") return i18n._(msg`Submitting… (${part})`);
    if (approvesOnPhone) return i18n._(msg`Waiting for your phone…`);
    if (signsSilently) return i18n._(msg`Enabling trading… (${part})`);
    if (phase === "switchingChain") {
      return i18n._(msg`Switch network in your wallet (${part})`);
    }
    if (phase === "awaitingSignature") return i18n._(msg`Confirm in your wallet (${part})`);
    return i18n._(msg`Enabling trading… (${part})`);
  }

  if (needsDeposit && hasDepositAction) return i18n._(msg`Deposit USDC`);
  if (hasError) return i18n._(msg`Retry`);
  return approvesOnPhone ? i18n._(msg`Send to my phone`) : i18n._(msg`Confirm & Enable`);
}

function getDialogError(
  errorKind: WalletErrorKind,
  needsDeposit: boolean,
  minDeposit: string,
  i18n: I18n,
): { title: string; description: string } {
  if (needsDeposit) {
    return {
      title: i18n._(msg`Account not activated`),
      description: i18n._(
        msg`Deposit at least ${minDeposit} USDC to activate your Hyperliquid account before enabling trading.`,
      ),
    };
  }
  return {
    title: i18n._(msg`Failed to enable trading`),
    description: i18n._(walletErrorMessages[errorKind]),
  };
}

interface StepCopy {
  readonly title: ReactNode;
  readonly body: ReactNode;
  readonly facts?: ReadonlyArray<{ readonly allowed: boolean; readonly text: ReactNode }>;
}

interface StepItemProps extends StepCopy {
  readonly index: number;
  readonly status: StepStatus;
  readonly statusText: string | null;
  readonly isLast: boolean;
}

function StepItem({
  index,
  status,
  statusText,
  isLast,
  title,
  body,
  facts,
}: StepItemProps): JSX.Element {
  return (
    <li
      aria-current={status === "active" ? "step" : undefined}
      className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-3"
    >
      <div className="flex flex-col items-center">
        <StepMarker index={index} status={status} />
        {!isLast && (
          <span
            className={cn("my-1 min-h-4 w-px flex-1", status === "done" ? "bg-long" : "bg-border")}
          />
        )}
      </div>
      <div className={cn("flex min-w-0 flex-col gap-1 pt-0.5", !isLast && "pb-5")}>
        <div className="flex items-center justify-between gap-3">
          <span className="text-foreground text-body-lg leading-5 font-medium">{title}</span>
          {statusText && (
            <span
              className={cn(
                "text-label shrink-0 leading-4",
                status === "done" ? "text-long" : "text-muted-foreground",
              )}
            >
              {statusText}
            </span>
          )}
        </div>
        <p className="text-muted-foreground text-label leading-4.5 text-pretty">{body}</p>
        {facts && facts.length > 0 && (
          <div className="bg-fill-2 rounded-container mt-1.5 grid gap-1.5 px-3 py-2.5">
            {facts.map((fact, i) => (
              <div key={i} className="text-label flex items-start gap-2 leading-4">
                {fact.allowed ? (
                  <Check className="text-long mt-px size-3.5 shrink-0" />
                ) : (
                  <Lock className="text-muted-foreground mt-px size-3.5 shrink-0" />
                )}
                <span className="text-foreground">{fact.text}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </li>
  );
}

function StepMarker({ index, status }: { index: number; status: StepStatus }): JSX.Element {
  if (status === "done") {
    return (
      <span className="bg-long/16 text-long flex size-6 shrink-0 items-center justify-center rounded-full">
        <Check className="size-3.5" strokeWidth={2.5} />
      </span>
    );
  }
  if (status === "active") {
    return (
      <span className="border-foreground flex size-6 shrink-0 items-center justify-center rounded-full border">
        <Spinner role="presentation" aria-hidden className="text-foreground size-3.5" />
      </span>
    );
  }
  return (
    <span className="border-border text-muted-foreground text-label flex size-6 shrink-0 items-center justify-center rounded-full border leading-4 tabular-nums">
      {index}
    </span>
  );
}

/** 名额满（SIGLA-1394）：错误态直达 API wallets 页，在那里撤掉一把再回来重试。只在该错误下挂载（读路由参数）。 */
function ManageApiWalletsLink({
  onNavigate,
}: {
  readonly onNavigate: () => void;
}): JSX.Element | null {
  const { locale } = useParams({ strict: false });
  if (locale === undefined) return null;
  return (
    <Button variant="outline" size="small" className="mt-2" asChild>
      <Link
        to="/$locale/api-wallets"
        params={{ locale }}
        data-testid="enable-trading-manage-api-wallets"
        onClick={onNavigate}
      >
        <Trans>Manage API wallets</Trans>
      </Link>
    </Button>
  );
}
