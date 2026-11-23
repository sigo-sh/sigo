import type { ReactNode } from "react";
import { Pressable, Text, View, type PressableProps } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { toneClass } from "../../foundation/toneClass";
import { Icon } from "../../primitives/icon/Icon";
import { Menu, type MenuOption } from "../menu/Menu";

/** 右侧 pull-down 菜单（SIGLA-1678）：触发件 = 当前档标签 + 上下箭头，交给 `Menu` 原语弹出。 */
export interface SettingsRowMenu<T extends string> {
  /** Android sheet 标题 / iOS Picker 读屏名，通常与行 label 同文案。 */
  readonly title: string;
  readonly options: ReadonlyArray<MenuOption<T>>;
  readonly value: T;
  readonly onSelect: (value: T) => void;
  readonly testID: string;
}

export interface SettingsRowProps<T extends string = string> {
  label: ReactNode;
  sub?: ReactNode;
  control?: ReactNode;
  /** 右侧展示值（短地址 / 当前主题 / 当前语言等一行一值）。与 `chevron` 组成右侧默认布局；有 `control` 时忽略。 */
  value?: ReactNode;
  /** 是否在 `value` 右边带跳转箭头。无 `value` 也可单独使用（如纯跳转行）。 */
  chevron?: boolean;
  /** 右侧挂 pull-down 菜单（值 + `chevron-expand`）；压过 `value` / `chevron`，`control` 仍压过它。行点按归菜单，别再给 `onPress`。 */
  menu?: SettingsRowMenu<T>;
  /** 标签文字后的 6×6 警示点（账户偏好「备份与恢复」）。 */
  dot?: boolean;
  /** 行左侧的身份标识（连接器标等）。不表达状态。 */
  leading?: ReactNode;
  /** 右侧簇里、值 / 箭头之前的 6×6 警示点（备份恢复行）。有 `control` 时忽略。 */
  trailingDot?: boolean;
  /** 破坏性操作行（删除 / 移除）：label 用 `short` 色。确认弹框由调用方在 `onPress` 里先弹。 */
  destructive?: boolean;
  onPress?: () => void;
  last?: boolean;
  testID?: string;
  accessibilityRole?: PressableProps["accessibilityRole"];
  accessibilityState?: PressableProps["accessibilityState"];
  accessibilityLabel?: PressableProps["accessibilityLabel"];
}

function RowLabel({ children, destructive }: { children: ReactNode; destructive: boolean }) {
  if (typeof children !== "string" && typeof children !== "number") return children;
  return (
    <Text className={`text-body font-semibold ${toneClass(destructive ? "short" : undefined)}`}>
      {children}
    </Text>
  );
}

function MenuControl<T extends string>({ menu }: { menu: SettingsRowMenu<T> }) {
  const colors = useThemeColors();
  const selected = menu.options.find((option) => option.value === menu.value);
  return (
    <Menu
      title={menu.title}
      options={menu.options}
      value={menu.value}
      onSelect={menu.onSelect}
      testID={menu.testID}
    >
      <View className="flex-row items-center gap-1.5">
        {selected !== undefined && (
          <Text className="text-body text-muted-foreground">{selected.label}</Text>
        )}
        <Icon name="chevron-expand" size={14} color={colors.text3} />
      </View>
    </Menu>
  );
}

function WarningDot() {
  return <View className="h-[6px] w-[6px] rounded-full bg-warning" />;
}

function RowSub({ children }: { children: ReactNode }) {
  if (typeof children !== "string" && typeof children !== "number") return children;
  return <Text className="mt-0.5 text-label text-text-3">{children}</Text>;
}

export function SettingsRow<T extends string = string>({
  label,
  sub,
  control,
  value,
  chevron = false,
  dot = false,
  leading,
  trailingDot = false,
  menu,
  destructive = false,
  onPress,
  last = true,
  testID,
  accessibilityRole,
  accessibilityState,
  accessibilityLabel,
}: SettingsRowProps<T>) {
  const colors = useThemeColors();
  // inset grouped 行（ADR-0203 决策 5 / SIGLA-2070，iOS 26+ 实测）：单行 52（14/18 + 上下 12，min-h 补到 52），带副标题自然撑高；
  // 分隔线从文字起点（左 16）贯穿到卡片右缘——外层只给左缩进，描边挂内层，末行收掉
  const className = "pl-gutter";
  const bodyClassName =
    "min-h-[52px] flex-row items-center justify-between gap-3 py-3 pr-gutter".concat(
      last ? "" : " border-b border-hair",
    );
  const resolvedControl =
    control ??
    (menu !== undefined ? <MenuControl menu={menu} /> : undefined) ??
    (value !== undefined || chevron || trailingDot ? (
      <View className="flex-row items-center gap-1.5">
        {trailingDot && <WarningDot />}
        {value !== undefined && <Text className="text-body text-text-3">{value}</Text>}
        {chevron && <Icon name="chevron-forward" size={17} color={colors.text3} />}
      </View>
    ) : undefined);
  const content = (
    <View className={bodyClassName}>
      {leading !== undefined && <View className="shrink-0">{leading}</View>}
      <View className="min-w-0 flex-1">
        <View className="flex-row items-center gap-[6px]">
          <RowLabel destructive={destructive}>{label}</RowLabel>
          {dot && <WarningDot />}
        </View>
        {sub !== undefined && <RowSub>{sub}</RowSub>}
      </View>
      {resolvedControl !== undefined && <View className="shrink-0">{resolvedControl}</View>}
    </View>
  );

  if (onPress === undefined) {
    return (
      <View className={className} testID={testID}>
        {content}
      </View>
    );
  }

  return (
    <Pressable
      className={className}
      onPress={onPress}
      testID={testID}
      accessibilityRole={accessibilityRole}
      accessibilityState={accessibilityState}
      accessibilityLabel={accessibilityLabel}
    >
      {content}
    </Pressable>
  );
}
