// 添加自定义端点（稿 `web-bot-models-dialog` · custom，SIGLA-1996，ADR-0241 §4）：名称可选、Base URL、API key、模型。填完地址和 key
// 离开输入框即探测 `/models`，没有或失败就转手填，不报错挡路。保存要每个模型都通过带 tool 的验活；表单常驻提示对话和账户信息会发到这个地址。
// key 不进 query 和日志；写请求和探测的缓存在表单卸载时清掉（`gcTime: 0`）。
import { useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { AlertTriangle } from "lucide-react";

import type { BotOwnerSession } from "@sigla/bot";
import {
  useAddCustomEndpoint,
  useDiscoverEndpointModels,
  type BotCredential,
  type BotCredentialFailure,
} from "@sigla/model-access";
import {
  BotCredentialError,
  CUSTOM_ENDPOINT_MAX_MODELS,
  CUSTOM_ENDPOINT_MODEL_ID_MAX,
  CUSTOM_ENDPOINT_NAME_MAX,
} from "@sigla/model-access/shell";
import { Button } from "@sigla/uikit/ui/button";
import { Checkbox } from "@sigla/uikit/ui/checkbox";
import { DialogFooter } from "@sigla/uikit/ui/dialog";
import { Field, FieldError, FieldGroup, FieldLabel } from "@sigla/uikit/ui/field";
import { Input } from "@sigla/uikit/ui/input";

import { useCredentialFailureMessage } from "./credentialCopy";
import { StepTitle } from "./StepTitle";

/** 写失败落在哪个字段下。 */
function fieldOf(failure: BotCredentialFailure): "url" | "key" | "models" | "form" {
  switch (failure) {
    case "endpoint_url_invalid":
    case "endpoint_blocked":
    case "endpoint_redirected":
      return "url";
    case "invalid_key":
    case "out_of_credit":
      return "key";
    case "tool_unsupported":
    case "model_unavailable":
    case "model_not_allowed":
      return "models";
    default:
      return "form";
  }
}

export function CustomEndpointForm({
  session,
  onBack,
  onClose,
  onSaved,
}: {
  readonly session: BotOwnerSession;
  readonly onBack: () => void;
  readonly onClose: () => void;
  readonly onSaved: (credential: BotCredential) => void;
}) {
  const { t } = useLingui();
  const failureMessage = useCredentialFailureMessage();
  const save = useAddCustomEndpoint(session);
  const discover = useDiscoverEndpointModels(session);
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  /** 上次探测用的「地址 + key」：两个都没变就不重复探测。 */
  const [probed, setProbed] = useState<string | null>(null);
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [manual, setManual] = useState<readonly string[]>([""]);

  const url = baseUrl.trim();
  const key = apiKey.trim();
  // 探测出错（地址不能用 / 网络）也按「没有列表」转手填；地址错误到保存时由服务端给明确文案
  const listed = discover.data ?? null;
  const mode =
    probed === null || discover.isIdle
      ? "hint"
      : discover.isPending
        ? "discovering"
        : listed !== null && listed.length > 0
          ? "list"
          : "manual";
  const models =
    mode === "list"
      ? picked
      : mode === "manual"
        ? [...new Set(manual.map((item) => item.trim()).filter((item) => item !== ""))]
        : [];

  const saveFailure = save.error instanceof BotCredentialError ? save.error.failure : null;
  const errorAt = (field: ReturnType<typeof fieldOf>) =>
    saveFailure !== null && fieldOf(saveFailure) === field
      ? failureMessage(saveFailure, "custom", name.trim() || null)
      : null;
  const urlError = errorAt("url");
  const keyError = errorAt("key");
  const modelsError = errorAt("models");
  const formError = errorAt("form");

  const edited = () => {
    if (save.isError) save.reset();
  };

  /** 地址和 key 都填了、和上次不同 → 探测一次。 */
  const maybeDiscover = () => {
    if (url === "" || key === "") return;
    const pair = `${url}\n${key}`;
    if (pair === probed) return;
    setProbed(pair);
    setPicked([]);
    discover.mutate(
      { baseUrl: url, apiKey: key },
      {
        // 列出来的第一个模型默认勾上，用户少点一下
        onSuccess: (found) => setPicked(found.slice(0, 1)),
      },
    );
  };

  const togglePicked = (modelId: string, on: boolean) => {
    edited();
    setPicked((current) =>
      on
        ? current.length >= CUSTOM_ENDPOINT_MAX_MODELS
          ? current
          : [...current, modelId]
        : current.filter((item) => item !== modelId),
    );
  };

  const setManualAt = (index: number, value: string) => {
    edited();
    setManual((current) => current.map((item, at) => (at === index ? value : item)));
  };

  const submit = () => {
    if (url === "" || key === "" || models.length === 0 || save.isPending) return;
    save.mutate(
      {
        ...(name.trim() === "" ? {} : { name: name.trim() }),
        baseUrl: url,
        apiKey: key,
        models,
      },
      { onSuccess: onSaved },
    );
  };

  const busy = save.isPending;
  const ready = url !== "" && key !== "" && models.length > 0 && mode !== "discovering";

  return (
    <>
      <StepTitle title={t`Custom endpoint`} onBack={busy ? undefined : onBack} />
      <form
        data-testid="bot-custom-form"
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <div
          role="note"
          data-testid="bot-custom-warning"
          className="bg-warning/12 text-warning rounded-control flex gap-2.5 px-3 py-2.5"
        >
          <AlertTriangle className="mt-px size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
          <span className="text-label text-foreground flex flex-col gap-0.5">
            <span className="text-warning font-medium">{t`Not tested by Sigla`}</span>
            {t`Your conversations and account info are sent to this address, and it controls what the model replies. Every order on it needs your confirmation.`}
          </span>
        </div>
        <FieldGroup className="gap-3">
          <Field className="gap-1.5">
            <FieldLabel htmlFor="bot-custom-name">{t`Name (optional)`}</FieldLabel>
            <Input
              id="bot-custom-name"
              data-testid="bot-custom-name"
              placeholder={t`Defaults to the domain`}
              value={name}
              maxLength={CUSTOM_ENDPOINT_NAME_MAX}
              disabled={busy}
              onChange={(event) => {
                edited();
                setName(event.target.value);
              }}
            />
          </Field>
          <Field data-invalid={urlError !== null} className="gap-1.5">
            <FieldLabel htmlFor="bot-custom-url">{t`Base URL`}</FieldLabel>
            <Input
              id="bot-custom-url"
              data-testid="bot-custom-url"
              type="url"
              inputMode="url"
              placeholder="https://example.com/v1"
              aria-invalid={urlError !== null}
              value={baseUrl}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              disabled={busy}
              onChange={(event) => {
                edited();
                setBaseUrl(event.target.value);
              }}
              onBlur={maybeDiscover}
            />
            {urlError !== null && (
              <FieldError data-testid="bot-custom-url-error">{urlError}</FieldError>
            )}
          </Field>
          <Field data-invalid={keyError !== null} className="gap-1.5">
            <FieldLabel htmlFor="bot-custom-key">{t`API key`}</FieldLabel>
            <Input
              id="bot-custom-key"
              data-testid="bot-custom-key"
              type="password"
              placeholder={t`Paste your API key`}
              aria-invalid={keyError !== null}
              value={apiKey}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              disabled={busy}
              onChange={(event) => {
                edited();
                setApiKey(event.target.value);
              }}
              onBlur={maybeDiscover}
            />
            {keyError !== null && (
              <FieldError data-testid="bot-custom-key-error">{keyError}</FieldError>
            )}
          </Field>
          <Field data-invalid={modelsError !== null} className="gap-1.5">
            <FieldLabel htmlFor={mode === "manual" ? "bot-custom-model-0" : undefined}>
              {t`Models`}
            </FieldLabel>
            {mode === "hint" && (
              <span className="text-label text-muted-foreground">
                {t`Enter the address and key to see the available models.`}
              </span>
            )}
            {mode === "discovering" && (
              <span role="status" className="text-label text-muted-foreground">
                {t`Looking for models…`}
              </span>
            )}
            {mode === "list" && listed !== null && (
              <div
                data-testid="bot-custom-models"
                className="bg-fill-2 rounded-control flex max-h-48 flex-col overflow-y-auto p-1"
              >
                {listed.map((modelId) => (
                  <label
                    key={modelId}
                    className="text-body flex min-h-7 cursor-pointer items-center gap-2 px-2"
                  >
                    <Checkbox
                      checked={picked.includes(modelId)}
                      disabled={busy}
                      aria-label={modelId}
                      data-testid={`bot-custom-model-${modelId}`}
                      onCheckedChange={(checked) => togglePicked(modelId, checked === true)}
                    />
                    <span className="min-w-0 truncate">{modelId}</span>
                  </label>
                ))}
              </div>
            )}
            {mode === "manual" && (
              <>
                <span className="text-label text-muted-foreground">
                  {t`This endpoint doesn’t list its models. Enter a model ID.`}
                </span>
                {manual.map((value, index) => (
                  <Input
                    key={index}
                    id={`bot-custom-model-${index}`}
                    data-testid={`bot-custom-model-input-${index}`}
                    placeholder={t`Model ID`}
                    aria-label={t`Model ID`}
                    value={value}
                    maxLength={CUSTOM_ENDPOINT_MODEL_ID_MAX}
                    autoComplete="off"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    disabled={busy}
                    onChange={(event) => setManualAt(index, event.target.value)}
                  />
                ))}
                {manual.length < CUSTOM_ENDPOINT_MAX_MODELS && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="small"
                    className="self-start"
                    data-testid="bot-custom-add-model"
                    disabled={busy}
                    onClick={() => setManual((current) => [...current, ""])}
                  >
                    {t`Add another model`}
                  </Button>
                )}
              </>
            )}
            {modelsError !== null && (
              <FieldError data-testid="bot-custom-models-error">{modelsError}</FieldError>
            )}
          </Field>
        </FieldGroup>
        <span className="text-label text-muted-foreground">
          {t`The key is stored encrypted on Sigla’s servers and only sent to this address. It’s never shown again.`}
        </span>
        {formError !== null && (
          <span role="alert" data-testid="bot-custom-error" className="text-label text-destructive">
            {formError}
          </span>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            {t`Cancel`}
          </Button>
          <Button
            type="submit"
            variant="primary"
            data-testid="bot-custom-submit"
            loading={busy}
            disabled={!ready}
          >
            {busy ? t`Testing…` : t`Test and connect`}
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}
