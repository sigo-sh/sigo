// 连接 / 更换一家服务商的 key（稿 `web-bot-models-dialog` · preset）：只填 key，模型用目录默认，区域由服务端判断。错误和下一步写在字段下，
// 验证失败时已有的 key 不受影响。key 不进 query 和日志，服务端回来的只有末 4 位；写请求的缓存在表单卸载时清掉（`gcTime: 0`）。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { ExternalLink } from "lucide-react";

import type { ModelProvider } from "@sigla/agent-tooling";
import type { BotOwnerSession } from "@sigla/bot";
import {
  useAddBotCredential,
  useRotateBotCredential,
  useRotationModelChoice,
  type BotCredential,
  type ModelSlots,
} from "@sigla/model-access";
import {
  BotCredentialError,
  credentialLabel,
  providerCatalog,
  providerHosts,
  providerKeyHost,
  providerTopUpUrl,
} from "@sigla/model-access/shell";
import { Button } from "@sigla/uikit/ui/button";
import { DialogFooter } from "@sigla/uikit/ui/dialog";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@sigla/uikit/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@sigla/uikit/ui/input-group";

import { useCredentialFailureMessage } from "./credentialCopy";
import { ModelChoiceList } from "./ModelChoiceList";
import { useProviderCopy } from "./providerCopy";
import { StepTitle } from "./StepTitle";

