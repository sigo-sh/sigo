// Reconnect 卡（ADR-0295 §9，SIGLA-2393；对齐 web 同名卡）：connector tool 撞上待重新授权的连接时附在结果里。「Reconnect」就地开系统
// 认证会话重新授权（一步修好），「Manage」进连接详情。没有会话（测试 / 异常装配）只出说明与 Manage。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import type { BotOwnerSession } from "@sigla/bot";
import type { ConnectionReconnectCard } from "@sigla/connectors";

import { Button, FieldError } from "../../../../../ui";
import { ReconnectFailureText } from "../../../ReconnectFailureText";
import { useConnectionReconnect } from "../../../useConnectionReconnect";

export function BotConnectionReconnectCard({
  card,
  session,
}: {
  card: ConnectionReconnectCard;
  session?: BotOwnerSession | undefined;
}) {
  const { t } = useLingui();
  const router = useRouter();
  const reconnect = useConnectionReconnect(session, card);
  const done = reconnect.phase.kind === "connected";
  return (
    <View
      testID={`bot-card-connection-reconnect-${card.connectionId}`}
      className="gap-[10px] rounded-card bg-card px-[14px] py-[12px]"
    >
      <View className="gap-[2px]">
        <Text className="text-body font-bold text-foreground" numberOfLines={1}>
          {`${card.title} · ${card.alias}`}
        </Text>
        <Text className="text-label text-text-3">
          {done
            ? t`Reconnected. Your bots can use this account again.`
            : t`This account needs to be reconnected. Your bots keep their access once it’s back.`}
        </Text>
      </View>
      {reconnect.phase.kind === "failed" && (
        <FieldError testID="bot-card-reconnect-error">
          <ReconnectFailureText phase={reconnect.phase} />
        </FieldError>
      )}
      <View className="flex-row gap-2">
        {session !== undefined && !done && (
          <Button
            testID="bot-card-reconnect-button"
            size="small"
            loading={reconnect.busy}
            onPress={reconnect.reconnect}
          >
            {reconnect.label}
          </Button>
        )}
        <Button
          testID="bot-card-reconnect-manage"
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
