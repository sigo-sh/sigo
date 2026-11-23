// 设置页「Models」区（SIGLA-1991，稿 `web-bot-models`，ADR-0241）：模型接入 + 使用的模型。托管不露模型与金额；开关关 = key 保留、
// bot 用每日额度；服务商的连接与管理都在同一个弹窗里走完。写面全走 `@sigla/bot` hooks，key 不进 query / 日志。
import { useEffect, useRef, useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useLocation } from "@tanstack/react-router";
import { AlertTriangle, ChevronRight, ExternalLink, Plus } from "lucide-react";

import type { CredentialStatus, KeyFailure } from "@sigla/agent-tooling";
import {
  useBotAccess,
  useBotModelAccess,
  useSetBotModelAccess,
  type BotOwnerSession,
  type ModelUsageView,
} from "@sigla/bot";
import { hostedUsageCard, ownerKeyFailures } from "@sigla/bot/shell";
import {
  useBotCredentials,
  useBotModelSlots,
  useCustomEndpointsEnabled,
  type BotCredential,
} from "@sigla/model-access";
import { keyFailureNoticeCopy } from "@sigla/model-access/copy";
import {
  credentialLabel,
  formatBalanceAmounts,
  providerDisplayName,
  providerTopUpUrl,
} from "@sigla/model-access/shell";
import type { MarketDataDemand } from "@sigla/shared-kernel";
import { cn, ListRow, SettingsGroup, SettingsRow, SettingsSection } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Skeleton } from "@sigla/uikit/ui/skeleton";
import { Switch } from "@sigla/uikit/ui/switch";

import { useResetTime } from "../../../../platform/bot/thread/allowanceCopy";
import { useCredentialStatusLine, useRegionLabel, useStatusSince } from "./credentialCopy";
import { ModelsDialog, type ModelsDialogStep } from "./ModelsDialog";
import { ModelSlotsCard } from "./ModelSlotsCard";
import { ProviderLogo } from "./ProviderLogo";
import { StatusDot } from "./StatusDot";

export function ModelsSection({
  session,
  demand,
}: {
  readonly session: BotOwnerSession;
  readonly demand: MarketDataDemand;
}) {
  const { t } = useLingui();
  const credentials = useBotCredentials(session, demand);
  const slots = useBotModelSlots(session, demand);
  const access = useBotModelAccess(session, demand);
  const keyFailures = ownerKeyFailures(useBotAccess(session, demand));
  const customEndpoints = useCustomEndpointsEnabled(session, demand);
  const [step, setStep] = useState<ModelsDialogStep | null>(null);
  // 只认首次加载失败。已有数据时后台刷新失败不能换成错误态，否则弹窗连同填了一半的表单一起卸载
  const failed = credentials.isLoadingError || slots.isLoadingError || access.isLoadingError;
  const list = credentials.data;
  const ready = list !== undefined && slots.data !== undefined && access.data !== undefined;

  // 从失效卡、额度卡跳来时滚到本区：页面首屏要等会话，路由自己的 hash 滚动那时还找不到目标
  const hash = useLocation({ select: (location) => location.hash });
  const anchor = useRef<HTMLElement>(null);
  useEffect(() => {
    if (hash === "models" && ready) anchor.current?.scrollIntoView();
  }, [hash, ready]);

  return (
    <SettingsSection
      ref={anchor}
      id="models"
      data-testid="bot-settings-models"
      title={t`Models`}
      description={t`Which models your bots use and how you pay for them.`}
      className="gap-4"
    >
      {failed ? (
        <div className="text-body-lg flex items-center justify-between gap-3" role="alert">
          <span className="text-muted-foreground">
            {t`Couldn’t reach Bot. Check your connection and try again.`}
          </span>
          <Button
            variant="secondary"
            onClick={() => {
              void credentials.refetch();
              void slots.refetch();
              void access.refetch();
            }}
          >
            {t`Retry`}
          </Button>
        </div>
      ) : !ready ? (
        <Skeleton className="h-28 w-full" />
      ) : (
        <>
          {access.data.mode === "hosted" && list.length === 0 && (
            <UsageExhaustedNotice usage={access.data.usage} />
          )}
          {access.data.mode === "byok" &&
            keyFailures?.map((failure) => (
              <KeyFailureNotice
                key={failure.credentialId}
                failure={failure}
                failures={keyFailures}
                onReplace={() => setStep({ kind: "replace", credentialId: failure.credentialId })}
              />
            ))}
          <ModelAccess
            session={session}
            credentials={list}
            byok={access.data.mode === "byok"}
            onStep={setStep}
          />
          {access.data.mode === "byok" && slots.data !== null && (
            <ModelSlotsCard session={session} credentials={list} slots={slots.data} />
          )}
          <ModelsDialog
            session={session}
            step={step}
            credentials={list}
            slots={slots.data}
            byok={access.data.mode === "byok"}
            customEndpoints={customEndpoints}
            onStep={setStep}
          />
        </>
      )}
    </SettingsSection>
  );
}

