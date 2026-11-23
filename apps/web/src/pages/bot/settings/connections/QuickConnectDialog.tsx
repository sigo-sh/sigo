// 一键连接（ADR-0295 §5，SIGLA-2391；ADR-0335 简化）：连接页 Add 行 / 连接详情「Add another account」点 Connect 即在点击的同步段里开授权
// 弹窗（web）/ 系统浏览器（桌面），不再先出说明与 bot 勾选——所有 bot 默认 Read。对话框只在进行中出现：Waiting for <Provider>…（带取消、
// 弹窗被拦时再开）→ 新账号拿到完成码即用默认别名确认（ADR-0302 完成码仍是唯一凭据），默认别名被拒才出改名步 → 关对话框、跳到新连接
// 的详情。同一账号再授权直接落成，提示「Reconnected <alias>」。Telegram（`link`）走自己的对话框。
import { useState, type FormEvent } from "react";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { ConnectPhase } from "@sigla/connectors";
import { CONNECTION_ALIAS_PATTERN } from "@sigla/connectors/shell";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@sigla/uikit/ui/field";
import { Input } from "@sigla/uikit/ui/input";
import { Spinner } from "@sigla/uikit/ui/spinner";

import { LinkConnectorDialog } from "./LinkConnectorDialog";
import type { QuickConnect } from "./useQuickConnect";

export function QuickConnectDialog({ quick }: { readonly quick: QuickConnect }) {
  const { t, i18n } = useLingui();
  const { connector, flow, port, session, bots, close, start } = quick;
  if (connector === null) return null;
  if (connector.method === "link") {
    return (
      <LinkConnectorDialog session={session} connector={connector} bots={bots} onClose={close} />
    );
  }
  const { provider, title } = connector;
  const phase = flow.phase;
  if (phase.kind === "idle") return null;
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent size="default" data-testid="bot-connect-dialog">
        <DialogHeader>
          <DialogTitle>{i18n._(msg({ message: `Connect ${title}` }))}</DialogTitle>
        </DialogHeader>
        {phase.kind === "failed" ? (
          <p className="text-destructive text-label" role="alert" data-testid="bot-connect-error">
            <FailureText phase={phase} provider={provider} />
          </p>
        ) : phase.kind === "confirm" ? (
          <ConfirmAccount phase={phase} onConfirm={flow.confirm} />
        ) : (
          <PendingBody
            phase={phase}
            provider={provider}
            canReopen={port.kind === "external"}
            onReopen={flow.reopen}
          />
        )}
        <DialogFooter>
          <Button variant="secondary" onClick={close}>
            {t`Cancel`}
          </Button>
          {phase.kind === "failed" && (
            <Button data-testid="bot-connect-retry" onClick={() => start(connector)}>
              {t`Try again`}
            </Button>
          )}
          {phase.kind === "confirm" && (
            <Button
              type="submit"
              form="bot-connect-confirm-form"
              data-testid="bot-connect-confirm"
              loading={phase.submitting}
            >
              {t`Connect`}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PendingBody({
  phase,
  provider,
  canReopen,
  onReopen,
}: {
  readonly phase: ConnectPhase;
  readonly provider: string;
  /** 桌面：授权页在系统浏览器里，标签页被关了可以再开一次。 */
  readonly canReopen: boolean;
  readonly onReopen: () => void;
}) {
  const { i18n, t } = useLingui();
  if (phase.kind === "blocked") {
    return (
      <div className="flex flex-col items-start gap-3" data-testid="bot-connect-blocked">
        <span className="text-body text-muted-foreground">
          {t`Your browser blocked the sign-in window.`}
        </span>
        <Button variant="secondary" onClick={onReopen}>
          {i18n._(msg({ message: `Open ${provider} sign-in` }))}
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-start gap-3">
      <div
        className="text-body text-muted-foreground flex items-center gap-2"
        data-testid="bot-connect-waiting"
      >
        <Spinner className="size-4" />
        {i18n._(msg({ message: `Waiting for ${provider}…` }))}
      </div>
      {canReopen && phase.kind === "waiting" && (
        <Button
          variant="secondary"
          size="small"
          onClick={onReopen}
          data-testid="bot-connect-reopen"
        >
          {i18n._(msg({ message: `Open ${provider} sign-in` }))}
        </Button>
      )}
    </div>
  );
}

/**
 * 确认新账号（ADR-0295 §5 第 4 步 / ADR-0302）：显示授权回来的外部账号，别名预填默认值、可改。所有者认出这不是自己的账号就点 Cancel
 *（草稿连同暂存凭据删除）。
 */
function ConfirmAccount({
  phase,
  onConfirm,
}: {
  readonly phase: Extract<ConnectPhase, { kind: "confirm" }>;
  readonly onConfirm: (alias: string | undefined) => void;
}) {
  const { t } = useLingui();
  const [alias, setAlias] = useState(phase.defaultAlias);
  const valid = CONNECTION_ALIAS_PATTERN.test(alias);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!valid || phase.submitting) return;
    onConfirm(alias === phase.defaultAlias ? undefined : alias);
  };
  return (
    <form
      id="bot-connect-confirm-form"
      className="flex flex-col gap-4"
      onSubmit={submit}
      data-testid="bot-connect-confirm-form"
    >
      <div className="flex flex-col gap-0.5">
        <span className="text-label text-muted-foreground">{t`Account`}</span>
        <span className="text-body font-medium" data-testid="bot-connect-account">
          {phase.externalAccount}
        </span>
      </div>
      <Field data-invalid={!valid || phase.aliasError !== null}>
        <FieldLabel htmlFor="bot-connect-alias">{t`Name`}</FieldLabel>
        <Input
          id="bot-connect-alias"
          data-testid="bot-connect-alias"
          value={alias}
          maxLength={32}
          autoComplete="off"
          onChange={(event) => setAlias(event.target.value)}
        />
        <FieldDescription>
          {t`Your bots use this name to pick the account. Lowercase letters, numbers and dashes.`}
        </FieldDescription>
        {phase.aliasError === "alias_taken" ? (
          <FieldError>{t`Another account already uses this name.`}</FieldError>
        ) : !valid || phase.aliasError === "alias_invalid" ? (
          <FieldError>{t`Use 1–32 lowercase letters, numbers or dashes.`}</FieldError>
        ) : null}
      </Field>
    </form>
  );
}

function FailureText({
  phase,
  provider,
}: {
  readonly phase: Extract<ConnectPhase, { kind: "failed" }>;
  readonly provider: string;
}) {
  const { i18n, t } = useLingui();
  switch (phase.reason) {
    case "denied":
      return i18n._(msg({ message: `You cancelled on ${provider}. Nothing was connected.` }));
    case "expired":
      return t`The sign-in took too long. Please try again.`;
    case "limit":
    case "connection_limit":
      return t`You’ve reached the limit for this service. Disconnect an account to add another.`;
    case "account_mismatch":
      return t`That’s a different account. Sign in with the account you connected before.`;
    default:
      return t`Couldn’t connect. Please try again.`;
  }
}
