import * as React from "react";

import { cn } from "@sigla/uikit/lib/utils";

interface AutoHeightProps {
  readonly children: React.ReactNode;
  readonly className?: string;
}

/**
 * AutoHeight —— 子内容高度变化时平滑过渡外框高度，替代一帧硬切。
 *
 * 用于内容会随交互整块替换的容器（充提弹窗切资产 / 骨架换表单，高度差可达 150px）。
 * ResizeObserver 量内层真实高度，写成外框的**数值** height，由 CSS transition 插值：
 * - 首次量到值时外框从 `auto` 变 px——`auto` 不可插值，故首帧直接定高、不做进场动画；
 * - 此后恒为 px → px，内容换挡那一帧外框仍钉在旧高度，不会先撑开再缩回。
 *   （曾用 motion `animate={{ height }}`：外框 DOM 偶发停在 `auto`、而 motion 内部值仍是旧高度，
 *   换内容时先被新内容撑到终值、再从旧值重新插值，实测「冲顶 → 回落 140px → 爬升」。）
 * 外框恒 `overflow: hidden` 防过渡期内容溢出；内层 `p-1` / 外框 `-m-1` 给子元素 focus ring 留 4px 不被裁。
 */
export function AutoHeight({ children, className }: AutoHeightProps) {
  const [inner, setInner] = React.useState<HTMLDivElement | null>(null);
  const [height, setHeight] = React.useState<number | null>(null);

  React.useEffect(() => {
    if (inner === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry === undefined) return;
      const next = entry.borderBoxSize[0]?.blockSize ?? entry.contentRect.height;
      setHeight((current) => (current === next ? current : next));
    });
    observer.observe(inner);
    return () => observer.disconnect();
  }, [inner]);

  return (
    <div
      className={cn(
        "-m-1 overflow-hidden transition-[height] duration-200 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none",
        className,
      )}
      style={height === null ? undefined : { height }}
    >
      <div ref={setInner} className="p-1">
        {children}
      </div>
    </div>
  );
}