export function ConnectProviderForm({
  session,
  provider,
  replacing,
  slots,
  onBack,
  onClose,
  onSaved,
}: {
  readonly session: BotOwnerSession;
  readonly provider: ModelProvider;
  /** 给了 = 换这份凭证的 key。 */
  readonly replacing?: BotCredential;
  readonly slots: ModelSlots | null;
  readonly onBack: () => void;
  readonly onClose: () => void;
  readonly onSaved: (credential: BotCredential) => void;
}) {
  const { t, i18n } = useLingui();
  const failureMessage = useCredentialFailureMessage();
  const providerCopy = useProviderCopy();
  const add = useAddBotCredential(session);
  const rotate = useRotateBotCredential(session);
  const save = replacing === undefined ? add : rotate;
  const [apiKey, setApiKey] = useState("");

  // 自定义端点只走「更换」：地址和模型不变，只换 key（新建走 `CustomEndpointForm`）
  const endpoint = replacing?.endpoint ?? null;
  const name =
    replacing !== undefined
      ? credentialLabel(replacing)
      : provider === "custom"
        ? ""
        : providerCatalog(provider).label;
  // 取 key 的页面只有预设服务商有
  const keyPage =
    provider === "custom"
      ? null
      : { url: providerCatalog(provider).keyPageUrl, host: providerKeyHost(provider) };
  const hosts =
    provider !== "custom"
      ? providerHosts(provider).join(", ")
      : (endpoint?.baseUrl.replace(/^https:\/\//, "").split("/")[0] ?? "");
  const copy = providerCopy(provider);
  const trimmedKey = apiKey.trim();
  const failure =
    save.error instanceof BotCredentialError
      ? failureMessage(save.error.failure, provider, endpoint?.name)
      : null;

  const modelChoice = useRotationModelChoice(replacing, slots, save.error);

  const changeKey = (value: string) => {
    setApiKey(value);
    modelChoice.clear();
    if (save.isError) save.reset();
  };

  const pickModel = (modelId: string) => {
    modelChoice.pick(modelId);
    if (save.isError) save.reset();
  };

  const paste = async () => {
    try {
      changeKey(await navigator.clipboard.readText());
    } catch {
      // 浏览器没给剪贴板权限：用户还能手动粘贴，这里不算错误
    }
  };

  const submit = () => {
    if (trimmedKey === "" || save.isPending) return;
    if (replacing !== undefined) {
      rotate.mutate(
        { credentialId: replacing.id, apiKey: trimmedKey, ...modelChoice.request },
        { onSuccess: onSaved },
      );
    } else if (provider !== "custom") {
      add.mutate({ provider, apiKey: trimmedKey }, { onSuccess: onSaved });
    }
  };

  return (
    <>
      <StepTitle
        title={
          replacing === undefined
            ? i18n._(msg({ message: `Connect ${ph({ name })}` }))
            : i18n._(msg({ message: `Replace ${ph({ name })}` }))
        }
        onBack={save.isPending ? undefined : onBack}
      />
      <form
        data-testid="bot-connect-form"
        className="flex flex-col gap-3.5"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <FieldGroup className="gap-1.5">
          <Field data-invalid={failure !== null} className="gap-1.5">
            <FieldLabel htmlFor="bot-connect-api-key">{t`API key`}</FieldLabel>
            <InputGroup>
              <InputGroupInput
                id="bot-connect-api-key"
                data-testid="bot-connect-api-key"
                type="password"
                placeholder={t`Paste your API key`}
                aria-invalid={failure !== null}
                value={apiKey}
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                onChange={(event) => changeKey(event.target.value)}
              />
              <InputGroupAddon align="inline-end">
                <InputGroupButton data-testid="bot-connect-paste" onClick={() => void paste()}>
                  {t`Paste`}
                </InputGroupButton>
              </InputGroupAddon>
            </InputGroup>
            {failure !== null && <FieldError data-testid="bot-connect-error">{failure}</FieldError>}
          </Field>
          {modelChoice.group !== null && (
            <FieldSet data-testid="bot-connect-models">
              <FieldLegend variant="label" className="mb-1.5 font-normal">
                {i18n._(
                  msg({
                    message: `Or pick a model this key can use. Anything using ${ph({ name })} switches to it.`,
                  }),
                )}
              </FieldLegend>
              <ModelChoiceList
                label={t`Model for this key`}
                groups={[modelChoice.group]}
                value={modelChoice.value}
                disabled={save.isPending}
                testIdPrefix="bot-connect-model"
                onChange={({ modelId }) => pickModel(modelId)}
              />
            </FieldSet>
          )}
          {replacing !== undefined && (
            <span className="text-label text-muted-foreground">
              {t`Your current key keeps working until the new one passes.`}
            </span>
          )}
          {keyPage !== null && (
            <a
              href={keyPage.url}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="bot-connect-key-link"
              className="text-label text-info flex w-fit items-center gap-1"
            >
              {i18n._(msg({ message: `Get an API key on ${ph({ keyHost: keyPage.host })}` }))}
              <ExternalLink className="size-3" aria-hidden="true" />
            </a>
          )}
          {copy.codingPlan !== null && (
            <span
              data-testid="bot-connect-coding-plan"
              className="text-label text-muted-foreground"
            >
              {copy.codingPlan}
            </span>
          )}
        </FieldGroup>
        <div className="bg-fill-3 rounded-control flex flex-col gap-1.5 px-3 py-2.5">
          {copy.planRisk === null ? (
            <>
              <span className="text-label font-medium">{t`Limit your spending`}</span>
              <span className="text-label text-muted-foreground">{copy.spendLimit}</span>
            </>
          ) : (
            <>
              <span className="text-label font-medium">{t`About this plan`}</span>
              <span
                data-testid="bot-connect-plan-risk"
                className="text-label text-muted-foreground"
              >
                {copy.planRisk}
              </span>
              {provider !== "custom" && (
                <a
                  href={providerTopUpUrl(provider, null)}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="bot-connect-usage-link"
                  className="text-label text-info flex w-fit items-center gap-1"
                >
                  {i18n._(
                    msg({
                      message: `Check usage on ${ph({ name: providerCatalog(provider).label })}`,
                    }),
                  )}
                  <ExternalLink className="size-3" aria-hidden="true" />
                </a>
              )}
            </>
          )}
        </div>
        <span data-testid="bot-connect-security" className="text-label text-muted-foreground">
          {i18n._(
            msg({
              message: `Stored encrypted on Sigla’s servers so routines can run while you’re offline. It’s never shown again and is only sent to ${ph({ hosts })}.`,
            }),
          )}
        </span>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={save.isPending} onClick={onClose}>
            {t`Cancel`}
          </Button>
          <Button
            type="submit"
            variant="primary"
            data-testid="bot-connect-submit"
            loading={save.isPending}
            disabled={trimmedKey === ""}
          >
            {save.isPending ? t`Verifying…` : t`Verify and connect`}
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}
