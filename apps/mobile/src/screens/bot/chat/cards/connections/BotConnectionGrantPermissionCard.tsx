// Grant permission 卡（ADR-0289 §5 / ADR-0290 §4，SIGLA-2394；对齐 web 同名卡）：写 tool 撞上写 scope 在对方被收回（授予仍是 Write）
// 时附在结果里。「Grant permission」就地开系统认证会话补授权，「Manage」进连接详情。没有会话只出说明与 Manage。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import type { BotOwnerSession } from "@sigla/bot";
import type { ConnectionGrantPermissionCard } from "@sigla/connectors";

import { Button, FieldError } from "../../../../../ui";
import { useConnectionWriteUpgrade } from "../../../useConnectionWriteUpgrade";

export function BotConnectionGrantPermissionCard({
  card,
  session,
}: {
  card: ConnectionGrantPermissionCard;
  session?: BotOwnerSession | undefined;
}) {
  const { t } = useLingui();
  const router = useRouter();
  const upgrade = useConnectionWriteUpgrade(session);
  const done = upgrade.phase.kind === "connected";
  return (
    <View
      testID={`bot-card-connection-grant-permission-${card.connectionId}`}
      className="gap-[10px] rounded-card bg-card px-[14px] py-[12px]"
    >
      <View className="gap-[2px]">
        <Text className="text-body font-bold text-foreground" numberOfLines={1}>
          {`${card.title} · ${card.alias}`}
        </Text>
        <Text className="text-label text-text-3">
          {done
            ? t`Permission granted`
            : t`Permission to write was removed. Grant it again so this bot can make changes.`}
        </Text>
      </View>
      {upgrade.failure !== null && (
        <FieldError testID="bot-card-grant-permission-error">{upgrade.failure}</FieldError>
      )}
      <View className="flex-row gap-2">
        {session !== undefined && !done && (
          <Button
            testID="bot-card-grant-permission-button"
            size="small"
            loading={upgrade.busy}
            onPress={() => upgrade.upgrade(card.connectorId, card.connectionId, card.botId)}
          >
            {t`Grant permission`}
          </Button>
        )}
        <Button
          testID="bot-card-grant-permission-manage"
          size="small"
          variant="ghost"
          onPress={() =>
            router.push({ pathname: "/bot-connection", params: { connection: card.connectionId } })
          }
        >
          {t`Manage`}
        </Button>
      </View>
    </View>
  );
}
