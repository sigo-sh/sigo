// 部署页的生命周期弹窗（SIGLA-1882，稿 `web-deployment` 的 dialog=pause|resume|switch|phone-only）：暂停（两种模式）、恢复与换版本
//（只给模拟）、「去手机上做」（实盘的恢复 / 换版本 / 按交易所仓位继续，spec §11.7——web 从不调这几个写接口，服务端万一回 403
// `PHONE_ONLY` 也落到这里）。停止在 `StopDialog`。写失败留在弹窗里给一句（错误码 → 文案）。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Smartphone } from "lucide-react";

import { formatClockTime, formatDate } from "@sigla/shared-kernel";
import {
  usePauseDeployment,
  useResumeDeployment,
  useSwitchDeploymentVersion,
  type Deployment,
  type DeploymentAccount,
  type StrategyOwnerSession,
  type StrategyVersionSummary,
} from "@sigla/strategy";
import { nextCandleCloseOf, readStrategyError } from "@sigla/strategy/shell";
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
import { DialogRows, FailureAlert } from "./deploymentDialogParts";
import { StopDialog } from "./StopDialog";

export type DeploymentDialog =
  | { readonly kind: "pause" }
  | { readonly kind: "resume" }
  | { readonly kind: "switch" }
  | { readonly kind: "stop" }
  | { readonly kind: "phone"; readonly action: "resume" | "switch" };

interface DialogSubject {
  readonly session: StrategyOwnerSession;
  readonly deployment: Deployment;
  readonly account: DeploymentAccount;
  readonly name: string;
  readonly onClose: () => void;
}

