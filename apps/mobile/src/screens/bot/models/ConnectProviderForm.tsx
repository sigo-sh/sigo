// 连接 / 更换一家服务商的 key（稿 `mobile-bot-connect-model` · preset）：只填 key，模型用目录默认，区域由服务端判断。错误和下一步写在字段下，
// 验证失败时已有的 key 不受影响。key 只在本组件的 state 里活到 sheet 关闭（原生 sheet 关闭即卸载 body），服务端回来的只有末 4 位；
// 写请求的缓存在表单卸载时清掉（`gcTime: 0`）。
import { useState } from "react";
import { Linking, Pressable, Text, useWindowDimensions, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import * as Clipboard from "expo-clipboard";

import type { ModelProvider } from "@sigla/agent-tooling";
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

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import type { UserSessionMetadata } from "../../../platform/users/userSessionAccess";
import {
  Button,
  Field,
  FieldError,
  Icon,
  sheetBodyListMaxHeight,
  SheetHeader,
  SheetScrollView,
} from "../../../ui";
import { useCredentialFailureMessage } from "./credentialCopy";
import { ModelChoiceGroups } from "./ModelChoiceGroups";
import { useProviderCopy } from "./providerCopy";

export function ConnectProviderForm({
  session,
  provider,
  replacing,
  slots,
  onBack,
  onSaved,
}: {
  readonly session: UserSessionMetadata | null | undefined;
  readonly provider: ModelProvider;
  /** 给了 = 换这份凭证的 key。 */
  readonly replacing?: BotCredential;
  readonly slots: ModelSlots | null;
  readonly onBack: () => void;
  readonly onSaved: (credential: BotCredential) => void;
}) {
  const { t, i18n } = useLingui();
  const { height } = useWindowDimensions();
  const colors = useThemeColors();
  const failureMessage = useCredentialFailureMessage();
  const providerCopy = useProviderCopy();
  const add = useAddBotCredential(session);
  const rotate = useRotateBotCredential(session);
  const save = replacing === undefined ? add : rotate;
  const [apiKey, setApiKey] = useState("");

  // 自定义端点只走「更换」：地址和模型不变，只换 key（新建流程随 SIGLA-1997）
  const endpoint = replacing?.endpoint ?? null;
  const name =
    replacing !== undefined
      ? credentialLabel(replacing)
      : provider === "custom"
        ? ""
        : providerCatalog(provider).label;
  const keyPage =
    provider === "custom"
      ? null
      : { url: providerCatalog(provider).keyPageUrl, host: providerKeyHost(provider) };
  const hosts =
    provider === "custom" ? (endpoint?.baseUrl ?? "") : providerHosts(provider).join(", ");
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
    // 用户拒绝系统粘贴授权时读回空串：不算错误，还能长按输入框粘贴
    const text = await Clipboard.getStringAsync();
    if (text !== "") changeKey(text);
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
    <View testID="bot-connect-form">
      <SheetHeader
        title={
          replacing === undefined
            ? i18n._(msg({ message: `Connect ${ph({ name })}` }))
            : i18n._(msg({ message: `Replace ${ph({ name })}` }))
        }
        close={false}
        {...(save.isPending ? {} : { onBack })}
      />
      <SheetScrollView
        style={{ maxHeight: sheetBodyListMaxHeight(height) }}
        contentContainerClassName="gap-[10px] px-gutter pb-[16px] pt-2"
      >
        <Field
          testID="bot-connect-api-key"
          size="auth"
          label={t`API key`}
          value={apiKey}
          onChangeText={changeKey}
          secure
          mono={false}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          textContentType="password"
          returnKeyType="done"
          onSubmitEditing={submit}
          right={
            <Button
              testID="bot-connect-paste"
              className="ml-1"
              variant="secondary"
              size="small"
              onPress={() => void paste()}
            >
              {t`Paste`}
            </Button>
          }
        />
        {failure !== null && (
          <FieldError testID="bot-connect-error" className="px-gutter">
            {failure}
          </FieldError>
        )}
        {modelChoice.group !== null && (
          <View className="gap-[10px]" testID="bot-connect-models">
            <Text className="px-gutter text-label text-text-3">
              {i18n._(
                msg({
                  message: `Or pick a model this key can use. Anything using ${ph({ name })} switches to it.`,
                }),
              )}
            </Text>
            <ModelChoiceGroups
              label={t`Model for this key`}
              groups={[modelChoice.group]}
              value={modelChoice.value}
              disabled={save.isPending}
              testIdPrefix="bot-connect-model"
              onChoose={({ modelId }) => pickModel(modelId)}
            />
          </View>
        )}
        {replacing !== undefined && (
          <Text className="px-gutter text-label text-text-3">
            {t`Your current key keeps working until the new one passes.`}
          </Text>
        )}
        {keyPage !== null && (
          <Pressable
            testID="bot-connect-key-link"
            accessibilityRole="link"
            className="flex-row items-center gap-1 self-start px-gutter"
            onPress={() => void Linking.openURL(keyPage.url)}
          >
            <Text className="text-label text-info">
              {i18n._(msg({ message: `Get an API key on ${ph({ keyHost: keyPage.host })}` }))}
            </Text>
            <Icon name="open-outline" size={13} color={colors.info} />
          </Pressable>
        )}
        {copy.codingPlan !== null && (
          <Text testID="bot-connect-coding-plan" className="px-gutter text-label text-text-3">
            {copy.codingPlan}
          </Text>
        )}
        <View className="mt-[6px] gap-1 rounded-card bg-card px-gutter py-[12px]">
          {copy.planRisk === null ? (
            <>
              <Text className="text-body font-semibold text-foreground">{t`Limit your spending`}</Text>
              <Text className="text-label text-muted-foreground">{copy.spendLimit}</Text>
            </>
          ) : (
            <>
              <Text className="text-body font-semibold text-foreground">{t`About this plan`}</Text>
              <Text testID="bot-connect-plan-risk" className="text-label text-muted-foreground">
                {copy.planRisk}
              </Text>
              {provider !== "custom" && (
                <Pressable
                  testID="bot-connect-usage-link"
                  accessibilityRole="link"
                  className="flex-row items-center gap-1 self-start"
                  onPress={() => void Linking.openURL(providerTopUpUrl(provider, null))}
                >
                  <Text className="text-label text-info">
                    {i18n._(
                      msg({
                        message: `Check usage on ${ph({ name: providerCatalog(provider).label })}`,
                      }),
                    )}
                  </Text>
                  <Icon name="open-outline" size={13} color={colors.info} />
                </Pressable>
              )}
            </>
          )}
        </View>
        <Text testID="bot-connect-security" className="px-gutter text-label text-text-3">
          {i18n._(
            msg({
              message: `Stored encrypted on Sigla’s servers so routines can run while you’re offline. It’s never shown again and is only sent to ${ph({ hosts })}.`,
            }),
          )}
        </Text>
        <Button
          testID="bot-connect-submit"
          className="mt-[6px]"
          variant="primary"
          size="large"
          full
          loading={save.isPending}
          disabled={trimmedKey === ""}
          onPress={submit}
        >
          {save.isPending ? t`Verifying…` : t`Verify and connect`}
        </Button>
      </SheetScrollView>
    </View>
  );
}
