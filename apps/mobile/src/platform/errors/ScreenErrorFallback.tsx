// tab 屏边界（SIGLA-713 三层之②）的回退 UI。挂在 `ScreenDemandBoundary` 同层，屏级降级不影响
// 其余常驻 tab（每屏是 Tabs 路由下的独立子树，一屏的 ErrorBoundary 兜的只是它自己那棵）。
//
// 🔴 文案明说「数据不可用」——所有 5 个 tab 屏都是金融数据屏（价格/持仓/vault/余额），绝不能让
// 用户把降级态误读成「无持仓 / 余额 0」这类看起来正常的空态（SIGLA-713 硬约束）。
import { View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { Button, IconHero } from "../../ui";
import type { ErrorFallbackProps } from "./AppErrorBoundary";

export function ScreenErrorFallback({ retry }: ErrorFallbackProps) {
  const { t } = useLingui();
  const router = useRouter();

  return (
    <View className="flex-1 items-center justify-center bg-background px-6">
      <IconHero
        icon="alert-circle-outline"
        tone="neutral"
        title={t`This screen's data is unavailable right now`}
      >
        {t`Something went wrong while rendering this screen. Your other tabs are unaffected.`}
      </IconHero>
      <View className="mt-5 flex-row gap-2">
        <Button testID="screen-error-retry" variant="secondary" onPress={retry}>
          {t`Retry`}
        </Button>
        <Button
          testID="screen-error-go-home"
          variant="ghost"
          // tab 子树内部切兄弟 tab 用 `.navigate`，不能用 `.replace`——设备档实测过（旧 headless Tabs
          // 容器时期）`.replace` 在这层点了没反应，`SpotMarketsTab` 内部同类跳转用的也是 `.navigate`，
          // 对照证实；NativeTabs（ADR-0157）下照用 `.navigate`（Home 入口同类跳转实测可达）。
          // 落点 = App 的默认首页 Bot tab（SIGLA-2081 起底栏已无 Markets）。
          onPress={() => router.navigate("/(tabs)/bot")}
        >
          {t`Go to Bot`}
        </Button>
      </View>
    </View>
  );
}
