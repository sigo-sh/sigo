// App 锁 / 隐私遮罩的 JS 挂载点（SIGLA-1494）：根布局里压在全部导航树与 sheet 宿主之上。
// 切换器快照靠原生同步盖的那一层（`modules/sigla-app-lock`，iOS 为深色模糊），这一层只在 App 锁相关时出场（偏好未读回 / 已锁 /
// 锁开着时的锁待定，见 `isShielded`），并承载解锁入口。遮罩只画启动屏同款的品牌底（不渲染任何账户数据）；
// 底下的导航树照常挂着（不卸载，解锁后原样回来）。
// ⚠️ 已知盖不住：RN `Modal`（独立原生层，当前一处：HIP-3 免责声明）。切换器快照
// 仍由原生遮罩挡住；锁屏期间若它开着会浮在锁屏之上——它本身不展示持仓 / 余额。
import { StyleSheet, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { Image } from "expo-image";

import splashIcon from "../../../assets/splash-icon.png";
import { Button } from "../../ui";
import { themePalettes } from "../theme/palette";
import { unlockApp, useAppLockLocked, useAppLockShielded } from "./appLockRuntime";

// 启动屏的底色与图（`app.json` 的 expo-splash-screen 配置：#030303、splash-icon 宽 200 contain）——原生遮罩用的就是启动屏，
// 两边同源才不会在交接时闪一下。启动屏恒为深色，文字取深色主题的 token，不跟随当前主题。
// 🎨 hex 具名豁免（ADR-0185 决策 6「主题加载前渲染的兜底面」，名单在 tooling/eslint-rules/mobile-color.mjs）：
// 底色必须逐字等于原生启动屏配置，不是主题色，主题档变了它也不能跟着变。
const SPLASH_BACKGROUND = "#030303";
const SPLASH_ICON_WIDTH = 200;

export function AppLockGate() {
  const shielded = useAppLockShielded();
  if (!shielded) return null;
  return <AppLockShield />;
}

function AppLockShield() {
  const { t } = useLingui();
  const locked = useAppLockLocked();

  return (
    <View
      style={[StyleSheet.absoluteFill, { backgroundColor: SPLASH_BACKGROUND }]}
      className="items-center justify-center"
      accessibilityViewIsModal
      testID="app-lock-shield"
    >
      <Image
        source={splashIcon}
        contentFit="contain"
        cachePolicy="memory-disk"
        style={{ width: SPLASH_ICON_WIDTH, height: SPLASH_ICON_WIDTH }}
        accessibilityIgnoresInvertColors
      />
      {locked && (
        <View className="absolute inset-x-8 bottom-24 items-center gap-4">
          <Text
            className="text-center text-title font-semibold"
            style={{ color: themePalettes.dark.foreground }}
          >
            {t`Sigla is locked`}
          </Text>
          <Button full size="large" onPress={() => void unlockApp()} testID="app-lock-unlock">
            {t`Unlock`}
          </Button>
        </View>
      )}
    </View>
  );
}
