import type { ReactElement } from "react";
import { Trans } from "@lingui/react/macro";
import { Link, useParams, useSearch } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";

import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";

/**
 * `Go to live market` —— 回到当前正在直播那一盘（US 17）。同页**两个位置**共用这一件：
 * 图卡读数行尾的 pill，和已结算时侧栏结束卡底部那条整宽 CTA（ADR-0065 A-18 D8）。
 *
 * 🔴 回归入口是**显式按钮不是自动跳转**（PRD D5）：窗口在眼前结算 / 从 pill 点进历史窗时，用户此刻
 * 可能正在看结算结果或正要下单——抽走页面既打断他，又往 history 里塞垃圾。
 *
 * 与 chip / pill 同为**真路由导航**，因此原样转发本页 search（`?view=` / `?side=`）——连着回看多盘时
 * 视图与选侧不该在「回到直播」这一跳上被打回默认档（US 23）。
 */
export function GoToLiveMarketLink({
  targetSlug,
  variant,
  testId,
}: {
  readonly targetSlug: string;
  /** `pill` = 读数行尾的次级小钮；`cta` = 结束卡底部的整宽主按钮。 */
  readonly variant: "pill" | "cta";
  readonly testId: string;
}): ReactElement {
  const { locale } = useParams({ from: "/$locale" });
  // 原样转发本页 search 态（默认档在 URL 里就是「没这个参」）——壳不在这里再归一一次。
  const search = useSearch({ from: "/$locale/prediction_/markets/$eventSlug" });
  const isPill = variant === "pill";
  return (
    <Button
      asChild
      size="large"
      {...(isPill ? { variant: "secondary" as const, radius: "full" as const } : {})}
      className={cn("gap-1.5", isPill ? "ml-3 shrink-0" : "mt-1 w-full")}
    >
      <Link
        to="/$locale/prediction/markets/$eventSlug"
        params={{ locale, eventSlug: targetSlug }}
        search={search}
        data-testid={testId}
      >
        {/* 与 chip 上的 live 红点同一个尺寸（`size-1.5`）——同页多处「直播」信号不该差一像素。
            次级钮在面板底色上用语义 short 色，主按钮在实心底上用反色。 */}
        <span
          className={cn(
            "size-1.5 animate-pulse rounded-full",
            isPill ? "bg-short" : "bg-primary-foreground",
          )}
          aria-hidden="true"
        />
        <Trans>Go to live market</Trans>
        <ChevronRight className="size-3.5" aria-hidden="true" />
      </Link>
    </Button>
  );
}
