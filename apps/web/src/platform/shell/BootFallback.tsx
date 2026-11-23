// Boot Fallback（引导占位）：盖住「文档已到 / JS 未就绪」那段黑屏。
//
// 实测（testnet，3 次冷启，桌面千兆）：first-paint 632~840ms 时页面已刷成 bg-background 的黑，
// 而 FCP 要到 1900~2140ms —— 中间 ~1.27s 全黑。成因是四层 fallback 全渲 null（ClientOnly →
// AppRoot lazy 的 Suspense → AppRoot 的 i18n 门 → Outlet 的 Suspense）。
//
// 两条硬约束（不是偏好，破了这个组件就盖不住它该盖的那段）：
//   1. **零 i18n / 零 uikit 依赖**——它要盖的正是「catalog 未到、chunk 未到」那一态，
//      依赖任何一个都会让它卡在自己要盖的门后面。故：无 <Trans>、无 uikit 组件、
//      样式走同文件内联 <style>（不用 Tailwind 类，少一层对 CSS 产物形态的假设）。
//   2. **四个槽用同一份组件**——`__root.tsx` 的 ClientOnly + Suspense、`AppRoot` 的 i18n 门、
//      `AppRoot` 里包 Outlet 的 Suspense。漏任一处就是「亮一下又黑」。注意它们是四个**独立
//      DOM 节点**，跨边界切换会重挂、水波动画从头起——接缝是「顿一下」，不是零缝。
//
// 视觉 = Sigla 品牌 loading（Twin Candles「你睡，它盯」：大的呼吸、小的眨眼，ADR-0342）。
// 形状直接取 `@sigla/brand` 的图层（纯数据、零 React / i18n 依赖，不违反约束 1），keyframe 自带一份
// `sigla-boot-*`。`@sigla/uikit/ui/logo-loading` 暂时还是旧 Depth Bars 水波：改 uikit 要同步把
// 设计系统组件包发到 Design canvas，canvas 可用时再统一成同一动作。
//
// 底色取 CSS 变量 `--background`、形体取 `--foreground`（`packages/uikit/src/styles/theme.css`）：
// 全局样式是 render-blocking 的 <link>，first-paint 时必已到，且 __root.tsx 的 THEME_BOOTSTRAP
// 已在此前定好深浅色；仍留兜底值，避免样式面重构时整块变透明。品牌标只用黑白，随主题走。
//
// 无障碍：这一态下它是页面上**唯一**的东西，若 `aria-hidden` 掉，屏读用户在整个引导窗口里
// 什么都听不到（与「页面空白」不可区分）。故 `role="status"` + 一段视觉隐藏文本。文本硬编
// 英文是**故意的**：i18n 运行时正是它在等的东西，而此刻文档自称 `<html lang="en">`
// （见 `routes/__root.tsx`），英文与文档声明一致；等真内容到达后由页面自身接管语义。
//
// 🔴 占位必须是 **SVG / 文本 / 图片**，不能拿 `div + border-radius + border` 拼：FCP 只认
// 这几类，纯 div 画的形状**不触发 FCP**。实测本地产物：div 版 first-paint 76ms / FCP 568ms，
// 换 SVG 后两者都是 80ms。黑屏肉眼是没了但指标纹丝不动 = 线上 RUM 仍报「首屏 2 秒黑」，
// 指标与用户实际所见脱节，等于给自己造假绿。
//
// 🔴 慎用淡入：`opacity: 0` 起手期间不算 contentful paint。150ms 这种短淡入实测只推迟个位数
// 毫秒（e2e 的 FCP 闸放行），但时长一拉长就是直接推迟首屏指标。同理动画只动 scale、不动透明度
// ——形体任一时刻都可见，首帧即 contentful。

// 名字绑的是**那段时间**不是当下形态：现在是品牌水波，将来加顶栏骨架也不改名。
//
// 闸：`e2e/specs/boot-fallback.spec.ts` 只证「占位触发 FCP」与「SSR 槽 + i18n 槽」两处——断言必须按
// `data-boot-slot` 指名，否则 SSR 槽会先满足 → 假绿。`route` 槽无闸，靠 review。

import { layerProps, MARK_BOX, markLayers, type Layer } from "@sigla/brand";

const LAYERS = markLayers({ tier: "L", glint: false });
const MASK_COLORS = { fg: "#fff", bg: "#000" };
const MASK_ID = "sigla-boot-mark";

function renderLayer(layer: Layer, key: number) {
  const props = { ...layerProps(layer, MASK_COLORS), "data-part": layer.part };
  switch (layer.tag) {
    case "rect":
      return <rect key={key} {...props} />;
    case "ellipse":
      return <ellipse key={key} {...props} />;
    case "circle":
      return <circle key={key} {...props} />;
    case "path":
      return <path key={key} {...props} />;
  }
}

const BOOT_FALLBACK_STYLE = `
[data-boot-fallback] {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--background, #0a0a0a);
}
[data-boot-fallback] > svg { width: 48px; height: 48px; }
[data-boot-fallback] > span {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
[data-boot-fallback] [data-part] {
  transform-box: fill-box;
}
[data-boot-fallback] [data-part="big"],
[data-boot-fallback] [data-part="bigEyes"] {
  transform-origin: center bottom;
  animation: sigla-boot-breathe 2.4s ease-in-out infinite;
}
[data-boot-fallback] [data-part="smallEyes"] {
  transform-origin: center;
  animation: sigla-boot-blink 2.4s ease-in-out infinite;
}
@keyframes sigla-boot-breathe {
  0%, 100% { scale: 1 1; }
  50% { scale: 1 1.035; }
}
@keyframes sigla-boot-blink {
  0%, 42%, 52%, 100% { scale: 1 1; }
  47% { scale: 1 0.12; }
}
@media (prefers-reduced-motion: reduce) {
  [data-boot-fallback] [data-part] { animation: none; }
}
`;

/**
 * `slot` = 这一份占位由哪个边界渲出来（`client-only` / `app-chunk` / `i18n` / `route`）。
 * 🔴 **不是装饰**：四个槽渲的是同一份标记，`getByTestId("boot-fallback")` 分辨不出是哪一个，
 * 于是「i18n 门那一槽渲的是占位不是 null」这条根本断言不到（试过，是假绿——SSR 那一槽先
 * 满足了 `toBeVisible`）。有了它 `e2e/specs/boot-fallback.spec.ts` 才能指名道姓。
 */
export function BootFallback({ slot }: { slot: "client-only" | "app-chunk" | "i18n" | "route" }) {
  return (
    <div data-boot-fallback data-boot-slot={slot} data-testid="boot-fallback" role="status">
      <style>{BOOT_FALLBACK_STYLE}</style>
      <svg viewBox={`${MARK_BOX.x} ${MARK_BOX.y} ${MARK_BOX.size} ${MARK_BOX.size}`} fill="none">
        <mask
          id={MASK_ID}
          maskUnits="userSpaceOnUse"
          x={MARK_BOX.x}
          y={MARK_BOX.y}
          width={MARK_BOX.size}
          height={MARK_BOX.size}
        >
          {LAYERS.map(renderLayer)}
        </mask>
        <rect
          x={MARK_BOX.x}
          y={MARK_BOX.y}
          width={MARK_BOX.size}
          height={MARK_BOX.size}
          fill="var(--foreground, #f3f3ef)"
          mask={`url(#${MASK_ID})`}
        />
      </svg>
      {/* eslint-disable-next-line react/jsx-no-literals -- 故意不进 i18n：这段占位存在的前提就是 catalog 未到 */}
      <span>Loading</span>
    </div>
  );
}
