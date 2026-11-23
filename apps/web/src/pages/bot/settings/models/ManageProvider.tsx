// 管理一家已连接的服务商（稿 `web-bot-models-dialog` · manage / remove）：状态、区域、余额、key 发往的域名；更换、重新检查、断开。
// 自定义端点（SIGLA-1996）没有区域和余额，改列地址和选中的模型，并提示每笔下单都要确认。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { AlertTriangle, ExternalLink } from "lucide-react";

import type { BotOwnerSession } from "@sigla/bot";
import {
  useCredentialDisconnect,
  useDeleteBotCredential,
  useVerifyBotCredential,
  type BotCredential,
  type BotCredentialFailure,
  type CredentialRemoval,
  type ModelSlots,
} from "@sigla/model-access";
import {
  BotCredentialError,
  credentialLabel,
  formatBalanceAmounts,
  providerHosts,
  providerTopUpHost,
  providerTopUpUrl,
} from "@sigla/model-access/shell";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { DialogDescription, DialogFooter } from "@sigla/uikit/ui/dialog";

import {
  useCredentialFailureMessage,
  useCredentialStatusLine,
  useRegionLabel,
  useStatusSince,
} from "./credentialCopy";
import { ModelChoiceList } from "./ModelChoiceList";
import { useProviderCopy } from "./providerCopy";
import { ProviderLogo } from "./ProviderLogo";
import { StatusDot } from "./StatusDot";
import { StepTitle } from "./StepTitle";

function DetailRow({
  label,
  children,
}: {
  readonly label: string;
  readonly children: React.ReactNode;
}) {
  return (
    <div className="text-body border-hair flex justify-between gap-4 border-b py-2">
      <span className="text-muted-foreground shrink-0">{label}</span>
      <span className="min-w-0 text-right break-words">{children}</span>
    </div>
  );
}

