// 浮起控件外层的渐隐底（ADR-0195 Addendum）：Bot 聊天顶栏向下、输入栏向上从屏底色淡出，列表滚到它们下方时
// 内容被柔和盖住而不是一刀切。只收 6 位 hex（屏底色恒为实心，`palette.test.ts` 钉形态），尾补 `00` 得同色全透明——
// 直接写 `transparent` 会插值成发灰的过渡带。
type FadeEdge = "top" | "bottom";

/**
 * RN `experimental_backgroundImage` 的竖向线性渐变串：`solid` 那一侧实心，`at`（自上而下的百分比）是实心段的边界，
 * 越过它往另一侧淡出。取值照稿字面（顶栏 `top, 72` · 输入栏 `bottom, 45`）。
 */
export function surfaceFade(color: string, solid: FadeEdge, at: number): string {
  const clear = `${color}00`;
  return solid === "top"
    ? `linear-gradient(to bottom, ${color} ${String(at)}%, ${clear})`
    : `linear-gradient(to bottom, ${clear}, ${color} ${String(at)}%)`;
}