function PauseDialog({ session, deployment, account, name, onClose }: DialogSubject) {
  const { t, i18n } = useLingui();
  const pause = usePauseDeployment(session);
  const [failure, setFailure] = useState<string | null>(null);
  const live = deployment.mode === "live";
  const { position } = account;
  // 暂停会怎样写进正文一句（弹窗正文不放 ⓘ，2026-11-18 策略 UI 评审第 1 批）；空仓时不提仓位
  const effect =
    position === null
      ? t`Unfilled entry orders are canceled.`
      : i18n._(
          msg({
            message: `Unfilled entry orders are canceled; the ${ph({ position: positionLabel(i18n, position.direction, position.size, deployment.config.coin) })} position and its exit orders stay.`,
          }),
        );
  const submit = () => {
    setFailure(null);
    void pause.mutateAsync(deployment.id).then(onClose, (error: unknown) => {
      setFailure(lifecycleFailure(i18n, readStrategyError(error)));
    });
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        data-testid="deployment-pause-dialog"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{i18n._(msg({ message: `Pause ${ph({ name })}?` }))}</DialogTitle>
          <DialogDescription>
            {live
              ? t`No new orders until you resume it on your phone.`
              : t`It stops running until you resume it.`}{" "}
            {effect}
          </DialogDescription>
        </DialogHeader>
        <FailureAlert failure={failure} />
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            {t`Cancel`}
          </Button>
          <Button
            variant="primary"
            loading={pause.isPending}
            onClick={submit}
            data-testid="deployment-pause-confirm"
          >
            {t`Pause`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ResumeDialog({
  session,
  deployment,
  account,
  name,
  versionNumber,
  onClose,
  onPhoneOnly,
}: DialogSubject & {
  readonly versionNumber: number | null;
  readonly onPhoneOnly: () => void;
}) {
  const { t, i18n } = useLingui();
  const resume = useResumeDeployment(session);
  const [openedAt] = useState(() => Date.now());
  const [failure, setFailure] = useState<string | null>(null);
  const { config } = deployment;
  const { position } = account;
  const nextClose = nextCandleCloseOf(config.interval, openedAt);
  const submit = () => {
    setFailure(null);
    void resume.mutateAsync({ deploymentId: deployment.id }).then(onClose, (error: unknown) => {
      const info = readStrategyError(error);
      if (info.code === "PHONE_ONLY") onPhoneOnly();
      else setFailure(lifecycleFailure(i18n, info));
    });
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        data-testid="deployment-resume-dialog"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{i18n._(msg({ message: `Resume ${ph({ name })}?` }))}</DialogTitle>
          <DialogDescription>
            {i18n._(
              msg({
                message: `Trades again from the next ${ph({ interval: config.interval })} close.`,
              }),
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogRows
          rows={[
            { label: t`Version`, value: versionNumber === null ? "—" : `v${versionNumber}` },
            {
              label: t`Position`,
              value:
                position === null
                  ? t`No position`
                  : positionLabel(i18n, position.direction, position.size, config.coin),
            },
            {
              label: t`Next close`,
              value: formatClockTime(nextClose, i18n.locale),
            },
          ]}
        />
        <FailureAlert failure={failure} />
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            {t`Cancel`}
          </Button>
          <Button
            variant="primary"
            loading={resume.isPending}
            onClick={submit}
            data-testid="deployment-resume-confirm"
          >
            {t`Resume`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SwitchDialog({
  session,
  deployment,
  versions,
  onClose,
  onPhoneOnly,
}: Omit<DialogSubject, "account" | "name"> & {
  /** 策略的全部版本（先旧后新）。 */
  readonly versions: readonly StrategyVersionSummary[];
  readonly onPhoneOnly: () => void;
}) {
  const { t, i18n } = useLingui();
  const switchVersion = useSwitchDeploymentVersion(session);
  const newestFirst = [...versions].reverse();
  const [selected, setSelected] = useState(
    () => newestFirst.find((version) => version.id !== deployment.versionId)?.id ?? "",
  );
  const [failure, setFailure] = useState<string | null>(null);
  const target = newestFirst.find(
    (version) => version.id === selected && version.id !== deployment.versionId,
  );
  const { interval } = deployment.config;
  const submit = () => {
    if (target === undefined) return;
    setFailure(null);
    void switchVersion
      .mutateAsync({ deploymentId: deployment.id, versionId: target.id })
      .then(onClose, (error: unknown) => {
        const info = readStrategyError(error);
        if (info.code === "PHONE_ONLY") onPhoneOnly();
        else setFailure(lifecycleFailure(i18n, info));
      });
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        data-testid="deployment-switch-dialog"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{t`Switch version`}</DialogTitle>
          <DialogDescription>
            {i18n._(
              msg({
                message: `Takes over at the next ${ph({ interval })} close. The position carries over; unfilled entry orders are canceled and exit orders stay until the new version replaces them.`,
              }),
            )}
          </DialogDescription>
        </DialogHeader>
        <RadioGroup
          value={selected}
          onValueChange={setSelected}
          className="gap-2"
          aria-label={t`Version`}
          data-testid="deployment-switch-versions"
        >
          {newestFirst.map((version) => {
            const running = version.id === deployment.versionId;
            const id = `deployment-switch-${version.id}`;
            return (
              <FieldLabel key={version.id} htmlFor={id}>
                <Field orientation="horizontal" data-disabled={running}>
                  <RadioGroupItem id={id} value={version.id} disabled={running} />
                  <FieldContent>
                    <FieldTitle className="text-foreground">
                      {`v${version.number}`}
                      {running ? <Badge>{t`Running now`}</Badge> : null}
                    </FieldTitle>
                    <FieldDescription>
                      {i18n._(
                        msg({
                          message: `Saved ${ph({ date: formatDate(version.createdAt, i18n.locale) })}`,
                        }),
                      )}
                    </FieldDescription>
                  </FieldContent>
                </Field>
              </FieldLabel>
            );
          })}
        </RadioGroup>
        <FailureAlert failure={failure} />
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            {t`Cancel`}
          </Button>
          <Button
            variant="primary"
            disabled={target === undefined}
            loading={switchVersion.isPending}
            onClick={submit}
            data-testid="deployment-switch-confirm"
          >
            {target === undefined
              ? t`No other version`
              : i18n._(msg({ message: `Switch to v${ph({ number: target.number })}` }))}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 实盘的恢复 / 换版本只在手机上做：说去哪儿找，暂停 / 停止这里也能做。 */
function PhoneOnlyDialog({
  action,
  name,
  onClose,
}: {
  readonly action: "resume" | "switch";
  readonly name: string;
  readonly onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="sm" data-testid="deployment-phone-only-dialog">
        <Smartphone className="text-muted-foreground size-6" aria-hidden="true" />
        <DialogHeader>
          <DialogTitle>
            {action === "resume" ? t`Resume on your phone` : t`Switch versions on your phone`}
          </DialogTitle>
          <DialogDescription>
            {action === "resume"
              ? t`Resuming places real orders again, so confirm it in the Sigla app.`
              : t`Live deployments switch versions in the Sigla app.`}
          </DialogDescription>
        </DialogHeader>
        <div className="bg-fill-3 rounded-container text-label flex flex-col gap-0.5 px-3 py-2.5">
          <span>
            {i18n._(msg({ message: `On your phone: Sigla › Bot › Strategies › ${ph({ name })}` }))}
          </span>
          <span className="text-muted-foreground">{t`You can pause or stop it from here.`}</span>
        </div>
        <DialogFooter>
          <Button variant="primary" onClick={onClose} data-testid="deployment-phone-only-ok">
            {t`Got it`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 按当前打开的是哪一个渲染对应弹窗。 */
export function DeploymentDialogHost({
  dialog,
  onDialogChange,
  session,
  deployment,
  account,
  name,
  versions,
  versionNumber,
}: {
  readonly dialog: DeploymentDialog | null;
  readonly onDialogChange: (dialog: DeploymentDialog | null) => void;
  readonly session: StrategyOwnerSession;
  readonly deployment: Deployment;
  readonly account: DeploymentAccount;
  readonly name: string;
  readonly versions: readonly StrategyVersionSummary[];
  readonly versionNumber: number | null;
}) {
  if (dialog === null) return null;
  const close = () => onDialogChange(null);
  const subject = { session, deployment, account, name, onClose: close };
  switch (dialog.kind) {
    case "pause":
      return <PauseDialog {...subject} />;
    case "resume":
      return (
        <ResumeDialog
          {...subject}
          versionNumber={versionNumber}
          onPhoneOnly={() => onDialogChange({ kind: "phone", action: "resume" })}
        />
      );
    case "switch":
      return (
        <SwitchDialog
          session={session}
          deployment={deployment}
          versions={versions}
          onClose={close}
          onPhoneOnly={() => onDialogChange({ kind: "phone", action: "switch" })}
        />
      );
    case "stop":
      return <StopDialog {...subject} />;
    case "phone":
      return <PhoneOnlyDialog action={dialog.action} name={name} onClose={close} />;
  }
}