export function ManageProvider({
  session,
  credential,
  onReplace,
  onDisconnect,
}: {
  readonly session: BotOwnerSession;
  readonly credential: BotCredential;
  readonly onReplace: () => void;
  readonly onDisconnect: () => void;
}) {
  const { t, i18n } = useLingui();
  const statusLine = useCredentialStatusLine();
  const since = useStatusSince();
  const regionLabel = useRegionLabel();
  const failureMessage = useCredentialFailureMessage();
  const providerCopy = useProviderCopy();
  const verify = useVerifyBotCredential(session);
  const { provider, status, region, balance, keyLast4, endpoint } = credential;
  const name = credentialLabel(credential);
  const time = since(credential.statusChangedAt);
  const checkFailure: BotCredentialFailure | null =
    verify.error instanceof BotCredentialError ? verify.error.failure : null;
  const toneClass = verify.isPending
    ? "text-muted-foreground"
    : status === "ok"
      ? "text-success"
      : "text-warning";

  return (
    <>
      <StepTitle title={name} />
      <div className="flex items-center gap-3">
        <ProviderLogo provider={provider} size={36} label={name} />
        <span
          data-testid="bot-models-manage-status"
          className={cn("text-body flex items-center gap-1.5", toneClass)}
        >
          <StatusDot />
          {verify.isPending
            ? t`Checking…`
            : status === "ok"
              ? t`Connected`
              : statusLine(status, time)}
        </span>
      </div>
      {status !== "ok" && (
        <div
          role="alert"
          className="bg-warning/12 text-warning rounded-control flex gap-2.5 px-3 py-2.5"
        >
          <AlertTriangle className="mt-px size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
          <span className="text-label text-foreground">
            {status === "invalid_key"
              ? i18n._(
                  msg({
                    message: `${ph({ name })} rejected this key at ${ph({ time })}. Replace it. Routines resume on their own.`,
                  }),
                )
              : i18n._(
                  msg({
                    message: `This account is out of credit. Top up with ${ph({ name })}, then check again. Routines resume on their own.`,
                  }),
                )}
          </span>
        </div>
      )}
      <div className="flex flex-col">
        {region !== null && <DetailRow label={t`Region`}>{regionLabel(region)}</DetailRow>}
        <DetailRow label={t`API key`}>
          <span className="font-mono" data-testid="bot-models-manage-key">{`••••${keyLast4}`}</span>
        </DetailRow>
        {provider === "custom" ? (
          <>
            <DetailRow label={t`Address`}>
              <span data-testid="bot-models-manage-address">{endpoint?.baseUrl}</span>
            </DetailRow>
            <DetailRow label={t`Models`}>
              <span data-testid="bot-models-manage-models">{endpoint?.models.join(", ")}</span>
            </DetailRow>
          </>
        ) : (
          <>
            <DetailRow label={t`Balance`}>
              {balance === null ? (
                // 余额查不到时的落点 = 充值页（按凭证存的区域），页上就有余额
                <a
                  href={providerTopUpUrl(provider, region)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-info inline-flex items-center gap-1"
                >
                  {i18n._(
                    msg({
                      message: `Check on ${ph({ keyHost: providerTopUpHost(provider, region) })}`,
                    }),
                  )}
                  <ExternalLink className="size-3" aria-hidden="true" />
                </a>
              ) : balance.kind === "unlimited" ? (
                t`No limit on this key`
              ) : (
                <span data-testid="bot-models-manage-balance">
                  {formatBalanceAmounts(balance.amounts)}
                </span>
              )}
            </DetailRow>
            <DetailRow label={t`Sent only to`}>{providerHosts(provider).join(", ")}</DetailRow>
          </>
        )}
      </div>
      <span className="text-label text-muted-foreground" data-testid="bot-models-manage-note">
        {provider === "custom"
          ? t`Not tested by Sigla. Every order on this endpoint needs your confirmation.`
          : (providerCopy(provider).planRisk ?? providerCopy(provider).spendLimit)}
      </span>
      {checkFailure !== null && (
        <span
          role="alert"
          data-testid="bot-models-manage-error"
          className="text-label text-destructive"
        >
          {failureMessage(checkFailure, provider, endpoint?.name)}
        </span>
      )}
      <div className="flex gap-2">
        <Button variant="ghost" data-testid="bot-models-disconnect" onClick={onDisconnect}>
          {t`Disconnect`}
        </Button>
        <span className="flex-1" />
        <Button
          variant="outline"
          data-testid="bot-models-check"
          loading={verify.isPending}
          onClick={() => verify.mutate(credential.id)}
        >
          {verify.isPending ? t`Checking…` : t`Check again`}
        </Button>
        <Button variant="primary" data-testid="bot-models-replace" onClick={onReplace}>
          {t`Replace key`}
        </Button>
      </div>
    </>
  );
}

export function DisconnectProvider({
  session,
  credential,
  credentials,
  slots,
  byok,
  onCancel,
  onRemoved,
}: {
  readonly session: BotOwnerSession;
  readonly credential: BotCredential;
  readonly credentials: readonly BotCredential[];
  readonly slots: ModelSlots | null;
  /** 「Use your own API key」开关开着。 */
  readonly byok: boolean;
  readonly onCancel: () => void;
  readonly onRemoved: () => void;
}) {
  const { t, i18n } = useLingui();
  const failureMessage = useCredentialFailureMessage();
  const remove = useDeleteBotCredential(session);
  const name = credentialLabel(credential);
  const flow = useCredentialDisconnect({ credential, credentials, slots, remove, onRemoved });
  const { removal, failure } = flow;

  const bodyOf = (kind: CredentialRemoval): string => {
    switch (kind.kind) {
      case "last":
        // 开关关着时已经在用每日额度，不说「回到」
        return byok
          ? t`Bots go back to the daily usage limit. The key is deleted from Sigla, so you’d need to add it again.`
          : t`The key is deleted from Sigla, so you’d need to add it again.`;
      case "unused":
        return t`No model uses this key, so nothing changes for your bots. The key is deleted from Sigla.`;
      case "in_use":
        return kind.slots.length === 2
          ? t`Your chat and watch models use this key. Pick a replacement before you disconnect. The key is deleted from Sigla.`
          : kind.slots[0] === "chat"
            ? t`The chat model uses this key. Pick a replacement before you disconnect. The key is deleted from Sigla.`
            : t`The watch model uses this key. Pick a replacement before you disconnect. The key is deleted from Sigla.`;
    }
  };

  return (
    <>
      <StepTitle
        title={
          removal.kind === "last"
            ? t`Disconnect your last key?`
            : i18n._(msg({ message: `Disconnect ${ph({ name })}?` }))
        }
      />
      <DialogDescription data-testid="bot-models-disconnect-body">
        {bodyOf(removal)}
      </DialogDescription>
      {flow.needsReplacement && (
        <ModelChoiceList
          label={t`Replacement model`}
          groups={flow.groups}
          value={flow.replacement}
          disabled={remove.isPending}
          testIdPrefix="bot-models-replacement"
          onChange={flow.pick}
        />
      )}
      {failure !== null && (
        <span
          role="alert"
          data-testid="bot-models-disconnect-error"
          className="text-label text-destructive"
        >
          {failureMessage(failure, flow.failureProvider)}
        </span>
      )}
      <DialogFooter>
        <Button
          variant="outline"
          data-testid="bot-models-disconnect-cancel"
          disabled={remove.isPending}
          onClick={onCancel}
        >
          {t`Cancel`}
        </Button>
        <Button
          variant="destructive"
          data-testid="bot-models-disconnect-confirm"
          loading={remove.isPending}
          disabled={!flow.canConfirm}
          onClick={() => void flow.disconnect()}
        >
          {t`Disconnect`}
        </Button>
      </DialogFooter>
    </>
  );
}
