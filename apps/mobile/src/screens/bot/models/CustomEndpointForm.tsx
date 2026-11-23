// 添加自定义端点（稿 `mobile-bot-connect-model` · custom，SIGLA-1997，ADR-0241 §4）：与 Web 同一流程——名称可选、Base URL、API key、模型。
// 地址和 key 都填了、离开输入框即探测 `/models`，没有或失败就转手填，不报错挡路。保存要每个模型都通过带 tool 的验活；表单常驻提示对话和
// 账户信息会发到这个地址、每笔下单都要确认。key 只在本组件 state 里活到 sheet 关闭；写请求和探测的缓存在卸载时清掉（`gcTime: 0`）。
import { useState } from "react";
import { Pressable, Text, useWindowDimensions, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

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

import type { UserSessionMetadata } from "../../../platform/users/userSessionAccess";
import {
  Button,
  Callout,
  Card,
  Checkbox,
  Field,
  FieldError,
  sheetBodyListMaxHeight,
  SheetHeader,
  SheetScrollView,
  Spinner,
} from "../../../ui";
import { useCredentialFailureMessage } from "./credentialCopy";

/** 写失败落在哪个字段下（同 Web）。 */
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
  onSaved,
}: {
  readonly session: UserSessionMetadata | null | undefined;
  readonly onBack: () => void;
  readonly onSaved: (credential: BotCredential) => void;
}) {
  const { t } = useLingui();
  const { height } = useWindowDimensions();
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
  const editText = (set: (value: string) => void) => (value: string) => {
    edited();
    set(value);
  };

  /** 地址和 key 都填了、和上次不同 → 探测一次。 */
  const maybeDiscover = () => {
    if (url === "" || key === "") return;
    const pair = `${url}\n${key}`;
    if (pair === probed) return;
    setProbed(pair);
    setPicked([]);
    // 列出来的第一个模型默认勾上，用户少点一下
    discover.mutate(
      { baseUrl: url, apiKey: key },
      { onSuccess: (found) => setPicked(found.slice(0, 1)) },
    );
  };

  const togglePicked = (modelId: string) => {
    edited();
    setPicked((current) =>
      current.includes(modelId)
        ? current.filter((item) => item !== modelId)
        : current.length >= CUSTOM_ENDPOINT_MAX_MODELS
          ? current
          : [...current, modelId],
    );
  };

  const setManualAt = (index: number) => (value: string) => {
    edited();
    setManual((current) => current.map((item, at) => (at === index ? value : item)));
  };

  const busy = save.isPending;
  const ready = url !== "" && key !== "" && models.length > 0 && mode !== "discovering";

  const submit = () => {
    if (!ready || busy) return;
    save.mutate(
      { ...(name.trim() === "" ? {} : { name: name.trim() }), baseUrl: url, apiKey: key, models },
      { onSuccess: onSaved },
    );
  };

  return (
    <View testID="bot-custom-form">
      <SheetHeader title={t`Custom endpoint`} close={false} {...(busy ? {} : { onBack })} />
      <SheetScrollView
        style={{ maxHeight: sheetBodyListMaxHeight(height) }}
        contentContainerClassName="gap-[10px] px-gutter pb-[16px] pt-2"
      >
        <Callout tone="warning" testID="bot-custom-warning" title={t`Not tested by Sigla`}>
          {t`Your conversations and account info are sent to this address, and it controls what the model replies. Every order on it needs your confirmation.`}
        </Callout>
        <Field
          testID="bot-custom-name"
          size="auth"
          mono={false}
          label={t`Name (optional)`}
          value={name}
          maxLength={CUSTOM_ENDPOINT_NAME_MAX}
          editable={!busy}
          onChangeText={editText(setName)}
        />
        <Field
          testID="bot-custom-url"
          size="auth"
          mono={false}
          label={t`Base URL`}
          value={baseUrl}
          keyboardType="url"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          editable={!busy}
          onChangeText={editText(setBaseUrl)}
          onBlur={maybeDiscover}
        />
        {urlError !== null && (
          <FieldError testID="bot-custom-url-error" className="px-gutter">
            {urlError}
          </FieldError>
        )}
        <Field
          testID="bot-custom-key"
          size="auth"
          mono={false}
          label={t`API key`}
          value={apiKey}
          secure
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          textContentType="password"
          editable={!busy}
          onChangeText={editText(setApiKey)}
          onBlur={maybeDiscover}
        />
        {keyError !== null && (
          <FieldError testID="bot-custom-key-error" className="px-gutter">
            {keyError}
          </FieldError>
        )}
        {mode === "hint" && (
          <Text className="px-gutter text-label text-text-3">
            {t`Enter the address and key to see the available models.`}
          </Text>
        )}
        {mode === "discovering" && (
          <View
            accessibilityRole="progressbar"
            className="flex-row items-center gap-2 px-gutter"
            testID="bot-custom-discovering"
          >
            <Spinner tone="neutral" />
            <Text className="text-label text-muted-foreground">{t`Looking for models…`}</Text>
          </View>
        )}
        {mode === "list" && listed !== null && (
          <View className="gap-[7px]" testID="bot-custom-models">
            <Text className="px-gutter text-label font-semibold uppercase text-text-3">
              {t`Models`}
            </Text>
            <Card pad="none" radius="grouped" className="overflow-hidden">
              {listed.map((modelId, index) => {
                const on = picked.includes(modelId);
                return (
                  <Pressable
                    key={modelId}
                    testID={`bot-custom-model-${modelId}`}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on, disabled: busy }}
                    accessibilityLabel={modelId}
                    disabled={busy}
                    className={`min-h-[44px] flex-row items-center gap-[10px] px-gutter ${index === listed.length - 1 ? "" : "border-b border-hair"}`}
                    onPress={() => togglePicked(modelId)}
                  >
                    <Checkbox checked={on} />
                    <Text numberOfLines={1} className="min-w-0 flex-1 text-body text-foreground">
                      {modelId}
                    </Text>
                  </Pressable>
                );
              })}
            </Card>
          </View>
        )}
        {mode === "manual" && (
          <>
            <Text className="px-gutter text-label text-text-3">
              {t`This endpoint doesn’t list its models. Enter a model ID.`}
            </Text>
            {manual.map((value, index) => (
              <Field
                // 手填行只增不删，下标即身份
                key={index}
                testID={`bot-custom-model-input-${index}`}
                size="auth"
                mono={false}
                label={t`Model ID`}
                value={value}
                maxLength={CUSTOM_ENDPOINT_MODEL_ID_MAX}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
                editable={!busy}
                onChangeText={setManualAt(index)}
              />
            ))}
            {manual.length < CUSTOM_ENDPOINT_MAX_MODELS && (
              <Button
                testID="bot-custom-add-model"
                className="self-start"
                variant="ghost"
                size="small"
                disabled={busy}
                onPress={() => setManual((current) => [...current, ""])}
              >
                {t`Add another model`}
              </Button>
            )}
          </>
        )}
        {modelsError !== null && (
          <FieldError testID="bot-custom-models-error" className="px-gutter">
            {modelsError}
          </FieldError>
        )}
        <Text className="px-gutter text-label text-text-3">
          {t`The key is stored encrypted on Sigla’s servers and only sent to this address. It’s never shown again.`}
        </Text>
        {formError !== null && (
          <FieldError testID="bot-custom-error" className="px-gutter">
            {formError}
          </FieldError>
        )}
        <Button
          testID="bot-custom-submit"
          className="mt-[6px]"
          variant="primary"
          size="large"
          full
          loading={busy}
          disabled={!ready}
          onPress={submit}
        >
          {busy ? t`Testing…` : t`Test and connect`}
        </Button>
      </SheetScrollView>
    </View>
  );
}
