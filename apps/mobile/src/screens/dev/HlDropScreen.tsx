// dev-only：`sigla-testnet://dev/hl-drop?channels=allMids,clearinghouseState` 设置要丢弃的 HL WS channel，
// 设完立刻返回上一屏；`channels` 为空 = 清除；`&offline=1` 强制离线（缺省 = 恢复在线）。路由文件恒在，但 release 包里不改任何设置（`__DEV__` 守卫，见 `devChannelDrop`），
// 只照样离开本屏——否则深链落到一张无法退出的空白页。深链冷启动没有上一屏时回首页。
import { useEffect } from "react";
import { Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";

import {
  getDroppedChannels,
  setDevForcedOffline,
  setDroppedChannels,
} from "../../platform/realtime/devChannelDrop";
import { Screen } from "../../ui";

export function HlDropScreen() {
  const { channels, offline } = useLocalSearchParams<{ channels?: string; offline?: string }>();
  const router = useRouter();
  useEffect(() => {
    if (__DEV__) {
      setDroppedChannels((channels ?? "").split(","));
      setDevForcedOffline(offline === "1");
    }
    if (router.canGoBack()) router.back();
    else router.replace("/");
  }, [channels, offline, router]);
  return (
    <Screen surface="plain">
      <View className="flex-1 items-center justify-center">
        <Text testID="hl-drop-state" className="text-body text-foreground">
          {`dropping: ${getDroppedChannels().join(",") || "none"}`}
        </Text>
      </View>
    </Screen>
  );
}
