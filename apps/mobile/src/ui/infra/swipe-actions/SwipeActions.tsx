// 列表行滑动动作底座（SIGLA-1680，稿 `mobile-bot` 的 swiped 态）——左滑露出右侧等宽动作键（图标 + 文字，tone 底色），
// 同 iOS Mail / Messages 的 trailing swipe actions；`leadingActions` 是镜像的右侧滑出（SIGLA-2139 私信右滑回复）。
// 点键先收回行再回调；破坏性动作的二次确认归调用方（`useConfirmDestructive`）。
//
// 底座 = RNGH 的 `ReanimatedSwipeable`（RNGH 已是根依赖，`GestureHandlerRootView` 挂在 RootLayout），不另引包。
// 动作面板的透明度跟 `progress` 走：收起的行上动作键完全不可见（ReanimatedSwipeable 只平移内容，面板本身仍铺在行里）。
// 滑动只是快捷路径：同样的动作要在别处（长按菜单 / 详情页）也能到，读屏用户不依赖手势。
import { Pressable, Text } from "react-native";
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from "react-native-gesture-handler/ReanimatedSwipeable";
import Animated, { useAnimatedStyle, type SharedValue } from "react-native-reanimated";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import type { IconName } from "../../foundation/iconName";
import { Icon } from "../../primitives/icon/Icon";

/** 每个动作键的宽（稿：两键共 150）。 */
const ACTION_WIDTH = 75;

export interface SwipeAction<K extends string> {
  readonly key: K;
  readonly label: string;
  readonly icon: IconName;
  /** `info` = 常规（静音 / 归档 / 回复），`warning` = 收藏（星标黄，稿 mobile-search swiped），`short` = 破坏性（删除）。 */
  readonly tone: "info" | "warning" | "short";
  readonly onPress: () => void;
}

const TONE_BG: Record<SwipeAction<string>["tone"], string> = {
  info: "bg-info",
  warning: "bg-warning",
  short: "bg-short",
};

export function SwipeActions<K extends string>({
  actions,
  leadingActions = [],
  testID,
  children,
}: {
  /** 左滑露出（右对齐、从左到右排列；最右 = 离手指最远，放破坏性动作）。 */
  actions: ReadonlyArray<SwipeAction<K>>;
  /** 右滑露出（左对齐、从左到右排列）——如私信的「回复」。不传 = 只允许左滑。 */
  leadingActions?: ReadonlyArray<SwipeAction<K>>;
  /** 根落 `testID`，动作键 = `${testID}-${key}`。 */
  testID: string;
  children: React.ReactNode;
}) {
  return (
    <ReanimatedSwipeable
      testID={testID}
      friction={2}
      rightThreshold={ACTION_WIDTH / 2}
      leftThreshold={ACTION_WIDTH / 2}
      overshootRight={false}
      overshootLeft={false}
      renderRightActions={
        actions.length === 0
          ? undefined
          : (progress, _translation, swipeable) => (
              <ActionPanel
                actions={actions}
                progress={progress}
                swipeable={swipeable}
                testID={testID}
              />
            )
      }
      renderLeftActions={
        leadingActions.length === 0
          ? undefined
          : (progress, _translation, swipeable) => (
              <ActionPanel
                actions={leadingActions}
                progress={progress}
                swipeable={swipeable}
                testID={testID}
              />
            )
      }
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
  actions: ReadonlyArray<SwipeAction<K>>;
  progress: SharedValue<number>;
  swipeable: SwipeableMethods;
  testID: string;
}) {
  const colors = useThemeColors();
  // 收起（progress = 0）时整块隐藏；拖出多少显示多少。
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
          className={`flex-1 items-center justify-center gap-[4px] ${TONE_BG[action.tone]}`}
          onPress={() => {
            swipeable.close();
            action.onPress();
          }}
        >
          <Icon name={action.icon} size={20} color={colors.onFill} />
          <Text className="text-label font-semibold text-on-fill">{action.label}</Text>
        </Pressable>
      ))}
    </Animated.View>
  );
}
