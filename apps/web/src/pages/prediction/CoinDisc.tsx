/**
 * CoinDisc — 币 / 链的**彩色圆盘 + 首 1~2 个字母**（设计稿 `<Coin>` 的还原）。
 *
 * 它是**定位辅助**不是身份标识——旁边永远跟着完整的 symbol / 链名文字。所以两个圆盘撞字
 * （`USDC` 与 `USDT` 都是 `US`）不是问题：颜色分得开，文字给准确答案。
 *
 * 品牌色与「为什么可以写死 hex」见 `assetBrandColors.ts` 文件头。未收录 → 中性底色（语义 token）。
 */
import type { ReactElement } from "react";

import { cn } from "@sigla/uikit";

import { brandDiscOf } from "./assetBrandColors";

export function CoinDisc({
  /** 币 symbol 或链名——查色与取字都用它。 */
  label,
  size,
  className,
}: {
  readonly label: string;
  /** 圆盘直径（px）。稿子：选择器触发器 22、列表项 20。 */
  readonly size: number;
  readonly className?: string;
}): ReactElement {
  const brand = brandDiscOf(label);
  const initials = label.slice(0, 2).toUpperCase();

  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full font-semibold",
        // 未收录：中性底色（语义 token，随主题走）——比猜一个颜色诚实。
        brand === null && "bg-fill-2 text-muted-foreground",
        brand?.ink === "light" && "text-white",
        brand?.ink === "dark" && "text-black",
        className,
      )}
      // 品牌色是外部事实、不随主题变 ⇒ 走 inline style 而非 theme token（见 assetBrandColors.ts）。
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.4),
        backgroundColor: brand?.bg,
      }}
    >
      {initials}
    </span>
  );
}
