// 策略抽屉的几块（SIGLA-2189，稿 `web-bot-chat` drawer；2026-11-18 策略 UI 评审第 4 批，同 mobile 策略摘要 sheet）：出处一行、运行表现
//（模式合计，同策略页 Running performance）、最新一次回测（同对话回测卡的 4 个数，整块进完整报告）。数字是 strategy 侧算好的十进制串，
// 这里只做格式化；版本、代码、逐个部署都在策略页，抽屉不再列。本文件是各块共用的小节外壳：标题 + 右侧附注 + 内容。
import type { ReactNode } from "react";

export function SummarySection({
  title,
  trailing,
  testId,
  children,
}: {
  readonly title: string;
  readonly trailing?: ReactNode;
  readonly testId?: string;
  readonly children: ReactNode;
}) {
  return (
    <section data-testid={testId} className="flex flex-col gap-2">
      <span className="flex items-baseline gap-2">
        <h3 className="text-body-lg m-0 flex-1 font-semibold">{title}</h3>
        {trailing === undefined ? null : (
          <span className="text-muted-foreground text-label">{trailing}</span>
        )}
      </span>
      {children}
    </section>
  );
}