function Subheading({ children }: { readonly children: React.ReactNode }) {
  return <span className="text-label text-muted-foreground font-medium">{children}</span>;
}

function WarningNotice({
  role,
  title,
  body,
  action,
  testId,
}: {
  readonly role: "alert" | "status";
  readonly title: string;
  readonly body: React.ReactNode;
  readonly action?: React.ReactNode;
  readonly testId: string;
}) {
  return (
    <div
      role={role}
      data-testid={testId}
      className="bg-warning/12 text-warning rounded-container flex gap-2.5 px-3.5 py-3"
    >
      <AlertTriangle className="mt-px size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-body font-medium">{title}</span>
        <span className="text-body text-foreground">{body}</span>
      </span>
      {action}
    </div>
  );
}

/** 托管额度用完：说明何时恢复，并指向下面的自带 key。 */
function UsageExhaustedNotice({ usage }: { readonly usage: ModelUsageView }) {
  const { t } = useLingui();
  const resetTime = useResetTime();
  const card = hostedUsageCard(usage, new Date());
  if (card.tone !== "exhausted") return null;
  const time = resetTime(card.resetsAt);
  return (
    <WarningNotice
      role="status"
      testId="bot-models-exhausted"
      title={t`Today’s usage limit is used up`}
      body={
        <Trans>
          Bots reply again after it resets at {time}. Add your own API key to keep going now.
        </Trans>
      }
    />
  );
}

/** 一把 key 失效：点名服务商和暂停范围，不静默回落（文案在内核，两壳逐字相同）。 */
function KeyFailureNotice({
  failure,
  failures,
  onReplace,
}: {
  readonly failure: KeyFailure;
  readonly failures: readonly KeyFailure[];
  readonly onReplace: () => void;
}) {
  const { t, i18n } = useLingui();
  const { title, body } = keyFailureNoticeCopy(i18n, failure, failures);
  const name = providerDisplayName(failure.provider, failure.endpointName);
  // 自定义端点没有已知的充值页：只留文案，不给按钮
  const topUpUrl =
    failure.provider === "custom" ? null : providerTopUpUrl(failure.provider, failure.region);
  return (
    <WarningNotice
      role="alert"
      testId={
        failure.reason === "invalid_key" ? "bot-models-key-invalid" : "bot-models-out-of-credit"
      }
      title={title}
      body={body}
      action={
        failure.reason === "invalid_key" ? (
          <Button size="small" variant="primary" className="shrink-0" onClick={onReplace}>
            {t`Replace key`}
          </Button>
        ) : topUpUrl === null ? undefined : (
          <Button
            asChild
            size="small"
            variant="primary"
            className="shrink-0"
            rightIcon={<ExternalLink />}
          >
            <a href={topUpUrl} target="_blank" rel="noopener noreferrer">
              {i18n._(msg({ message: `Top up with ${ph({ name })}` }))}
            </a>
          </Button>
        )
      }
    />
  );
}

