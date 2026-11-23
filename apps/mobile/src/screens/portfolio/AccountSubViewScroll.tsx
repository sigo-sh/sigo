// Account 三子视图共用的滚动容器（SIGLA-1060）：每个子视图各自一份，作横滑 pager 的一页（SIGLA-1097）。
// 选中页 ±1 同时在场，二次点底部 Account tab 回顶只由选中页（`active`）认领，邻页不占槽。
//
// 下拉刷新由各子视图传入**自己读的**手势通道（不扇出）。🔒 `refreshing` 受控于通道的手势生命周期。
import type { ReactNode } from "react";
import { ScrollView, type ScrollViewInstance } from "react-native";

import { TabBarSpacer } from "../../platform/navigation/TabBarSpacer";
import { useTabScrollToTopScrollView } from "../../platform/navigation/tabScrollToTop";
import { PullRefreshControl } from "../../ui";

export interface SubViewRefresh {
  readonly isRefreshing: boolean;
  readonly refresh: () => Promise<unknown>;
}

export function AccountSubViewScroll({
  refresh,
  active,
  testID,
  children,
}: {
  refresh: SubViewRefresh;
  /** 本页是不是 pager 的选中页：只有选中页接「回顶」信号。 */
  active: boolean;
  testID: string;
  children: ReactNode;
}) {
  const scrollRef = useTabScrollToTopScrollView<ScrollViewInstance>(active ? "portfolio" : null);
  return (
    <ScrollView
      ref={scrollRef}
      testID={testID}
      contentContainerClassName="pb-12 pt-1"
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <PullRefreshControl
          refreshing={refresh.isRefreshing}
          onRefresh={() => void refresh.refresh()}
        />
      }
    >
      {children}
      <TabBarSpacer />
    </ScrollView>
  );
}
