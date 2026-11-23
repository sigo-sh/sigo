import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { Text, View, type StyleProp, type ViewStyle } from "react-native";

import { Card } from "../../primitives/card/Card";
import { SectionTitle } from "../../primitives/section-title/SectionTitle";
import { SettingsRow, type SettingsRowProps } from "../settings-row/SettingsRow";

interface SettingsGroupProps {
  title?: ReactNode;
  /** HIG 分组页眉（全大写小字，卡片上方 7）；与 `title`（句首大写的偏好页组标题）二选一。 */
  caption?: string;
  /** 分组注释（HIG grouped footer）：卡片下方一段灰字，行内不再挂说明句。 */
  footer?: string;
  children: ReactNode;
  /**
   * 组内自带滚动容器（虚拟化列表）时让卡片吃满剩余高度。虚拟化列表必须有确定高度才能只渲染视窗内的行，
   * 靠内容撑高会退化成全量渲染。
   */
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
    <View className={fill ? "flex-1" : undefined} style={style}>
      {title !== undefined && title !== null && <SectionTitle>{title}</SectionTitle>}
      {caption !== undefined && (
        <Text className="mb-[7px] px-gutter text-label font-semibold uppercase tracking-wide text-text-3">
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
        // 度量照稿写 px（NativeWind inlineRem=14）：卡片下 7、左右 16
        <Text className="mt-[7px] px-gutter text-label text-text-3">{footer}</Text>
      )}
    </View>
  );
}
