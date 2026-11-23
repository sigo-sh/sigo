// 模型区的弹窗（稿 `web-bot-models-dialog`）：添加和管理都在同一个弹窗内走完，不离开设置页。步骤是一个封闭联合，凭证内容总从列表现读，
// 写完读回来界面就跟上。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { AlertTriangle, ChevronRight } from "lucide-react";

import type { PresetProvider } from "@sigla/agent-tooling";
import type { BotOwnerSession } from "@sigla/bot";
import { useBotCredentialWriting, type BotCredential, type ModelSlots } from "@sigla/model-access";
import {
  credentialLabel,
  modelLabel,
  offeredProviderRows,
  providerCatalog,
} from "@sigla/model-access/shell";
import { cn, ListRow } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter } from "@sigla/uikit/ui/dialog";

import { ConnectProviderForm } from "./ConnectProviderForm";
import { useRegionLabel } from "./credentialCopy";
import { CustomEndpointForm } from "./CustomEndpointForm";
import { DisconnectProvider, ManageProvider } from "./ManageProvider";
import { useProviderCopy } from "./providerCopy";
import { ProviderLogo } from "./ProviderLogo";
import { StatusDot } from "./StatusDot";
import { StepTitle } from "./StepTitle";

export type ModelsDialogStep =
  | { readonly kind: "list" }
  | { readonly kind: "connect"; readonly provider: PresetProvider }
  | { readonly kind: "connect-custom" }
  | { readonly kind: "replace"; readonly credentialId: string }
  | { readonly kind: "done"; readonly credentialId: string; readonly first: boolean }
  | { readonly kind: "manage"; readonly credentialId: string }
  | { readonly kind: "disconnect"; readonly credentialId: string };

