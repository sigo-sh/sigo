// 线程骨架（ADR-0229 §1，SIGLA-1898）：3 条交替的气泡占位，不判空线程。两处用同一份、同一位置：
// - 同步中、还没有任何内容（没有副本的首次进入）；
// - 列表已挂上、首次落点还没稳定（列表隐藏着在测量，见 `useThreadFollow`）。
// 浮在滚动视口顶上的零高度 sticky 层里，不参与排版——不推动列表、不影响落点计算；两处切换时位置不变。
// 版式对齐就绪态：bot 产出左侧整宽的正文行、用户消息右侧气泡（统一消息行同一份间距 / 圆角 / 行高）。
import { useLingui } from "@lingui/react/macro";

import { cn } from "@sigla/uikit";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

/** 一行正文的占位：高 = 就绪态 `text-body-lg leading-6` 的行高。 */
function Line({ className }: { className: string }) {
  return <Skeleton className={cn("h-6", className)} />;
}

export function ThreadSkeleton({ column, compact }: { column: string; compact: boolean }) {
  const { t } = useLingui();
  return (
    <div className="pointer-events-none sticky top-0 h-0">
      <div
        role="status"
        aria-label={t`Loading`}
        data-testid="bot-thread-skeleton"
        className={cn(column, "flex flex-col gap-5", compact ? "px-3 pt-4" : "px-6 pt-6")}
      >
        <div className="flex flex-col gap-1">
          <Line className="w-11/12" />
          <Line className="w-3/4" />
        </div>
        <div className="flex justify-end">
          {/* 用户气泡：py-2 + 一行 leading-6 = 40px */}
          <Skeleton className="rounded-surface h-10 w-2/5" />
        </div>
        <div className="flex flex-col gap-1">
          <Line className="w-full" />
          <Line className="w-5/6" />
          <Line className="w-1/2" />
        </div>
      </div>
    </div>
  );
}
