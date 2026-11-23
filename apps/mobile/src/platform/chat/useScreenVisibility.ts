// 当前屏的「是否在眼前」信号（导航焦点），供 `@sigla/bot` 的 `useConnectionGeneration` 与 App 前后台合并判定。
// 引用稳定（随挂载一次造出）：消费方的订阅 effect 以它为依赖，抖动就会每帧重订阅。
import { useState } from "react";
import { useNavigation } from "expo-router/react-navigation";

import type { BotVisibility } from "@sigla/bot";

export function useScreenVisibility(): BotVisibility {
  const navigation = useNavigation();
  const [source] = useState<BotVisibility>(() => ({
    isVisible: () => navigation.isFocused(),
    subscribe: (listener) => {
      const offFocus = navigation.addListener("focus", () => listener(true));
      const offBlur = navigation.addListener("blur", () => listener(false));
      return () => {
        offFocus();
        offBlur();
      };
    },
  }));
  return source;
}
