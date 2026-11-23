/**
 * 订单类型 tab 行（Market | Limit | Pro▾ ··· ⓘ）在 perps / spot 两个下单面之间共用的皮肤。
 * 数据接线（tab 集合 / ticket 分发 / testid）仍归各自的 `OrderTypeTabs` / `SpotOrderTypeTabs`，
 * 行尾 ⓘ 见 `OrderTypeHelpTip`。
 *
 * 稿（`https://github.com/berthlab/berth/blob/design-legacy-final/docs/design-system/Berth/pc/order-form.jsx` L522-565）：左靠齐、内容宽、gap 18、行高 30、
 * 底 border；激活下划线 2px 圆角贴底线、色取 `T.accent`（= `--primary`，
 * 与 overlay-shell 选中行同理：跟随用户强调色是设计意图）。
 * 字重按 jojo 稿（`https://github.com/berthlab/berth/blob/design-legacy-final/docs/design-system/jojo/trade/Trade.dc.html:1828-1829`）：tab 12px 恒 400，
 * 激活只靠字色 + 下划线区分。
 */
export const ORDER_TYPE_TAB_STRIP = {
  /** `TabsList variant="line"` 上的覆盖：稿 30px 行高 + 18px 间距；`pb-[5px]` 让 uikit 的 `after:bottom-[-5px]` 指示条正好压在底线上。 */
  list: "border-border h-7.5 w-full justify-start gap-4.5 border-b pb-[5px]",
  /** `TabsTrigger` 上的覆盖：去掉 uikit 的 flex-1 / 内距 / 圆角，字号与下划线按稿（字重走 trigger 默认 400）。 */
  tab: "h-full flex-none rounded-none px-0 py-0 text-label after:rounded-control after:bg-primary",
  /** Pro 下拉触发器：不是 `TabsTrigger`，故 line 指示条要自己画；`group/pro` 供 chevron 旋转。 */
  proTrigger:
    "group/pro focus-visible:outline-ring relative inline-flex h-full cursor-pointer items-center gap-1.25 text-label font-normal whitespace-nowrap transition-colors after:absolute after:inset-x-0 after:bottom-[-5px] after:h-0.5 after:rounded-control after:bg-primary after:transition-opacity focus-visible:outline-1",
  proTriggerActive: "text-foreground after:opacity-100",
  proTriggerIdle: "text-muted-foreground after:opacity-0",
  /** 稿：chevron 13px，展开旋 180°。 */
  proChevron: "size-3.25 transition-transform group-data-[state=open]/pro:rotate-180",
  /** jojo 稿：Pro 下拉 min-width 112、宽随内容撑开。 */
  proMenu: "min-w-28 w-max",
} as const;
