// Bot 页除「对话态」之外各态的屏体（port 自 mobile `BotTabViews`）：只认 props 渲染，判定在 `useBotTab`。
import { useLingui } from "@lingui/react/macro";
import { Bot, Wrench } from "lucide-react";

import { Button } from "@sigla/uikit/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@sigla/uikit/ui/empty";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

import { BotAccessDevDiagnosis } from "@/platform/bot/dev/BotAccessDevDiagnosis";

/** 本机读取阶段（身份 / 会话 / 快照，ADR-0240）：很短，留白不转圈，下一帧就是目标态。 */
export function BotLoadingView() {
  return <div data-testid="bot-loading" className="flex-1" />;
}

/** 没有快照时等 `/bots`：照 `BotHomeView` 的版式排，内容到了不跳布局。 */
export function BotHomeSkeleton() {
  return (
    <div
      className="mx-auto flex w-full max-w-[720px] flex-col gap-7 px-6 pt-28 pb-12"
      data-testid="bot-home-loading"
    >
      <Skeleton className="mx-auto h-9 w-2/3" />
      <Skeleton className="h-28 w-full" />
      <div className="flex flex-col gap-3">
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
      </div>
    </div>
  );
}

/** 未登录：Web 只有扫码配对一条登录路径（ADR-0207），CTA 开登录弹窗。 */
export function BotGuestView({ onLogin }: { readonly onLogin: () => void }) {
  const { t } = useLingui();
  return (
    <div className="flex flex-1 items-center justify-center p-6" data-testid="bot-guest">
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Bot />
          </EmptyMedia>
          <EmptyTitle>{t`Meet your Sigla Bot`}</EmptyTitle>
          <EmptyDescription>
            {t`A teammate that watches markets, checks your risk and reports back. Log in to get started.`}
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button data-testid="bot-guest-login" onClick={onLogin}>
            {t`Log in`}
          </Button>
        </EmptyContent>
      </Empty>
    </div>
  );
}

/** 全局暂停（KV `paused`）：维护中，可重试。 */
export function BotPausedView({ onRetry }: { readonly onRetry: () => void }) {
  const { t } = useLingui();
  return (
    <div className="flex flex-1 items-center justify-center p-6" data-testid="bot-paused">
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Wrench />
          </EmptyMedia>
          <EmptyTitle>{t`Bot is under maintenance`}</EmptyTitle>
          <EmptyDescription>{t`Please check back in a little while.`}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button variant="outline" onClick={onRetry}>
            {t`Try again`}
          </Button>
        </EmptyContent>
      </Empty>
    </div>
  );
}

export function BotAccessErrorView({
  onRetry,
  accessFailure,
}: {
  readonly onRetry: () => void;
  readonly accessFailure: unknown;
}) {
  const { t } = useLingui();
  return (
    <div className="flex flex-1 items-center justify-center p-6" data-testid="bot-access-error">
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{t`Couldn’t reach Bot`}</EmptyTitle>
          <EmptyDescription>{t`Check your connection and try again.`}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button variant="outline" onClick={onRetry}>
            {t`Try again`}
          </Button>
          <BotAccessDevDiagnosis failure={accessFailure} />
        </EmptyContent>
      </Empty>
    </div>
  );
}