export function ModelsDialog({
  session,
  step,
  credentials,
  slots,
  byok,
  customEndpoints,
  onStep,
}: {
  readonly session: BotOwnerSession;
  readonly step: ModelsDialogStep | null;
  readonly credentials: readonly BotCredential[];
  readonly slots: ModelSlots | null;
  readonly byok: boolean;
  /** 自定义端点已开放（开关关着时列表里没有这个入口）。 */
  readonly customEndpoints: boolean;
  readonly onStep: (step: ModelsDialogStep | null) => void;
}) {
  const writing = useBotCredentialWriting();
  return (
    <Dialog
      open={step !== null}
      onOpenChange={(open) => {
        if (!open && !writing) onStep(null);
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        data-testid="bot-models-dialog"
        showCloseButton={!writing}
      >
        {step !== null && (
          <StepBody
            session={session}
            step={step}
            credentials={credentials}
            slots={slots}
            byok={byok}
            customEndpoints={customEndpoints}
            onStep={onStep}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function StepBody({
  session,
  step,
  credentials,
  slots,
  byok,
  customEndpoints,
  onStep,
}: {
  readonly session: BotOwnerSession;
  readonly step: ModelsDialogStep;
  readonly credentials: readonly BotCredential[];
  readonly slots: ModelSlots | null;
  readonly byok: boolean;
  readonly customEndpoints: boolean;
  readonly onStep: (step: ModelsDialogStep | null) => void;
}) {
  const list = (
    <ProviderList credentials={credentials} customEndpoints={customEndpoints} onStep={onStep} />
  );
  if (step.kind === "list") return list;
  if (step.kind === "connect-custom") {
    return (
      <CustomEndpointForm
        session={session}
        onBack={() => onStep({ kind: "list" })}
        onClose={() => onStep(null)}
        onSaved={(credential) =>
          onStep({
            kind: "done",
            credentialId: credential.id,
            first: credentials.length === 0,
          })
        }
      />
    );
  }
  if (step.kind === "connect") {
    return (
      <ConnectProviderForm
        session={session}
        provider={step.provider}
        slots={slots}
        onBack={() => onStep({ kind: "list" })}
        onClose={() => onStep(null)}
        onSaved={(credential) =>
          onStep({
            kind: "done",
            credentialId: credential.id,
            first: credentials.length === 0,
          })
        }
      />
    );
  }
  const credential = credentials.find((item) => item.id === step.credentialId);
  // 这份凭证不在了。断开成功：弹窗马上关，什么都不画；别的标签页删的：没有可管理的内容了，回到列表
  if (credential === undefined) {
    return step.kind === "disconnect" ? null : list;
  }
  const toManage = () => onStep({ kind: "manage", credentialId: credential.id });
  switch (step.kind) {
    case "replace":
      return (
        <ConnectProviderForm
          session={session}
          provider={credential.provider}
          replacing={credential}
          slots={slots}
          onBack={toManage}
          onClose={() => onStep(null)}
          onSaved={toManage}
        />
      );
    case "done":
      return (
        <Connected
          credential={credential}
          first={step.first}
          byok={byok}
          onClose={() => onStep(null)}
        />
      );
    case "manage":
      return (
        <ManageProvider
          session={session}
          credential={credential}
          onReplace={() => onStep({ kind: "replace", credentialId: credential.id })}
          onDisconnect={() => onStep({ kind: "disconnect", credentialId: credential.id })}
        />
      );
    case "disconnect":
      return (
        <DisconnectProvider
          session={session}
          credential={credential}
          credentials={credentials}
          slots={slots}
          byok={byok}
          onCancel={() => onStep(null)}
          onRemoved={() => onStep(null)}
        />
      );
  }
}

function ProviderList({
  credentials,
  customEndpoints,
  onStep,
}: {
  readonly credentials: readonly BotCredential[];
  readonly customEndpoints: boolean;
  readonly onStep: (step: ModelsDialogStep) => void;
}) {
  const { t } = useLingui();
  const providerCopy = useProviderCopy();
  return (
    <>
      <StepTitle title={t`Add provider`} />
      <DialogDescription>
        {t`Pick a provider and paste your API key. Bots use it instead of the daily usage limit.`}
      </DialogDescription>
      <div className="-mx-2 flex flex-col" data-testid="bot-models-provider-list">
        {offeredProviderRows(credentials).map(({ provider, label, credential }) => (
          <ListRow
            key={provider}
            asChild
            leading={<ProviderLogo provider={provider} size={36} />}
            title={label}
            description={providerCopy(provider).description}
            trailing={
              <>
                {credential !== null && (
                  <span
                    className={cn(
                      "flex items-center gap-1.5 font-sans",
                      credential.status === "ok" ? "text-success" : "text-warning",
                    )}
                  >
                    <StatusDot />
                    {credential.status === "ok" ? t`Connected` : t`Not working`}
                  </span>
                )}
                <ChevronRight className="size-4" aria-hidden="true" />
              </>
            }
          >
            {/* eslint-disable-next-line no-restricted-syntax -- ListRow asChild 约定落到原生 button，整行可点 */}
            <button
              type="button"
              aria-label={label}
              data-testid={`bot-models-provider-${provider}`}
              className="w-full cursor-pointer text-left"
              onClick={() =>
                onStep(
                  credential === null
                    ? { kind: "connect", provider }
                    : { kind: "manage", credentialId: credential.id },
                )
              }
            />
          </ListRow>
        ))}
        {customEndpoints && (
          <ListRow
            asChild
            leading={<ProviderLogo provider="custom" size={36} label={t`Custom endpoint`} />}
            title={t`Custom endpoint`}
            description={providerCopy("custom").description}
            trailing={<ChevronRight className="size-4" aria-hidden="true" />}
          >
            {/* eslint-disable-next-line no-restricted-syntax -- ListRow asChild 约定落到原生 button，整行可点 */}
            <button
              type="button"
              aria-label={t`Custom endpoint`}
              data-testid="bot-models-provider-custom"
              className="w-full cursor-pointer text-left"
              onClick={() => onStep({ kind: "connect-custom" })}
            />
          </ListRow>
        )}
      </div>
    </>
  );
}

function Connected({
  credential,
  first,
  byok,
  onClose,
}: {
  readonly credential: BotCredential;
  readonly first: boolean;
  readonly byok: boolean;
  readonly onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  const regionLabel = useRegionLabel();
  const name = credentialLabel(credential);
  const custom = credential.provider === "custom";
  // 第一份凭证用它的缺省模型填两个槽：预设 = 目录默认，自定义端点 = 选中的第一个
  const firstModel =
    credential.provider === "custom"
      ? (credential.endpoint?.models[0] ?? "")
      : providerCatalog(credential.provider).defaultChatModel;
  const model = modelLabel(credential.provider, firstModel);
  return (
    <>
      <StepTitle title={i18n._(msg({ message: `${ph({ name })} connected` }))} />
      <DialogDescription data-testid="bot-models-done">
        {first
          ? i18n._(
              msg({
                message: `Chat and watch models now use ${ph({ model })}. Change them under Models in use.`,
              }),
            )
          : byok
            ? i18n._(
                msg({
                  message: `Your current models didn’t change. Pick ${ph({ name })} under Models in use to start using it.`,
                }),
              )
            : // 开关关着时看不到「Models in use」
              i18n._(
                msg({ message: `Turn on Use your own API key to start using ${ph({ name })}.` }),
              )}
      </DialogDescription>
      {custom && (
        <div
          role="note"
          data-testid="bot-models-custom-done"
          className="bg-warning/12 text-warning rounded-control flex gap-2.5 px-3 py-2.5"
        >
          <AlertTriangle className="mt-px size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
          <span className="text-label text-foreground">
            {t`Every order on this endpoint needs your confirmation. Auto mode and routine auto-trading don’t apply.`}
          </span>
        </div>
      )}
      {credential.region !== null && (
        <div
          data-testid="bot-models-region"
          className="bg-fill-2 rounded-control text-body flex justify-between px-3 py-2.5"
        >
          <span className="text-muted-foreground">{t`Region`}</span>
          <span>{regionLabel(credential.region)}</span>
        </div>
      )}
      <DialogFooter>
        <Button variant="primary" data-testid="bot-models-done-close" onClick={onClose}>
          {t`Done`}
        </Button>
      </DialogFooter>
    </>
  );
}
