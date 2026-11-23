// 行情详情屏底部 tab 骨架（perps / spot 共用一份，SIGLA-597）—— 下划线切换 + 横滑（SIGLA-604）。
// 纯呈现件：tab 表与面板由容器注入，现货不适用的面（Funding）**缺席**而非留空（ADR-0117）。
// 面板不在本件里 import——否则现货面会顺带把 perps 的资金费图整棵拖进来。
import { useState, type ReactNode } from "react";
import { View } from "react-native";

import { SwipeTabs } from "../../../ui";

export interface ChartBottomTabSpec {
  readonly key: string;
  readonly label: string;
  /** 与 tab 同行、贴右端的附属控件（当前只有 Book tab 的档位聚合 chip）。 */
  readonly right?: ReactNode;
  readonly render: () => ReactNode;
}

export function ChartBottomTabsShell({
  tabs,
}: {
  readonly tabs: ReadonlyArray<ChartBottomTabSpec>;
}) {
  const [tabKey, setTabKey] = useState(tabs[0]?.key ?? "");
  const active = tabs.find((tab) => tab.key === tabKey) ?? tabs[0];

  return (
    <View className="mt-3.5 px-gutter">
      {/* 下划线 tab 头（右端挂当前 tab 的附属控件，照稿与 tab 同行）+ 可横滑的面板身 */}
      <SwipeTabs
        value={active?.key ?? ""}
        onChange={setTabKey}
        testID="chart-tab"
        tabsClassName="mb-3"
        tabs={tabs.map(({ key, label, right, render }) => ({
          value: key,
          label,
          right: right === undefined ? undefined : <View className="mb-2">{right}</View>,
          render,
        }))}
      />
    </View>
  );
}
