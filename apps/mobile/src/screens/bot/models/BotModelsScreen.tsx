// Bot 设置的「Models」页（SIGLA-1992，稿 `mobile-bot-models`，ADR-0241）——overlay `/bot-models`。模型接入 + 使用的模型，流程和 Web 相同：
// 托管不露模型与金额；开关关 = key 保留、bot 用每日额度；服务商的连接与管理在同一只 sheet 里走完（`ModelsSheetBody`）。
import { useEffect } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";

import type { KeyFailure } from "@sigla/agent-tooling";
import { useBotAccess, useBotModelAccess, type ModelUsageView } from "@sigla/bot";
import { ownerKeyFailures, templatesUsable } from "@sigla/bot/shell";
import {
  useBotCredentials,
  useBotCredentialWriting,
  useBotModelSlots,
  useCustomEndpointsEnabled,
  type BotCredential,
  type ModelSlots,
} from "@sigla/model-access";

import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import type { UserSessionMetadata } from "../../../platform/users/userSessionAccess";
import { Button, Header, LoadingPanel, Screen, Sheet, StatePanel } from "../../../ui";
import { HostedUsageCard } from "../HostedUsageCard";
import { useBotOwnerSession } from "../useBotOwnerSession";
import { useOwnerSessionSheet } from "../useOwnerSessionSheet";
import { KeyFailureNotice, UsageExhaustedNotice } from "./ModelNotices";
import { ModelSlotsGroup } from "./ModelSlotsGroup";
import { ModelsSheetBody, type ModelsSheetStep } from "./ModelsSheetBody";
import { OwnKeysAccess } from "./OwnKeysAccess";

export function BotModelsScreen() {
  const { t } = useLingui();
  const session = useBotOwnerSession();
  const demand = useScreenDemand();
  const credentials = useBotCredentials(session, demand);
  const slots = useBotModelSlots(session, demand);
  const access = useBotModelAccess(session, demand);
  const botAccess = useBotAccess(session, demand);
  const keyFailures = ownerKeyFailures(botAccess);
  const router = useRouter();
  const { from } = useLocalSearchParams<{ from?: string }>();
  const usable = templatesUsable(botAccess);
  // 模板详情交接来的模型修复完成后，回到仍保留的详情（SIGLA-1685）。
  useEffect(() => {
    if (from === "templates" && usable === true) router.back();
  }, [from, usable, router]);
  const customEndpoints = useCustomEndpointsEnabled(session, demand);
  // 只认首次加载失败。已有数据时后台刷新失败不能换成错误态，否则 sheet 连同填了一半的表单一起卸载
  const failed = credentials.isLoadingError || slots.isLoadingError || access.isLoadingError;

  return (
    <Screen surface="grouped" underHeader testID="bot-models-screen">
      <Header title={t`Models`} border={false} />
      {failed ? (
        <StatePanel
          testID="bot-models-error"
          fill
          tone="short"
          message={t`Couldn’t reach Bot. Check your connection and try again.`}
          onRetry={() => {
            void credentials.refetch();
            void slots.refetch();
            void access.refetch();
          }}
        />
      ) : credentials.data === undefined ||
        slots.data === undefined ||
        access.data === undefined ? (
        <LoadingPanel testID="bot-models-loading" fill />
      ) : (
        <ModelsContent
          session={session}
          credentials={credentials.data}
          slots={slots.data}
          usage={access.data.mode === "hosted" ? access.data.usage : null}
          keyFailures={keyFailures}
          customEndpoints={customEndpoints}
        />
      )}
    </Screen>
  );
}

function ModelsContent({
  session,
  credentials,
  slots,
  usage,
  keyFailures,
  customEndpoints,
}: {
  readonly session: UserSessionMetadata | null | undefined;
  readonly credentials: readonly BotCredential[];
  readonly slots: ModelSlots | null;
  /** 托管模式的用量；null = 用自带 key。 */
  readonly usage: ModelUsageView | null;
  /** 失效且在用的 key；undefined = `/me` 还没回。 */
  readonly keyFailures: readonly KeyFailure[] | null | undefined;
  /** 自定义端点已开放（KV 开关关着时列表里没有这个入口，SIGLA-1996）。 */
  readonly customEndpoints: boolean;
}) {
  const byok = usage === null;
  const writing = useBotCredentialWriting();
  // sheet 归本组件（ADR-0233）：主体 = 打开时的步骤，之后在 body 内切换；所有者会话一变即收起，旧会话的确认不会落到新会话上
  const sheet = useOwnerSessionSheet<ModelsSheetStep>(session);
  const open = (step: ModelsSheetStep) => void sheet.present(step);

  return (
    <>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-[24px] px-gutter pb-10 pt-[12px]"
      >
        {usage !== null && credentials.length === 0 && <UsageExhaustedNotice usage={usage} />}
        {byok &&
          keyFailures?.map((failure) => (
            <KeyFailureNotice
              key={failure.credentialId}
              failure={failure}
              failures={keyFailures}
              onReplace={() => open({ kind: "replace", credentialId: failure.credentialId })}
            />
          ))}
        {usage !== null && credentials.length === 0 ? (
          <HostedAccess usage={usage} onAdd={() => open({ kind: "list" })} />
        ) : (
          <OwnKeysAccess session={session} credentials={credentials} byok={byok} onStep={open} />
        )}
        {byok && slots !== null && (
          <ModelSlotsGroup session={session} credentials={credentials} slots={slots} />
        )}
      </ScrollView>
      <Sheet
        controller={sheet.controller}
        surface="grouped"
        dismissible={!writing}
        testID="bot-models-sheet"
      >
        {sheet.subject !== null && (
          <ModelsSheetBody
            session={session}
            initialStep={sheet.subject}
            credentials={credentials}
            slots={slots}
            byok={byok}
            customEndpoints={customEndpoints}
            onClose={() => sheet.controller.confirm()}
          />
        )}
      </Sheet>
    </>
  );
}

function HostedAccess({
  usage,
  onAdd,
}: {
  readonly usage: ModelUsageView;
  readonly onAdd: () => void;
}) {
  const { t } = useLingui();
  const router = useRouter();
  return (
    <>
      <View className="gap-[7px]">
        <Text className="px-gutter text-label font-semibold uppercase tracking-wide text-text-3">
          {t`Model access`}
        </Text>
        <Pressable
          testID="bot-models-usage"
          accessibilityRole="button"
          accessibilityLabel={t`Usage`}
          onPress={() => router.push("/bot-usage")}
        >
          <HostedUsageCard usage={usage} />
        </Pressable>
      </View>
      <View className="gap-[7px]">
        <Button testID="bot-models-add-key" variant="primary" size="large" full onPress={onAdd}>
          {t`Add API key`}
        </Button>
        <Text className="px-gutter text-label text-text-3">
          {t`Use your own API key for no usage limit. It’s billed to you by your provider.`}
        </Text>
      </View>
    </>
  );
}
