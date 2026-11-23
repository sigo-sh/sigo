// TIF 切换行（SIGLA-594）—— perps 与 spot 共用的**纯呈现件**：右对齐的「当前档 + chevron」，
// 点一下拉起 `TifSheet` 选档（稿 L1558 的触发点 → L2673 的 sheet）。档位词汇与 sheet 装配由各自的
// 绑定层裁决，本组件只画标签。
//
// `lead` 槽（SIGLA-774）：稿把 Reduce only 与 TIF 画在同一行。半屏宽票据省下的这一行直接换成
// 左侧盘口多一档，故由本行接管左侧控件，而不是另起一个容器把两者拼起来——TIF 是条件显示的，
// 拼装容器会在 TIF 缺席时留下一个空壳。现货不传该槽，形态与此前逐字相同。
//
// Chase 档（SIGLA-812）同一行右槽换成 `TicketChaseExecutionRow` 的静态陈述（稿 L577）：每条腿恒是
// ALO，TIF 不可选是追价「只做 maker」的定义本身，故印事实而不是下拉。两件共用 `TicketOptionsRow`
// 的行壳，`lead` 槽的落位规则只写一处。
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { Trans } from "@lingui/react/macro";

import { useThemeColors } from "../../platform/theme/useThemeColors";
import { Icon } from "../../ui";

export function TicketTifRow({
  label,
  onPress,
  testID,
  lead,
}: {
  readonly label: string;
  readonly onPress: () => void;
  readonly testID: string;
  /** 同行左侧控件（当前只有永续的「只减仓」）。缺省即原来的右对齐单控件行。 */
  readonly lead?: ReactNode;
}) {
  const colors = useThemeColors();
  return (
    <TicketOptionsRow lead={lead}>
      <Pressable testID={testID} onPress={onPress} className="flex-row items-center gap-1">
        <Text className="text-label font-semibold text-muted-foreground">{label}</Text>
        <Icon name="chevron-down" size={13} color={colors.mutedForeground} />
      </Pressable>
    </TicketOptionsRow>
  );
}

/** Chase 档的执行方式陈述：不可点的 `ALO · Post only`，占 TIF 下拉的位置。 */
export function TicketChaseExecutionRow({
  testID,
  lead,
}: {
  readonly testID: string;
  /** 同 `TicketTifRow.lead`。 */
  readonly lead?: ReactNode;
}) {
  return (
    <TicketOptionsRow lead={lead}>
      <Text testID={testID} className="text-label font-semibold text-muted-foreground">
        <Trans>ALO · Post only</Trans>
      </Text>
    </TicketOptionsRow>
  );
}

function TicketOptionsRow({
  lead,
  children,
}: {
  readonly lead: ReactNode | undefined;
  readonly children: ReactNode;
}) {
  return (
    <View
      className={`flex-row items-center ${lead === undefined ? "justify-end" : "justify-between"}`}
    >
      {lead}
      {children}
    </View>
  );
}
