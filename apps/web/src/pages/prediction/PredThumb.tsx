import { useState, type ReactElement } from "react";
import { TrendingUp } from "lucide-react";

import { cn } from "@sigla/uikit";

/** 卡片档 40（`md`）/ 头条横幅档 44（`lg`，照稿 size=44）。 */
const SIZE_CLASS = {
  md: { box: "size-10", icon: "size-5" },
  lg: { box: "size-11", icon: "size-[22px]" },
} as const;

/**
 * PredThumb — 事件缩略图（binary / multi 卡 + 头条横幅共用）：真实图渲 <img>，缺失 / 加载失败 →
 * 中性占位盘。装饰性（标题在相邻标题元素）→ alt=""。
 */
export function PredThumb({
  imageUrl,
  size = "md",
}: {
  readonly imageUrl: string | null;
  readonly size?: "md" | "lg";
}): ReactElement {
  const [broken, setBroken] = useState(false);
  const { box, icon } = SIZE_CLASS[size];
  if (!imageUrl || broken) {
    return (
      <span
        className={cn(
          "bg-fill text-muted-foreground rounded-container flex shrink-0 items-center justify-center",
          box,
        )}
      >
        <TrendingUp className={icon} />
      </span>
    );
  }
  return (
    <img
      src={imageUrl}
      alt=""
      className={cn("rounded-container shrink-0 object-cover", box)}
      onError={() => setBroken(true)}
    />
  );
}
