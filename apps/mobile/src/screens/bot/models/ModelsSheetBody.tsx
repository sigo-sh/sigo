// 模型区的 sheet（稿 `mobile-bot-connect-model` / `mobile-bot-models-sheet-*`）：添加和管理都在同一只 sheet 内走完，高度贴合内容（过稿决定）。
// 步骤是一个封闭联合，凭证内容总从列表现读，写完读回来界面就跟上。自定义端点（SIGLA-1997）走 `CustomEndpointForm`，入口受 KV 开关管。
import { useState } from "react";
import { Pressable, Text, useWindowDimensions, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { PresetProvider } from "@sigla/agent-tooling";
import { useBotCredentialWriting, type BotCredential, type ModelSlots } from "@sigla/model-access";
import {
  credentialLabel,
  modelLabel,
  offeredProviderRows,
  providerCatalog,
} from "@sigla/model-access/shell";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import type { UserSessionMetadata } from "../../../platform/users/userSessionAccess";
import {
  Button,
  Callout,
  Card,
  Icon,
  SettingsRow,
  sheetBodyListMaxHeight,
  SheetHeader,
  SheetScrollView,
  toneClass,
} from "../../../ui";
import { ConnectProviderForm } from "./ConnectProviderForm";
import { useRegionLabel } from "./credentialCopy";
import { CustomEndpointForm } from "./CustomEndpointForm";
import { DisconnectProvider } from "./DisconnectProvider";
import { ManageProvider } from "./ManageProvider";
import { useProviderCopy } from "./providerCopy";
import { ProviderLogo } from "./ProviderLogo";

export type ModelsSheetStep =
  | { readonly kind: "list" }
  | { readonly kind: "connect"; readonly provider: PresetProvider }
  | { readonly kind: "connect-custom" }
  | { readonly kind: "replace"; readonly credentialId: string }
  | { readonly kind: "done"; readonly credentialId: string; readonly first: boolean }
  | { readonly kind: "manage"; readonly credentialId: string }
  // 断开步带上快照：删除成功读回时凭证已不在列表，sheet 正在收起，不能塌成空白
  | { readonly kind: "disconnect"; readonly credential: BotCredential };

export function ModelsSheetBody({
  session,
  initialStep,
  credentials,
  slots,
  byok,
  customEndpoints,
  onClose,
}: {
  readonly session: UserSessionMetadata | null | undefined;
  /** 打开时的步骤。body 每次呈现重新挂载（ADR-0233），之后的步骤归 body 自己。 */
  readonly initialStep: ModelsSheetStep;
  readonly credentials: readonly BotCredential[];
  readonly slots: ModelSlots | null;
  readonly byok: boolean;
  /** 自定义端点已开放（开关关着时列表里没有这个入口）。 */
  readonly customEndpoints: boolean;
  readonly onClose: () => void;
}) {
  const [step, onStep] = useState(initialStep);
  const list = (
    <ProviderList credentials={credentials} customEndpoints={customEndpoints} onStep={onStep} />
  );
  if (step.kind === "list") return list;
  if (step.kind === "connect-custom") {
    return (
      <CustomEndpointForm
        session={session}
        onBack={() => onStep({ kind: "list" })}
        onSaved={(credential) =>
          onStep({ kind: "done", credentialId: credential.id, first: credentials.length === 0 })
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
  if (step.kind === "disconnect") {
    return (
      <DisconnectProvider
        session={session}
        credential={step.credential}
        credentials={credentials}
        slots={slots}
        byok={byok}
        onRemoved={onClose}
      />
    );
  }
  const credential = credentials.find((item) => item.id === step.credentialId);
  // 这份凭证不在了（别的设备删的）：没有可管理的内容了，回到列表
  if (credential === undefined) return list;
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
          onSaved={toManage}
        />
      );
    case "done":
      return <Connected credential={credential} first={step.first} byok={byok} onClose={onClose} />;
    case "manage":
      return (
        <ManageProvider
          session={session}
          credential={credential}
          onReplace={() => onStep({ kind: "replace", credentialId: credential.id })}
          onDisconnect={() => onStep({ kind: "disconnect", credential })}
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
  readonly onStep: (step: ModelsSheetStep) => void;
}) {
  const { t } = useLingui();
  const { height } = useWindowDimensions();
  const colors = useThemeColors();
  const providerCopy = useProviderCopy();
  const writing = useBotCredentialWriting();
  const rows = offeredProviderRows(credentials);
  return (
    <View testID="bot-models-provider-list">
      <SheetHeader title={t`Add provider`} close={!writing} />
      <SheetScrollView
        style={{ maxHeight: sheetBodyListMaxHeight(height) }}
        contentContainerClassName="gap-[12px] px-gutter pb-[16px] pt-2"
      >
        <Text className="px-gutter text-label text-text-3">
          {t`Pick a provider and paste your API key. Bots use it instead of the daily usage limit.`}
        </Text>
        <Card pad="none" radius="grouped" className="overflow-hidden">
          {rows.map(({ provider, label, credential }, index) => (
            <Pressable
              key={provider}
              testID={`bot-models-provider-${provider}`}
              accessibilityRole="button"
              accessibilityLabel={label}
              className={`min-h-[62px] flex-row items-center gap-[12px] px-gutter py-2 ${index === rows.length - 1 && !customEndpoints ? "" : "border-b border-hair"}`}
              onPress={() =>
                onStep(
                  credential === null
                    ? { kind: "connect", provider }
                    : { kind: "manage", credentialId: credential.id },
                )
              }
            >
              <ProviderLogo provider={provider} size={36} />
              <View className="min-w-0 flex-1">
                <Text className="text-title text-foreground">{label}</Text>
                <Text className="text-label text-muted-foreground">
                  {providerCopy(provider).description}
                </Text>
              </View>
              {credential !== null && (
                <Text
                  className={`text-label ${toneClass(credential.status === "ok" ? "long" : "warning")}`}
                >
                  {credential.status === "ok" ? t`Connected` : t`Not working`}
                </Text>
              )}
              <Icon name="chevron-forward" size={14} color={colors.text3} />
            </Pressable>
          ))}
          {customEndpoints && (
            <Pressable
              testID="bot-models-provider-custom"
              accessibilityRole="button"
              accessibilityLabel={t`Custom endpoint`}
              className="min-h-[62px] flex-row items-center gap-[12px] px-gutter py-2"
              onPress={() => onStep({ kind: "connect-custom" })}
            >
              <ProviderLogo provider="custom" size={36} />
              <View className="min-w-0 flex-1">
                <Text className="text-title text-foreground">{t`Custom endpoint`}</Text>
                <Text className="text-label text-muted-foreground">
                  {providerCopy("custom").description}
                </Text>
              </View>
              <Icon name="chevron-forward" size={14} color={colors.text3} />
            </Pressable>
          )}
        </Card>
      </SheetScrollView>
    </View>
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
  // 第一份凭证用它的缺省模型填两个槽：预设 = 目录默认，自定义端点 = 选中的第一个
  const firstModel =
    credential.provider === "custom"
      ? (credential.endpoint?.models[0] ?? "")
      : providerCatalog(credential.provider).defaultChatModel;
  const model = modelLabel(credential.provider, firstModel);
  return (
    <View testID="bot-models-done">
      <SheetHeader title={t`Connected`} />
      <View className="gap-[14px] px-gutter pb-[16px] pt-[24px]">
        <View className="items-center gap-[10px]">
          <ProviderLogo provider={credential.provider} size={52} />
          <Text className="text-center text-title-lg font-bold text-foreground">
            {i18n._(msg({ message: `${ph({ name })} connected` }))}
          </Text>
          <Text className="text-center text-body text-muted-foreground">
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
                    msg({
                      message: `Turn on Use your own API key to start using ${ph({ name })}.`,
                    }),
                  )}
          </Text>
        </View>
        {credential.provider === "custom" && (
          <Callout
            tone="warning"
            testID="bot-models-custom-done"
            title={t`Every order needs your confirmation`}
          >
            {t`Auto mode and routine auto-trading don’t apply on this endpoint.`}
          </Callout>
        )}
        {credential.region !== null && (
          <Card pad="none" radius="grouped" className="overflow-hidden">
            <SettingsRow
              testID="bot-models-region"
              label={t`Region`}
              value={regionLabel(credential.region)}
            />
          </Card>
        )}
        <Button
          testID="bot-models-done-close"
          variant="primary"
          size="large"
          full
          onPress={onClose}
        >
          {t`Done`}
        </Button>
      </View>
    </View>
  );
}
