// 停止弹窗（SIGLA-1882，稿 `web-deployment` 的 dialog=stop|close-failed|cancel-failed）：模拟按最近一根 15m 收盘价平仓；实盘有仓位时
// 二选一——平仓后停（默认）/ 保留仓位后停，空仓只撤开仓单再停。停不下来时整窗换成失败态：没平干净（CLOSE_FAILED，可改选保留）、
// 撤单没确认（CANCEL_FAILED）、模拟一小时内没有 15m 收盘（NO_PRICE），部署都照常运行，「Try again」原样重试。失败的金额 / 时刻
// 不在错误里（D6），这里只说状况。
import { useState } from "react";
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import {
  useStopDeployment,
  type Deployment,
  type DeploymentAccount,
  type LiveStopPosition,
  type StrategyErrorInfo,
  type StrategyOwnerSession,
} from "@sigla/strategy";
import { readStrategyError } from "@sigla/strategy/shell";
import { Badge } from "@sigla/uikit/ui/badge";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldTitle,
} from "@sigla/uikit/ui/field";
import { RadioGroup, RadioGroupItem } from "@sigla/uikit/ui/radio-group";

import { lifecycleFailure } from "@/platform/strategy/strategyCopy";

import { positionLabel } from "./deploymentCopy";
import { DialogRows } from "./deploymentDialogParts";

interface StopFailure {
  readonly kind: "close_failed" | "cancel_failed" | "other";
  readonly title: string;
  readonly line: string;
  /** 部署还在跑（撤单失败 / 没有收盘价）时给一行「Deployment · Still running」。 */
  readonly stillRunning: boolean;
}

function stopFailure(i18n: I18n, info: StrategyErrorInfo): StopFailure {
  switch (info.code) {
    case "CLOSE_FAILED":
      return {
        kind: "close_failed",
        title: i18n._(msg`Couldn’t close the position`),
        line: i18n._(msg`Only part of the close filled. Exit orders protect what’s left.`),
        stillRunning: true,
      };
    case "CANCEL_FAILED":
      return {
        kind: "cancel_failed",
        title: i18n._(msg`Couldn’t cancel open entry orders`),
        line: i18n._(msg`Hyperliquid didn’t confirm the cancel. Nothing changed.`),
        stillRunning: true,
      };
    case "NO_PRICE":
      return {
        kind: "other",
        title: i18n._(msg`Couldn’t stop yet`),
        line: i18n._(msg`No 15m close in the last hour to settle at. Try again shortly.`),
        stillRunning: true,
      };
    default:
      return {
        kind: "other",
        title: i18n._(msg`Couldn’t stop the deployment`),
        line: lifecycleFailure(i18n, info),
        stillRunning: false,
      };
  }
}

export function StopDialog({
  session,
  deployment,
  account,
  name,
  onClose,
}: {
  readonly session: StrategyOwnerSession;
  readonly deployment: Deployment;
  readonly account: DeploymentAccount;
  readonly name: string;
  readonly onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  const stop = useStopDeployment(session);
  const [choice, setChoice] = useState<LiveStopPosition>("close");
  const [failure, setFailure] = useState<StopFailure | null>(null);
  const live = deployment.mode === "live";
  const { position } = account;
  const held =
    position === null
      ? null
      : positionLabel(i18n, position.direction, position.size, deployment.config.coin);
  const choose = live && held !== null;
  const choices: readonly { key: LiveStopPosition; label: string; desc: string }[] =
    held === null
      ? []
      : [
          {
            key: "close",
            label: t`Close position & stop`,
            desc: i18n._(
              msg({ message: `Closes the ${ph({ position: held })} position at market.` }),
            ),
          },
          {
            key: "keep",
            label: t`Keep position & stop`,
            desc: t`Position, exit orders and the safety stop stay on Hyperliquid.`,
          },
        ];

  const submit = (positionChoice: LiveStopPosition) => {
    setFailure(null);
    void stop
      .mutateAsync({ deploymentId: deployment.id, ...(live ? { position: positionChoice } : {}) })
      .then(onClose, (error: unknown) => setFailure(stopFailure(i18n, readStrategyError(error))));
  };

  if (failure !== null) {
    return (
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent data-testid="deployment-stop-failed-dialog">
          <DialogHeader>
            <DialogTitle>{failure.title}</DialogTitle>
            <DialogDescription>{failure.line}</DialogDescription>
          </DialogHeader>
          {failure.stillRunning ? (
            <DialogRows rows={[{ label: t`Deployment`, value: t`Still running` }]} />
          ) : null}
          <DialogFooter>
            {failure.kind === "close_failed" ? (
              <Button
                variant="secondary"
                disabled={stop.isPending}
                onClick={() => {
                  setChoice("keep");
                  submit("keep");
                }}
                data-testid="deployment-stop-keep-instead"
              >
                {t`Keep position & stop`}
              </Button>
            ) : (
              <Button variant="secondary" onClick={onClose}>
                {t({ message: "Close", context: "dialog-action" })}
              </Button>
            )}
            <Button
              variant="destructive"
              loading={stop.isPending}
              onClick={() => submit(choice)}
              data-testid="deployment-stop-retry"
            >
              {t`Try again`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent data-testid="deployment-stop-dialog">
        <DialogHeader>
          <DialogTitle>{i18n._(msg({ message: `Stop ${ph({ name })}?` }))}</DialogTitle>
          <DialogDescription>
            {choose
              ? i18n._(
                  msg({
                    message: `Can’t be resumed. Choose what happens to your ${ph({ position: held })} position.`,
                  }),
                )
              : live
                ? t`Cancels this deployment’s open entry orders and stops. Can’t be resumed.`
                : t`Closes the paper position at the latest 15m close. Can’t be resumed.`}
          </DialogDescription>
        </DialogHeader>
        {choose ? (
          <RadioGroup
            value={choice}
            onValueChange={(value) => {
              if (value === "close" || value === "keep") setChoice(value);
            }}
            className="gap-2"
            aria-label={t`What happens to the position`}
          >
            {choices.map((item) => {
              const id = `deployment-stop-${item.key}`;
              return (
                <FieldLabel key={item.key} htmlFor={id}>
                  <Field orientation="horizontal">
                    <RadioGroupItem id={id} value={item.key} data-testid={id} />
                    <FieldContent>
                      <FieldTitle className="text-foreground">
                        {item.label}
                        {item.key === "close" ? <Badge>{t`Default`}</Badge> : null}
                      </FieldTitle>
                      <FieldDescription>{item.desc}</FieldDescription>
                    </FieldContent>
                  </Field>
                </FieldLabel>
              );
            })}
          </RadioGroup>
        ) : null}
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            {t`Cancel`}
          </Button>
          <Button
            variant="destructive"
            loading={stop.isPending}
            onClick={() => submit(choice)}
            data-testid="deployment-stop-confirm"
          >
            {choose
              ? (choices.find((item) => item.key === choice)?.label ?? t`Stop deployment`)
              : t`Stop deployment`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
