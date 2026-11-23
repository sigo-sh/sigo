// 「Model access」组（稿 `mobile-bot-models` · byok / off）：开关 + 已连接的服务商行 + 添加入口。
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { useSetBotModelAccess } from "@sigla/bot";
import type { BotCredential } from "@sigla/model-access";
import { credentialLabel, formatBalanceAmounts } from "@sigla/model-access/shell";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import type { UserSessionMetadata } from "../../../platform/users/userSessionAccess";
import { FieldError, Icon, SettingsGroup, SettingsRow, Toggle, toneClass } from "../../../ui";
import { useCredentialStatusLine, useRegionLabel, useStatusSince } from "./credentialCopy";
import type { ModelsSheetStep } from "./ModelsSheetBody";
import { ProviderLogo } from "./ProviderLogo";

export function OwnKeysAccess({
  session,
  credentials,
  byok,
  onStep,
}: {
  readonly session: UserSessionMetadata | null | undefined;
  readonly credentials: readonly BotCredential[];
  readonly byok: boolean;
  readonly onStep: (step: ModelsSheetStep) => void;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const setAccess = useSetBotModelAccess(session);
  const label = t`Use your own API key`;
  return (
    <View className="gap-[7px]">
      <SettingsGroup caption={t`Model access`}>
        <SettingsRow
          label={label}
          last={false}
          control={
            <Toggle
              testID="bot-models-switch"
              on={byok}
              accessibilityLabel={label}
              disabled={setAccess.isPending}
              onChange={(next) => setAccess.mutate(next ? "byok" : "hosted")}
            />
          }
        />
        {credentials.map((credential) => (
          <CredentialRow
            key={credential.id}
            credential={credential}
            byok={byok}
            onPress={() => onStep({ kind: "manage", credentialId: credential.id })}
          />
        ))}
        <Pressable
          testID="bot-models-add-provider"
          accessibilityRole="button"
          accessibilityLabel={t`Add provider`}
          className="min-h-[52px] flex-row items-center gap-[12px] px-gutter py-2"
          onPress={() => onStep({ kind: "list" })}
        >
          <View className="size-[36px] items-center justify-center rounded-sm bg-fill-2">
            <Icon name="add" size={18} color={colors.foreground} />
          </View>
          <Text className="text-title text-foreground">{t`Add provider`}</Text>
        </Pressable>
      </SettingsGroup>
      {setAccess.isError ? (
        <FieldError className="px-gutter">{t`Couldn’t reach Bot. Check your connection and try again.`}</FieldError>
      ) : (
        <Text className="px-gutter text-label text-text-3">
          {byok
            ? t`Bots use your keys, not the daily usage limit. Billed to you by each provider.`
            : t`Off. Your keys are kept and bots use the daily usage limit.`}
        </Text>
      )}
    </View>
  );
}

function CredentialRow({
  credential,
  byok,
  onPress,
}: {
  readonly credential: BotCredential;
  readonly byok: boolean;
  readonly onPress: () => void;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const statusLine = useCredentialStatusLine();
  const since = useStatusSince();
  const regionLabel = useRegionLabel();
  const { provider, balance, region, status } = credential;
  const name = credentialLabel(credential);
  // 自定义端点可以有多个：testID 带凭证 id，免得几行同名
  const rowId = provider === "custom" ? `custom-${credential.id}` : provider;
  const amounts = balance?.kind === "amounts" ? formatBalanceAmounts(balance.amounts) : null;
  const meta = [
    region === null ? null : regionLabel(region),
    amounts === null ? null : i18n._(msg({ message: `Balance ${ph({ amounts })}` })),
  ]
    .filter((part) => part !== null)
    .join(" · ");
  return (
    <Pressable
      testID={`bot-models-row-${rowId}`}
      accessibilityRole="button"
      accessibilityLabel={i18n._(msg({ message: `Manage ${ph({ name })}` }))}
      className={`min-h-[60px] flex-row items-center gap-[12px] border-b border-hair px-gutter py-2 ${byok ? "" : "opacity-60"}`}
      onPress={onPress}
    >
      <ProviderLogo provider={provider} size={36} />
      <View className="min-w-0 flex-1 gap-px">
        <Text className="text-title text-foreground">{name}</Text>
        <Text testID={`bot-models-row-status-${rowId}`} className="text-label">
          {byok ? (
            // Mobile 没有 success 色（token 只给 Web）：非交易成功态的存量写法就是 long
            <Text className={toneClass(status === "ok" ? "long" : "warning")}>
              {status === "ok"
                ? t`Connected`
                : statusLine(status, since(credential.statusChangedAt))}
            </Text>
          ) : (
            <Text className="text-text-3">{t`Key kept · not in use`}</Text>
          )}
          {byok && status === "ok" && meta !== "" && (
            <Text className="text-muted-foreground">{` · ${meta}`}</Text>
          )}
        </Text>
      </View>
      <Icon name="chevron-forward" size={14} color={colors.text3} />
    </Pressable>
  );
}
