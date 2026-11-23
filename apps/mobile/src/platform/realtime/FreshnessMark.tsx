// 数据块的新鲜度表达（ADR-0324，SIG-70）。壳只表达，不判时：态来自 headless 的 `freshness`。
//
// 语义映射与 web `platform/realtime/FreshnessMark`（SIG-69）同一套，msgid 沿用：
// - `fresh`：无任何标记，原样渲染；
// - `stale`：内容弱化（不透明度 60%、涨跌色失效由调用方传中性 tone）+ `warning` 槽时钟图标，「Delayed」；
// - `lost`：内容同样弱化 + `short` 槽警示图标（本壳「危险」槽，同 SettingsRow destructive），「Live updates lost」。
// 颜色只给状态图标，数值本身退回中性弱化，不另造视觉语言。
//
// - {@link FreshnessMark}：单值 / 小块，图标跟在内容后面；`icon={false}` 只弱化不挂图标（同一块里只留一个图标）；
// - {@link FreshnessFrame}：整块（账户摘要、余额列表），块顶一行轻提示 + 块内容弱化。
import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { FeedFreshness } from "@sigla/shared-kernel";

import { Icon } from "../../ui";
import { useThemeColors } from "../theme/useThemeColors";

type Degraded = Exclude<FeedFreshness, "fresh">;

function useFreshnessLabel(freshness: Degraded): string {
  const { t } = useLingui();
  return freshness === "lost" ? t`Live updates lost` : t`Delayed`;
}

function StatusIcon({ freshness }: { readonly freshness: Degraded }) {
  const colors = useThemeColors();
  const label = useFreshnessLabel(freshness);
  const lost = freshness === "lost";
  return (
    <Icon
      name={lost ? "warning-outline" : "time-outline"}
      size={13}
      color={lost ? colors.short : colors.warning}
      accessibilityLabel={label}
      testID={`freshness-icon-${freshness}`}
    />
  );
}

export function FreshnessMark({
  freshness,
  children,
  icon = true,
  className,
}: {
  readonly freshness: FeedFreshness;
  readonly children: ReactNode;
  readonly icon?: boolean;
  readonly className?: string;
}) {
  if (freshness === "fresh") return <>{children}</>;
  // 只弱化：块级包裹（保持子树原布局），不挂图标。
  if (!icon) {
    return (
      <View testID={`freshness-${freshness}`} className="opacity-60">
        {children}
      </View>
    );
  }
  return (
    <View
      testID={`freshness-${freshness}`}
      className={`flex-row items-center gap-1 ${className ?? ""}`}
    >
      <View className="opacity-60">{children}</View>
      <StatusIcon freshness={freshness} />
    </View>
  );
}

export function FreshnessFrame({
  freshness,
  notice,
  children,
}: {
  readonly freshness: FeedFreshness;
  /** 提示行文案：`stale` / `lost` 各一句，说清影响（调用方走 i18n）。 */
  readonly notice: { readonly stale: string; readonly lost: string };
  readonly children: ReactNode;
}) {
  if (freshness === "fresh") return <>{children}</>;
  return (
    <View testID={`freshness-${freshness}`}>
      <View
        testID="freshness-notice"
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        className="flex-row items-center gap-1.5 px-gutter pb-1.5 pt-1"
      >
        <StatusIcon freshness={freshness} />
        <Text className="min-w-0 flex-1 text-label font-normal text-muted-foreground">
          {freshness === "lost" ? notice.lost : notice.stale}
        </Text>
      </View>
      <View className="opacity-60">{children}</View>
    </View>
  );
}
