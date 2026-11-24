// 设置分组：标题 / HIG 页眉 + 卡片行 + 分组注释。
// 行末自动标记 last，分隔线由 SettingsRow 内层描边收口。
import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { Text, View, type StyleProp, type ViewStyle } from "react-native";

import { Card } from "../../primitives/card/Card.tsx";
import { SettingsRow, type SettingsRowProps } from "../settings-row/SettingsRow.tsx";

interface SettingsGroupProps {
  title?: ReactNode;
  caption?: string;
  footer?: string;
  children: ReactNode;
  fill?: boolean;
  style?: StyleProp<ViewStyle>;
}

function isSettingsRow(child: ReactNode): child is ReactElement<SettingsRowProps> {
  return isValidElement<SettingsRowProps>(child) && child.type === SettingsRow;
}

export function SettingsGroup({
  title,
  caption,
  footer,
  children,
  fill = false,
  style,
}: SettingsGroupProps) {
  const childArray = Children.toArray(children);
  const lastRowIndex = childArray.findLastIndex(isSettingsRow);
  const rows = childArray.map((child, index) => {
    if (!isSettingsRow(child)) return child;
    return cloneElement(child, { last: child.props.last ?? index === lastRowIndex });
  });

  return (
    <View className={fill ? "flex-1" : ""} style={style}>
      {title !== undefined && title !== null && (
        <Text className="mb-2 px-4 text-title font-semibold text-foreground">{title}</Text>
      )}
      {caption !== undefined && (
        <Text className="mb-[7px] px-4 text-label font-semibold uppercase tracking-wide text-text-3">
          {caption}
        </Text>
      )}
      <Card
        pad="none"
        radius="grouped"
        className={fill ? "flex-1 overflow-hidden" : "overflow-hidden"}
      >
        {rows}
      </Card>
      {footer !== undefined && (
        <Text className="mt-[7px] px-4 text-label text-text-3">{footer}</Text>
      )}
    </View>
  );
}
