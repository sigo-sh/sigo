// 浮起控件外层的渐隐底：浮层从所在屏底色淡出，内容滚到它下方时被柔和盖住而不是一刀切。
// 只收实色 hex（屏底色恒为实心），尾补 `00` 得同色全透明——直接写 `transparent`
// 会插值成发灰的过渡带。
type FadeEdge = "top" | "bottom";

/**
 * RN `experimental_backgroundImage` 的竖向线性渐变串：`solid` 那一侧实心，`at`（自上而下的百分比）
 * 是实心段的边界，越过它往另一侧淡出。
 */
export function surfaceFade(color: string, solid: FadeEdge, at: number): string {
  const clear = `${color}00`;
  return solid === "top"
    ? `linear-gradient(to bottom, ${color} ${String(at)}%, ${clear})`
    : `linear-gradient(to bottom, ${clear}, ${color} ${String(at)}%)`;
}
