/**
 * 不截断的长流水表（vault 详情的 Order History 可达上万行，SIGLA-983 编排决策 4）分批挂载：
 * 先渲前 {@link PROGRESSIVE_ROWS_PAGE} 行，表底哨兵进入可视区（含表格区内部滚动的裁剪）再追加一批。
 * 全部记录仍可滚动到达，只是不一次性挂上万个 `<tr>`——那会把主线程卡住数秒。
 */
import { useEffect, useState } from "react";

export const PROGRESSIVE_ROWS_PAGE = 200;

export function useProgressiveRows<T>(rows: ReadonlyArray<T>): {
  readonly rows: ReadonlyArray<T>;
  readonly hasMore: boolean;
  /** 挂在表格之后的哨兵节点的 callback ref（state setter，不是 ref 对象）。 */
  readonly attachSentinel: (node: HTMLElement | null) => void;
} {
  const [limit, setLimit] = useState(PROGRESSIVE_ROWS_PAGE);
  const [sentinel, setSentinel] = useState<HTMLElement | null>(null);
  const hasMore = rows.length > limit;

  // 外部系统（IntersectionObserver）：limit 变了重建观察，哨兵仍在可视区就继续追加。
  useEffect(() => {
    if (!sentinel || !hasMore || typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setLimit((current) => current + PROGRESSIVE_ROWS_PAGE);
        }
      },
      { rootMargin: "400px 0px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [sentinel, hasMore, limit]);

  return { rows: hasMore ? rows.slice(0, limit) : rows, hasMore, attachSentinel: setSentinel };
}
