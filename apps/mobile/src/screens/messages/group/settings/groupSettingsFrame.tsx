// 群设置 push 屏的公共骨架（SIGLA-2334，`mobile-group-settings*` 稿）：每个子页都是 `/group-settings/<groupId>/<页>`，
// 只读群视图查询（不连分片 WS），按我的角色算能力（内核 `groupSettingsAbilitiesOf`）。权限仍由服务端现场判。
import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import {
  useDmSession,
  useGroupView,
  type GroupSettingsAbilities,
  type GroupView,
} from "@sigla/social";
import { groupSettingsAbilitiesOf } from "@sigla/social/shell";

import { ScreenErrorBoundary } from "../../../../platform/navigation/ScreenErrorBoundary";
import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import {
  FormScrollView,
  Header,
  Icon,
  LoadingPanel,
  Screen,
  SettingsRow,
  StatePanel,
} from "../../../../ui";
import { useRouteParam } from "./groupSettingsHooks";

export interface GroupSettingsContext {
  readonly userId: string;
  readonly group: GroupView;
  readonly ability: GroupSettingsAbilities;
  readonly leave: () => ReturnType<ReturnType<typeof useGroupView>["leave"]>;
}

/**
 * 子页骨架：Screen（grouped）+ 群视图加载 / 失败态；就绪后把上下文交给 `children` 自己画 Header 与内容。
 * 没登录（会话过期）同失败态处理——设置屏只能从群页进来，正常不会遇到。
 */
export function GroupSettingsFrame({
  testID,
  title,
  children,
}: {
  readonly testID: string;
  /** 加载 / 失败时的导航栏标题。 */
  readonly title: string;
  readonly children: (context: GroupSettingsContext) => ReactNode;
}) {
  const { t } = useLingui();
  const groupId = useRouteParam("groupId") ?? "";
  const session = useDmSession();
  const view = useGroupView(session?.userId ?? null, groupId);
  const group = view.group;
  return (
    <ScreenErrorBoundary scope="group-settings">
      <Screen surface="grouped" underHeader testID={testID}>
        {session !== null && group !== null ? (
          children({
            userId: session.userId,
            group,
            ability: groupSettingsAbilitiesOf({
              role: group.myRole ?? "member",
              origin: group.origin,
            }),
            leave: view.leave,
          })
        ) : (
          <>
            <Header title={title} border={false} />
            {view.status === "loading" && session !== null ? (
              <LoadingPanel testID={`${testID}-loading`} fill />
            ) : (
              <StatePanel
                testID={`${testID}-error`}
                fill
                tone="short"
                message={t`Couldn’t load the group settings. Check your connection and try again.`}
                retryLabel={t`Try again`}
                onRetry={view.reload}
              />
            )}
          </>
        )}
      </Screen>
    </ScreenErrorBoundary>
  );
}

/** 子页滚动容器：带输入框的页走 `FormScrollView`（键盘避让），组间距 24、左右 16、顶 12（照稿）。 */
export function SettingsScroll({ children }: { readonly children: ReactNode }) {
  return (
    <FormScrollView
      className="flex-1"
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      contentContainerClassName="gap-[24px] px-gutter pb-10 pt-[12px]"
    >
      {children}
    </FormScrollView>
  );
}

/** 卡片外的一行灰字说明 / 校验提示（稿：12/16，左右 16；错误 short、上限 warning）。 */
export function SettingsNote({
  children,
  tone,
  alert = false,
  testID,
}: {
  readonly children: string;
  readonly tone?: "short" | "warning";
  readonly alert?: boolean;
  readonly testID?: string;
}) {
  const colorClass =
    tone === "short" ? "text-short" : tone === "warning" ? "text-warning" : "text-text-3";
  return (
    <Text
      testID={testID}
      accessibilityRole={alert ? "alert" : undefined}
      className={`px-gutter text-label ${colorClass}`}
    >
      {children}
    </Text>
  );
}

/**
 * iOS 单选行（稿 `radio`：选中打勾；整组锁定时未选中的行半透明、不可点）。行即 `SettingsRow`，
 * 右侧放勾，读屏角色 radio + checked。单选组独占一张卡片（末行由这里算）。
 */
export function RadioRows<T extends string>({
  testID,
  value,
  options,
  disabled = false,
  onChange,
}: {
  readonly testID: string;
  readonly value: T;
  readonly options: readonly { readonly value: T; readonly label: string; readonly sub?: string }[];
  readonly disabled?: boolean;
  readonly onChange: (value: T) => void;
}) {
  const colors = useThemeColors();
  return options.map((option, index) => {
    const on = option.value === value;
    const dim = disabled && !on ? { opacity: 0.45 } : undefined;
    return (
      <SettingsRow
        key={option.value}
        testID={`${testID}-${option.value}`}
        last={index === options.length - 1}
        label={
          <Text className="text-body font-semibold text-foreground" style={dim}>
            {option.label}
          </Text>
        }
        {...(option.sub === undefined || option.sub === ""
          ? {}
          : {
              sub: (
                <Text className="mt-0.5 text-label text-text-3" style={dim}>
                  {option.sub}
                </Text>
              ),
            })}
        accessibilityRole="radio"
        accessibilityState={{ checked: on, disabled }}
        accessibilityLabel={option.label}
        control={
          on ? (
            <Icon name="checkmark" size={18} color={colors.primary} />
          ) : (
            <View className="size-[18px]" />
          )
        }
        {...(disabled ? {} : { onPress: () => onChange(option.value) })}
      />
    );
  });
}
