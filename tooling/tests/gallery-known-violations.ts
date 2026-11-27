import type { GalleryId, GalleryTheme } from "../../apps/web/src/gallery/catalog.ts";

/**
 * 组件 Gallery 的已知 axe 违规（SIGO-136 偏差）：组件或 token 层面的存量问题，本票只登记不修。
 * 每条限定页、规则、主题和最多节点数；节点数变多或换了规则仍然失败，修好一条后从这里删掉。
 */
export interface KnownViolation {
  readonly entry: GalleryId;
  readonly rule: string;
  readonly themes: readonly GalleryTheme[];
  readonly nodes: number;
  readonly reason: string;
}

const both = ["light", "dark"] as const;
const light = ["light"] as const;

export const KNOWN_VIOLATIONS: readonly KnownViolation[] = [
  {
    entry: "badge",
    rule: "color-contrast",
    themes: light,
    nodes: 9,
    reason: "浅色下彩色角标 = 状态色文字叠同色 /20 底，对比度 3.5–4.3，低于 4.5（token）",
  },
  {
    entry: "card",
    rule: "color-contrast",
    themes: light,
    nodes: 1,
    reason: "卡片动作区的 green 角标，同 badge",
  },
  {
    entry: "page-header",
    rule: "color-contrast",
    themes: light,
    nodes: 1,
    reason: "工具栏里的 green 角标，同 badge",
  },
  {
    entry: "alert",
    rule: "color-contrast",
    themes: light,
    nodes: 2,
    reason:
      "destructive / destructive-banner 的说明文字 danger 叠卡片或 danger/10 底，4.1–4.3（token）",
  },
  {
    entry: "number-field",
    rule: "color-contrast",
    themes: light,
    nodes: 1,
    reason: "错误态数值 danger 叠 fill-regular 井底，4.27（token）",
  },
  {
    entry: "request-card",
    rule: "color-contrast",
    themes: light,
    nodes: 3,
    reason:
      "浅色下「等你回复 · N 分钟」是 status-attention 叠 status-attention-dim，4.45，差一点到 4.5（token，与窗格等你回复条同一组合，SIGO-142 登记）",
  },
  {
    entry: "chat-thread",
    rule: "color-contrast",
    themes: light,
    nodes: 2,
    reason: "同 request-card：对话视图里的请求卡片等待时长",
  },
  {
    entry: "pane-card-chat",
    rule: "color-contrast",
    themes: light,
    nodes: 2,
    reason: "同 request-card：卡片对话视图里的请求卡片等待时长",
  },
  {
    entry: "number-field",
    rule: "target-size",
    themes: both,
    nodes: 6,
    reason: "NumberField 的清除按钮 ✕ 只有约 9×15px，小于 24px（组件）",
  },
  {
    entry: "sidebar",
    rule: "target-size",
    themes: both,
    nodes: 1,
    reason: "SidebarMenuAction 约 19px，小于 24px（组件，沿用 shadcn 尺寸）",
  },
  {
    entry: "calendar",
    rule: "label-content-name-mismatch",
    themes: both,
    nodes: 70,
    reason: "react-day-picker 日期按钮 aria-label 是完整日期，可见文字只有日号（库行为）",
  },
  {
    entry: "date-picker-open",
    rule: "label-content-name-mismatch",
    themes: both,
    nodes: 35,
    reason: "同 calendar：DatePicker 展开后的日期按钮来自 react-day-picker",
  },
  {
    entry: "command",
    rule: "aria-required-children",
    themes: both,
    nodes: 2,
    reason: "cmdk 的 listbox 里放 role=separator；无结果时 listbox 为空（库行为）",
  },
  {
    entry: "navigation-menu",
    rule: "aria-hidden-focus",
    themes: both,
    nodes: 1,
    reason: "Radix NavigationMenu 展开时的焦点代理 span 带 aria-hidden 和 tabindex=0（库行为）",
  },
  {
    entry: "select-open",
    rule: "aria-hidden-focus",
    themes: both,
    nodes: 1,
    reason: "Radix Select 展开时给 #root 加 aria-hidden，内部按钮仍可聚焦（库行为）",
  },
  {
    entry: "flat-select-open",
    rule: "aria-hidden-focus",
    themes: both,
    nodes: 1,
    reason: "同 select-open",
  },
  {
    entry: "scroll-area",
    rule: "scrollable-region-focusable",
    themes: both,
    nodes: 2,
    reason: "ScrollArea 视口不可聚焦，内容无可聚焦元素时键盘无法滚动（组件）",
  },
];
