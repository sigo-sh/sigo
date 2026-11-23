// 订单类型 sheet body（ADR-0063）—— 纯 presentational，由各自的 `*OrderTypeSheet` 容器在持有者的原生 sheet 内渲染（ADR-0233）。
// perps 与 spot **共用本组件**（SIGLA-594 / ADR-0117）：能力差异靠传进来的**档位清单**表达
// （perps 10 档：基础市价/限价 + Pro 的 4 条件单 / Scale / Trailing Stop / TWAP / Chase；
// spot 5 档：无条件单、无 Trailing Stop），
// 不靠分叉出两个组件。各类型的输入字段 / 提交意图由各自 order-ticket 驱动，本 sheet 只派发选择意图。
//
// Chase 是唯一「客户端常驻」的类型（ADR-0103）：HL 没有 chase action，追价循环跑在本 App 进程里。
// 故它在列表上多挂一枚 badge——用户在**选类型这一步**就该知道这条腿的生命周期与其它九种不同。
import { Pressable, Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import type { OrderTypeTab } from "@sigla/perps";

import { useThemeColors } from "../../platform/theme/useThemeColors";
import { Icon } from "../../ui";
import { useOrderTypeLabels } from "./orderTypeLabels";

/** 仅 Chase 为客户端常驻类型；其余九种提交后完全由 HL 托管。 */
const APP_RESIDENT: ReadonlySet<OrderTypeTab> = new Set<OrderTypeTab>(["chase"]);

function TypeRow({
  tab,
  desc,
  selected,
  onSelect,
}: {
  tab: OrderTypeTab;
  desc: string;
  selected: boolean;
  onSelect: () => void;
}) {
  const colors = useThemeColors();
  const labels = useOrderTypeLabels();
  return (
    <Pressable
      testID={`order-type-${tab}`}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      onPress={onSelect}
      className="flex-row items-center justify-between border-b border-hair py-3.5"
    >
      <View className="flex-1 pr-3">
        <View className="flex-row items-center gap-1.5">
          <Text className={`text-title font-bold ${selected ? "text-primary" : "text-foreground"}`}>
            {labels[tab]}
          </Text>
          {APP_RESIDENT.has(tab) && (
            <View
              testID={`order-type-${tab}-app-resident`}
              className="rounded-xs bg-warning/15 px-1.5 py-0.5"
            >
              <Text className="text-caption font-bold uppercase text-warning">
                <Trans>Runs in app</Trans>
              </Text>
            </View>
          )}
        </View>
        <Text className="font-normal mt-0.5 text-label text-text-3">{desc}</Text>
      </View>
      {selected && <Icon name="checkmark" size={18} color={colors.primary} />}
    </Pressable>
  );
}

/**
 * 订单类型清单的共用呈现件（perps 10 档 / spot 5 档同一份，ADR-0117）。
 * 泛型收窄到调用方自己的 tab 词汇——现货传 `SpotOrderTypeTab`，回调即刻是窄类型，不用在壳里回转。
 */
export function OrderTypeSheetView<T extends OrderTypeTab>({
  value,
  basic,
  pro,
  onSelect,
}: {
  value: T;
  /** 基础档（稿 L1427 的无标题段）。 */
  readonly basic: readonly T[];
  /** Pro 档（稿 L1479 的 `PRO` 段）；空数组时整段不渲染。 */
  readonly pro: readonly T[];
  onSelect: (tab: T) => void;
}) {
  const { t } = useLingui();
  const descriptions: Record<OrderTypeTab, string> = {
    market: t`Fill immediately at the best available price.`,
    limit: t`Set a price and wait for the order to fill.`,
    stopLimit: t`Place a limit order after the stop price is reached.`,
    stopMarket: t`Place a market order after the stop price is reached.`,
    takeLimit: t`Place a limit order after the take-profit price is reached.`,
    takeMarket: t`Place a market order after the take-profit price is reached.`,
    scale: t`Place multiple limit sub-orders across a price range.`,
    trailingStop: t`Place a market order once the price retraces from its best level.`,
    twap: t`Execute evenly over time in sub-orders.`,
    chase: t`Follow the best price while remaining a maker.`,
  };
  return (
    <View>
      {basic.map((tab) => (
        <TypeRow
          key={tab}
          tab={tab}
          desc={descriptions[tab]}
          selected={value === tab}
          onSelect={() => onSelect(tab)}
        />
      ))}

      {pro.length > 0 && (
        <Text className="px-0.5 pb-1 pt-4 text-caption font-bold uppercase tracking-wider text-text-3">
          Pro
        </Text>
      )}
      {pro.map((tab) => (
        <TypeRow
          key={tab}
          tab={tab}
          desc={descriptions[tab]}
          selected={value === tab}
          onSelect={() => onSelect(tab)}
        />
      ))}
    </View>
  );
}
