// 管理一家已连接的服务商（稿 `mobile-bot-models-sheet-manage`）：状态、区域、余额、key 发往的域名；更换、重新检查、断开。
import { Linking, Pressable, Text, useWindowDimensions, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import {
  useBotCredentialWriting,
  useVerifyBotCredential,
  type BotCredential,
  type BotCredentialFailure,
} from "@sigla/model-access";
import {
  BotCredentialError,
  credentialLabel,
  formatBalanceAmounts,
  providerHosts,
  providerTopUpHost,
  providerTopUpUrl,
} from "@sigla/model-access/shell";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import type { UserSessionMetadata } from "../../../platform/users/userSessionAccess";
import {
  Callout,
  Card,
  FieldError,
  Icon,
  SettingsRow,
  sheetBodyListMaxHeight,
  SheetHeader,
  SheetScrollView,
  toneClass,
} from "../../../ui";
import {
  useCredentialFailureMessage,
  useCredentialStatusLine,
  useRegionLabel,
  useStatusSince,
} from "./credentialCopy";
import { useProviderCopy } from "./providerCopy";
import { ProviderLogo } from "./ProviderLogo";

export function ManageProvider({
  session,
  credential,
  onReplace,
  onDisconnect,
}: {
  readonly session: UserSessionMetadata | null | undefined;
  readonly credential: BotCredential;
  readonly onReplace: () => void;
  readonly onDisconnect: () => void;
}) {
  const { t, i18n } = useLingui();
  const { height } = useWindowDimensions();
  const colors = useThemeColors();
  const statusLine = useCredentialStatusLine();
  const since = useStatusSince();
  const regionLabel = useRegionLabel();
  const failureMessage = useCredentialFailureMessage();
  const providerCopy = useProviderCopy();
  const verify = useVerifyBotCredential(session);
  const writing = useBotCredentialWriting();
  const { provider, status, region, balance, keyLast4, endpoint } = credential;
  const name = credentialLabel(credential);
  // 余额查不到时的落点 = 充值页（按凭证存的区域），页上就有余额；自定义端点没有余额，改列地址和选中的模型（稿 custom，SIGLA-1997）
  const topUp =
    provider === "custom"
      ? null
      : { url: providerTopUpUrl(provider, region), host: providerTopUpHost(provider, region) };
  const time = since(credential.statusChangedAt);
  const checkFailure: BotCredentialFailure | null =
    verify.error instanceof BotCredentialError ? verify.error.failure : null;
  const statusClass = verify.isPending
    ? "text-muted-foreground"
    : toneClass(status === "ok" ? "long" : "warning");

  return (
    <View testID="bot-models-manage">
      <SheetHeader title={name} close={!writing} />
      <SheetScrollView
        style={{ maxHeight: sheetBodyListMaxHeight(height) }}
        contentContainerClassName="gap-[14px] px-gutter pb-[16px] pt-[12px]"
      >
        <View className="flex-row items-center gap-[12px]">
          <ProviderLogo provider={provider} size={44} />
          <Text testID="bot-models-manage-status" className={`flex-1 text-body ${statusClass}`}>
            {verify.isPending
              ? t`Checking…`
              : status === "ok"
                ? t`Connected`
                : statusLine(status, time)}
          </Text>
        </View>
        {status !== "ok" && (
          <Callout tone="warning" alert testID="bot-models-manage-alert">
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
          </Callout>
        )}
        <Card pad="none" radius="grouped" className="overflow-hidden">
          {region !== null && (
            <SettingsRow last={false} label={t`Region`} value={regionLabel(region)} />
          )}
          <SettingsRow
            testID="bot-models-manage-key"
            last={false}
            label={t`API key`}
            value={`••••${keyLast4}`}
          />
          {topUp === null ? null : balance === null ? (
            <SettingsRow
              last={false}
              label={t`Balance`}
              control={
                <Pressable
                  testID="bot-models-manage-balance-link"
                  accessibilityRole="link"
                  className="flex-row items-center gap-1"
                  onPress={() => void Linking.openURL(topUp.url)}
                >
                  <Text className="text-body text-info">
                    {i18n._(msg({ message: `Check on ${ph({ keyHost: topUp.host })}` }))}
                  </Text>
                  <Icon name="open-outline" size={13} color={colors.info} />
                </Pressable>
              }
            />
          ) : (
            <SettingsRow
              testID="bot-models-manage-balance"
              last={false}
              label={t`Balance`}
              value={
                balance.kind === "unlimited"
                  ? t`No limit on this key`
                  : formatBalanceAmounts(balance.amounts)
              }
            />
          )}
          {endpoint !== null && (
            <>
              <SettingsRow
                testID="bot-models-manage-address"
                last={false}
                label={t`Address`}
                value={endpoint.baseUrl}
              />
              <SettingsRow
                testID="bot-models-manage-models"
                last={false}
                label={t`Models`}
                value={endpoint.models.join(", ")}
              />
            </>
          )}
          <View className="gap-0.5 px-gutter py-[10px]">
            <Text className="text-label text-muted-foreground">{t`Sent only to`}</Text>
            <Text className="text-body text-foreground">
              {provider === "custom"
                ? (endpoint?.baseUrl ?? "")
                : providerHosts(provider).join(", ")}
            </Text>
          </View>
        </Card>
        <Text testID="bot-models-manage-note" className="px-gutter text-label text-text-3">
          {provider === "custom"
            ? t`Not tested by Sigla. Every order on this endpoint needs your confirmation.`
            : (providerCopy(provider).planRisk ?? providerCopy(provider).spendLimit)}
        </Text>
        {checkFailure !== null && (
          <FieldError testID="bot-models-manage-error" className="px-gutter">
            {failureMessage(checkFailure, provider, endpoint?.name)}
          </FieldError>
        )}
        <Card pad="none" radius="grouped" className="overflow-hidden">
          <SettingsRow
            testID="bot-models-replace"
            last={false}
            label={t`Replace key`}
            chevron
            accessibilityRole="button"
            {...(verify.isPending ? {} : { onPress: onReplace })}
          />
          <SettingsRow
            testID="bot-models-check"
            last={false}
            label={verify.isPending ? t`Checking…` : t`Check again`}
            accessibilityRole="button"
            {...(verify.isPending ? {} : { onPress: () => verify.mutate(credential.id) })}
          />
          <SettingsRow
            testID="bot-models-disconnect"
            label={t`Disconnect`}
            destructive
            accessibilityRole="button"
            {...(verify.isPending ? {} : { onPress: onDisconnect })}
          />
        </Card>
      </SheetScrollView>
    </View>
  );
}