function ModelAccess({
  session,
  credentials,
  byok,
  onStep,
}: {
  readonly session: BotOwnerSession;
  readonly credentials: readonly BotCredential[];
  readonly byok: boolean;
  readonly onStep: (step: ModelsDialogStep) => void;
}) {
  const { t } = useLingui();
  const setAccess = useSetBotModelAccess(session);
  return (
    <div className="flex flex-col gap-2">
      <Subheading>{t`Model access`}</Subheading>
      {credentials.length === 0 ? (
        <SettingsGroup>
          <SettingsRow
            label={t`Use your own API key`}
            description={t`No usage limit. Billed to you by your provider. Your bots use the daily usage limit until then.`}
          >
            <Button
              size="small"
              variant="primary"
              data-testid="bot-models-add-key"
              onClick={() => onStep({ kind: "list" })}
            >
              {t`Add API key`}
            </Button>
          </SettingsRow>
        </SettingsGroup>
      ) : (
        <SettingsGroup>
          <SettingsRow
            label={t`Use your own API key`}
            description={
              byok
                ? t`On. Bots use your keys, not the daily usage limit.`
                : t`Off. Your keys are kept and bots use the daily usage limit.`
            }
            htmlFor="bot-own-key"
          >
            <Switch
              id="bot-own-key"
              size="md"
              data-testid="bot-models-switch"
              checked={byok}
              disabled={setAccess.isPending}
              onCheckedChange={(next) => setAccess.mutate(next ? "byok" : "hosted")}
            />
          </SettingsRow>
          {credentials.map((credential) => (
            <CredentialRow
              key={credential.id}
              credential={credential}
              byok={byok}
              onOpen={() => onStep({ kind: "manage", credentialId: credential.id })}
            />
          ))}
          <ListRow
            asChild
            className="rounded-none px-4"
            leading={
              <span className="bg-fill-2 rounded-control flex size-8 items-center justify-center">
                <Plus className="size-4" strokeWidth={1.5} aria-hidden="true" />
              </span>
            }
            title={t`Add provider`}
          >
            {/* eslint-disable-next-line no-restricted-syntax -- ListRow asChild 约定落到原生 button，整行可点 */}
            <button
              type="button"
              aria-label={t`Add provider`}
              data-testid="bot-models-add-provider"
              className="w-full cursor-pointer text-left"
              onClick={() => onStep({ kind: "list" })}
            />
          </ListRow>
        </SettingsGroup>
      )}
      {setAccess.isError && (
        <p className="text-destructive text-label" role="alert">
          {t`Couldn’t reach Bot. Check your connection and try again.`}
        </p>
      )}
    </div>
  );
}

function CredentialRow({
  credential,
  byok,
  onOpen,
}: {
  readonly credential: BotCredential;
  readonly byok: boolean;
  readonly onOpen: () => void;
}) {
  const { t, i18n } = useLingui();
  const statusLine = useCredentialStatusLine();
  const since = useStatusSince();
  const regionLabel = useRegionLabel();
  const name = credentialLabel(credential);
  const { balance, region, status, endpoint } = credential;
  const amounts = balance?.kind === "amounts" ? formatBalanceAmounts(balance.amounts) : null;
  const meta = [
    endpoint === null ? null : endpointHost(endpoint.baseUrl),
    region === null ? null : regionLabel(region),
    amounts === null ? null : i18n._(msg({ message: `Balance ${ph({ amounts })}` })),
  ]
    .filter((part) => part !== null)
    .join(" · ");
  return (
    <ListRow
      asChild
      className={cn("rounded-none px-4", !byok && "opacity-60")}
      leading={<ProviderLogo provider={credential.provider} size={32} label={name} />}
      title={name}
      description={
        <span className="flex items-center gap-1.5">
          {byok ? (
            <RowStatus
              status={status}
              text={
                status === "ok"
                  ? t`Connected`
                  : statusLine(status, since(credential.statusChangedAt))
              }
            />
          ) : (
            t`Key kept · not in use`
          )}
          {byok && status === "ok" && meta !== "" && <span>{`· ${meta}`}</span>}
        </span>
      }
      trailing={<ChevronRight className="size-4" aria-hidden="true" />}
    >
      {/* eslint-disable-next-line no-restricted-syntax -- ListRow asChild 约定落到原生 button，整行可点 */}
      <button
        type="button"
        aria-label={i18n._(msg({ message: `Manage ${ph({ name })}` }))}
        data-testid={
          credential.provider === "custom"
            ? `bot-models-row-custom-${credential.id}`
            : `bot-models-row-${credential.provider}`
        }
        className="w-full cursor-pointer text-left"
        onClick={onOpen}
      />
    </ListRow>
  );
}

/** 端点地址只显示域名（含端口）。 */
function endpointHost(baseUrl: string): string {
  return baseUrl.replace(/^https:\/\//, "").split("/")[0] ?? baseUrl;
}

function RowStatus({ status, text }: { readonly status: CredentialStatus; readonly text: string }) {
  return (
    <span
      className={cn("flex items-center gap-1.5", status === "ok" ? "text-success" : "text-warning")}
    >
      <StatusDot />
      {text}
    </span>
  );
}
