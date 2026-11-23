// 行情详情屏的两种呈现（SIGLA-2082，稿 mobile-chart `presentation`）：内容逐项相同，只换外壳。
// - `push`：root Stack 的 push 屏（Trade 顶部看图等），顶栏 = 原生导航栏（`Header`），返回归系统。
// - `sheet`：从全局搜索点市场打开的全屏原生 sheet（持有者 `ChartDetailSheet`），顶栏 = `SheetHeader`
//   （左 ✕ 取消、无把手），Buy / Sell 交给持有者整栈收起再落 Trade。
//   🔒 sheet 里不准出现 `Header`：它配置的是所在 Stack 屏（即背后的搜索页）的原生栏。
import type { ReactNode } from "react";
import { View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { Header, LoadingPanel, Screen, SheetHeader, type SheetHeaderAction } from "../../../ui";

export type ChartPresentation =
  | { readonly kind: "push" }
  | {
      readonly kind: "sheet";
      /** ✕：取消本 sheet（回到背后的搜索页）。 */
      readonly onClose: () => void;
      /** Buy / Sell：方向已预设，持有者负责收起并落到 Trade tab。 */
      readonly onTrade: () => void;
    };

export const PUSH_PRESENTATION: ChartPresentation = { kind: "push" };

/** 屏外框：push 屏铺 `Screen`；sheet 的屏型与 elevated 底色已由 `Sheet` 下发，只要撑满。 */
export function ChartFrame({
  presentation,
  children,
}: {
  readonly presentation: ChartPresentation;
  readonly children: ReactNode;
}) {
  if (presentation.kind === "sheet") return <View className="flex-1">{children}</View>;
  return <Screen surface="plain">{children}</Screen>;
}

/** 市场未就绪：也先给出口（push 的返回键与右滑、sheet 的 ✕），不能等数据。 */
export function ChartLoading({ presentation }: { readonly presentation: ChartPresentation }) {
  return (
    <ChartFrame presentation={presentation}>
      {presentation.kind === "sheet" ? (
        <ChartSheetCloseOnlyHeader onClose={presentation.onClose} />
      ) : (
        <Header border={false} />
      )}
      <LoadingPanel fill />
    </ChartFrame>
  );
}

function ChartSheetCloseOnlyHeader({ onClose }: { readonly onClose: () => void }) {
  return <SheetHeader title="" cancel={useChartSheetCloseAction(onClose)} />;
}

/** sheet 顶栏左位 ✕（加载态与就绪态同一颗）。 */
export function useChartSheetCloseAction(onClose: () => void): SheetHeaderAction {
  const { t } = useLingui();
  return {
    label: t({ message: "Close", context: "dialog-action" }),
    onPress: onClose,
    testID: "chart-sheet-close",
  };
}

/** Buy / Sell 落 Trade：push 屏直接切 tab；sheet 交给持有者整栈收起。 */
export function useOpenTradeFromChart(presentation: ChartPresentation): () => void {
  const router = useRouter();
  if (presentation.kind === "sheet") return presentation.onTrade;
  return () => router.navigate("/(tabs)/trade");
}
