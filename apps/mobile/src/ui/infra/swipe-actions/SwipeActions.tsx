// 列表行滑动动作底座：左滑露出右侧等宽动作键（图标 + 文字，tone 底色）；
// `leadingActions` 是镜像的右滑动作。点键先收回行再回调。
// 滑动只是快捷路径：同样的动作应在别处也能到，读屏用户不依赖手势。
import type { ReactNode } from "react";
import { Pressable, Text } from "react-native";
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from "react-native-gesture-handler/ReanimatedSwipeable";
import Animated, { useAnimatedStyle, type SharedValue } from "react-native-reanimated";

import { useThemeColors } from "../../../platform/theme/useThemeColors.ts";
import type { IconName } from "../../foundation/iconName.ts";
import { Icon } from "../../primitives/icon/Icon.tsx";

const ACTION_WIDTH = 75;

export interface SwipeAction<K extends string> {
  readonly key: K;
  readonly label: string;
  readonly icon: IconName;
  /**
   * `accent` = 常规（品牌强调色底），`warning` = 注意，`destructive` = 破坏性；`neutral` = 中性灰底（如「已读」），
   * `primary` = 强调色底（如「1 小时后」）。
   */
  readonly tone: "accent" | "warning" | "destructive" | "neutral" | "primary";
  readonly onPress: () => void;
}

const TONES: Record<
  SwipeAction<string>["tone"],
  { bg: string; text: string; icon: "fgOnAccent" | "fgOnPrimary" | "fg" }
> = {
  accent: { bg: "bg-accent", text: "text-fg-on-accent", icon: "fgOnAccent" },
  warning: {
    bg: "bg-status-attention",
    text: "text-fg-on-primary",
    icon: "fgOnPrimary",
  },
  destructive: { bg: "bg-danger", text: "text-fg-on-primary", icon: "fgOnPrimary" },
  neutral: { bg: "bg-fill-regular", text: "text-fg", icon: "fg" },
  primary: { bg: "bg-fill-primary", text: "text-fg-on-primary", icon: "fgOnPrimary" },
};

const NO_ACTIONS: readonly never[] = [];

export function SwipeActions<K extends string>({
  actions,
  leadingActions = NO_ACTIONS,
  testID,
  surface,
  children,
}: {
  /** 左滑露出（右对齐、从左到右排列；最右 = 离手指最远，放破坏性动作）。 */
  readonly actions: ReadonlyArray<SwipeAction<K>>;
  /** 右滑露出（左对齐、从左到右排列）。不传 = 只允许左滑。 */
  readonly leadingActions?: ReadonlyArray<SwipeAction<K>>;
  /** 根落 `testID`，动作键 = `${testID}-${key}`。 */
  readonly testID: string;
  /** 可滑动前景在侧栏上盖住未露出的动作，行间也使用侧栏底色。 */
  readonly surface?: "sidebar";
  readonly children: ReactNode;
}) {
  const colors = useThemeColors();
  return (
    <ReanimatedSwipeable
      testID={testID}
      {...(surface === "sidebar" && {
        childrenContainerStyle: { backgroundColor: colors.surfaceSidebar ?? colors.surfaceCanvas },
      })}
      friction={2}
      rightThreshold={ACTION_WIDTH / 2}
      leftThreshold={ACTION_WIDTH / 2}
      overshootRight={false}
      overshootLeft={false}
      {...(actions.length === 0
        ? {}
        : {
            renderRightActions: (progress, _translation, swipeable) => (
              <ActionPanel
                actions={actions}
                progress={progress}
                swipeable={swipeable}
                testID={testID}
              />
            ),
          })}
      {...(leadingActions.length === 0
        ? {}
        : {
            renderLeftActions: (progress, _translation, swipeable) => (
              <ActionPanel
                actions={leadingActions}
                progress={progress}
                swipeable={swipeable}
                testID={testID}
              />
            ),
          })}
    >
      {children}
    </ReanimatedSwipeable>
  );
}

function ActionPanel<K extends string>({
  actions,
  progress,
  swipeable,
  testID,
}: {
  readonly actions: ReadonlyArray<SwipeAction<K>>;
  readonly progress: SharedValue<number>;
  readonly swipeable: SwipeableMethods;
  readonly testID: string;
}) {
  const colors = useThemeColors();
  const reveal = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.max(0, progress.value)),
  }));
  return (
    <Animated.View className="flex-row" style={[reveal, { width: ACTION_WIDTH * actions.length }]}>
      {actions.map((action) => (
        <Pressable
          key={action.key}
          testID={`${testID}-${action.key}`}
          accessibilityRole="button"
          accessibilityLabel={action.label}
          className={`flex-1 items-center justify-center gap-[4px] ${TONES[action.tone].bg}`}
          onPress={() => {
            swipeable.close();
            action.onPress();
          }}
        >
          <Icon name={action.icon} size={20} color={colors[TONES[action.tone].icon]} />
          <Text className={`text-label font-semibold ${TONES[action.tone].text}`}>
            {action.label}
          </Text>
        </Pressable>
      ))}
    </Animated.View>
  );
}
