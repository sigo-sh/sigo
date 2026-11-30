import { Platform, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { HomeTabBottomInsetContext, useHomeTabContext, type HomeTabKey } from "./homeTabContext.ts";

export function HomeTabScreen({ tab }: { readonly tab: HomeTabKey }) {
  const context = useHomeTabContext();
  const { bottom } = useSafeAreaInsets();
  return (
    // iOS 的标签页安全区包含底栏；Android 由 NativeTabs 的原生 SafeAreaView 让出底栏，不重复补。
    <HomeTabBottomInsetContext value={Platform.OS === "ios" ? bottom : 0}>
      <View
        style={styles.fill}
        className={tab === "spaces" ? "bg-surface-grouped" : "bg-surface-canvas"}
      >
        {context[tab]}
      </View>
    </HomeTabBottomInsetContext>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
