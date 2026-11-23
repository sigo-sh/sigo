/**
 * EnableTradingModal —— prediction 下单门的 setup 弹窗（**逐步显式同意**，ADR-0067 Addendum）。
 *
 * 之前点 Enable Trading 会直接连签、钱包弹窗瞬间糊脸，用户不知道自己在签什么。本窗把 setup 摊开：
 * 每步一个按钮、用户点一次签一步、签成打勾、全绿后收尾。
 *
 * 🔴 **清单恒渲染 setup 全集**，不在本次缺口里的直接渲染成 ✓ Done——
 * 自愈降级路径（只缺 approve）下用户看到「1 Deploy ✓ / 2 Approve 待签」，比甩一个孤零零的单步清楚。
 *
 * 🔴 **只画两步**：设计稿画了三步（中间那步是 L2 creds），但 creds 是**会话态**——做完下次冷启动
 * 就没了，画进「one-time setup」清单等于骗人（ADR-0067 决策 1 维持不变）。它照旧沉在提交路径惰性 derive。
 *
 * 签名在飞时禁止关窗（scrim / Esc / 右上角全禁），避免留半截 session。
 */
import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";
import { Check, ShieldCheck } from "lucide-react";

import type {
  PredictionOrderTicketSetup,
  PredictionSetupStep,
  PredictionSetupStepView,
} from "@sigla/prediction";
import { cn } from "@sigla/uikit/lib/utils";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";

export function EnableTradingModal({ setup }: { setup: PredictionOrderTicketSetup }): JSX.Element {
  // activeStep === null = 缺口全签完（缺口本身为空时不会开窗——门那时已是 Ready）。
  const allDone = setup.activeStep === null;

  return (
    <Dialog
      open={setup.isOpen}
      onOpenChange={(open) => {
        // 签名在飞时不许关（半截 session 会让下一次重开状态含糊）。
        if (!open && setup.canClose) setup.close();
      }}
    >
      <DialogContent
        showCloseButton={setup.canClose}
        // eslint-disable-next-line no-restricted-syntax -- prediction 非 HL context，宽度以 Polymarket 稿为判官，不入 HL 弹窗档位（ADR-0166 例外）
        className="sm:max-w-[424px]"
        data-testid="prediction-enable-trading-modal"
      >
        <DialogHeader>
          <DialogTitle className="text-title-lg">
            <Trans>Enable trading</Trans>
          </DialogTitle>
          <DialogDescription className="text-label">
            <Trans>
              A quick one-time setup unlocks trading on Polymarket. Your funds stay in your wallet.
            </Trans>
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col">
          {setup.steps.map((stepView, index) => (
            <SetupStepRow
              key={stepView.step}
              stepView={stepView}
              index={index}
              isLast={index === setup.steps.length - 1}
              setup={setup}
            />
          ))}
        </div>

        {allDone ? (
          <Button
            size="large"
            type="button"
            variant="primary"
            className="rounded-container text-title h-12 w-full font-bold"
            onClick={setup.close}
            data-testid="prediction-setup-start-trading"
          >
            <Trans>Start trading</Trans>
          </Button>
        ) : (
          <p className="text-muted-foreground text-label m-0 flex items-start gap-2 leading-normal">
            <ShieldCheck className="mt-px size-3.5 shrink-0" strokeWidth={2} />
            {/* user story 6：Polymarket 出 gas 是真事实，不说用户会先跑去准备 POL。 */}
            <Trans>
              Signatures are free and never move funds — Polymarket covers the gas. This setup only
              happens once.
            </Trans>
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** 一行 = 一步：左侧 rail（序号/打勾 + 连接线）+ 右侧标题/说明/动作按钮。 */
function SetupStepRow({
  stepView,
  index,
  isLast,
  setup,
}: {
  stepView: PredictionSetupStepView;
  index: number;
  isLast: boolean;
  setup: PredictionOrderTicketSetup;
}): JSX.Element {
  const { step, status } = stepView;
  const done = status === "done";
  const active = status === "active" || status === "pending";
  const busy = status === "pending";

  return (
    <div className="flex items-start gap-3.5">
      <div className="relative flex w-6.5 shrink-0 justify-center self-stretch">
        {!isLast && (
          <span
            className={cn(
              "absolute top-6.5 -bottom-0.5 w-0.5 rounded-full",
              done ? "bg-primary" : "bg-border",
            )}
          />
        )}
        <span
          className={cn(
            "text-label z-1 flex size-6.5 shrink-0 items-center justify-center rounded-full font-mono font-bold transition-colors",
            done
              ? "bg-primary text-primary-foreground"
              : active
                ? "bg-primary/16 text-primary ring-primary/18 ring-3"
                : "bg-fill-2 text-muted-foreground",
          )}
        >
          {done ? <Check className="size-3.5" strokeWidth={3} /> : index + 1}
        </span>
      </div>

      <div className={cn("flex flex-1 justify-between gap-3", isLast ? "pb-0" : "pb-5")}>
        <div className={cn("min-w-0", done || active ? "opacity-100" : "opacity-55")}>
          <p className="text-foreground text-body-lg m-0 mt-0.5 font-bold">
            <StepTitle step={step} />
          </p>
          <p className="text-muted-foreground text-label m-0 mt-0.5 leading-normal">
            <StepDescription step={step} />
          </p>
          {/* 错误挂在出错那一步下方——用户在哪步栽的一目了然。 */}
          {active && setup.error ? (
            <p className="text-destructive text-caption m-0 mt-1.5 leading-normal">
              {setup.error === "chainSwitchFailed" ? (
                <Trans>Switch your wallet to the Polygon network to continue.</Trans>
              ) : (
                <Trans>That step failed. Please try again.</Trans>
              )}
            </p>
          ) : null}
        </div>

        <div className="shrink-0">
          {done ? (
            <span className="text-success text-label inline-flex items-center gap-1.5 font-bold">
              <Check className="size-3.5" strokeWidth={3} />
              <Trans>Done</Trans>
            </span>
          ) : (
            <Button
              type="button"
              size="small"
              // 只有当前该签的那一步是 accent——未轮到的走中性，视线不分散（稿子的意图）。
              variant={active ? "primary" : "secondary"}
              disabled={!active}
              loading={busy}
              className="rounded-container h-8.5 min-w-20 font-bold"
              onClick={() => void setup.runNext()}
              data-testid={`prediction-setup-step-${step}`}
            >
              {busy ? <Trans>Signing</Trans> : <StepAction step={step} />}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function StepTitle({ step }: { step: PredictionSetupStep }): JSX.Element {
  return step === "deploy" ? (
    <Trans>Deploy account</Trans>
  ) : (
    <Trans comment="This approval includes pUSD allowances and outcome-token approvals for Polymarket exchange contracts.">
      Approve tokens for trading
    </Trans>
  );
}

function StepDescription({ step }: { step: PredictionSetupStep }): JSX.Element {
  return step === "deploy" ? (
    <Trans>Deploy your Polymarket account on-chain to start trading.</Trans>
  ) : (
    <Trans comment="pUSD is Polymarket's collateral token. Outcome tokens are the ERC-1155 position tokens; do not replace pUSD with USDC.">
      Allow Polymarket&apos;s exchange contracts to use pUSD and outcome tokens when your orders
      fill.
    </Trans>
  );
}

function StepAction({ step }: { step: PredictionSetupStep }): JSX.Element {
  return step === "deploy" ? <Trans>Deploy</Trans> : <Trans>Sign</Trans>;
}
