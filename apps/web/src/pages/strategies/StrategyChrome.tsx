// 策略页两个面共用的小件（SIGLA-1881）：未登录与加载态、区块标题。ⓘ 说明、模式徽标、部署状态点、迷你权益曲线挪到了
// `platform/strategy/StrategyBadges`（SIGLA-2190，Bot 检查栏也用），各处直接从那里引。
// 说明一律收进 ⓘ（大佬 2026-11-09：页面上不铺大段说明）。
import type { ReactNode } from "react";
import { useLingui } from "@lingui/react/macro";
import { FunctionSquare } from "lucide-react";

import { Button } from "@sigla/uikit/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@sigla/uikit/ui/empty";

/** 本机会话恢复中：留白不转圈，下一帧就是目标态（同 Bot 页）。 */
export function StrategyLoadingView() {
  return <div data-testid="strategy-loading" className="flex-1" />;
}

/** 未登录：Web 只有扫码配对一条登录路径（ADR-0207），CTA 开登录弹窗。 */
export function StrategyGuestView({ onLogin }: { readonly onLogin: () => void }) {
  const { t } = useLingui();
  return (
    <div className="flex flex-1 items-center justify-center p-6" data-testid="strategy-guest">
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FunctionSquare />
          </EmptyMedia>
          <EmptyTitle>{t`Let a script trade for you`}</EmptyTitle>
          <EmptyDescription>{t`Log in to see your strategies.`}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button data-testid="strategy-guest-login" onClick={onLogin}>
            {t`Log in`}
          </Button>
        </EmptyContent>
      </Empty>
    </div>
  );
}

/** 加载失败：可重试。`title` 缺省说「策略」，单个部署 / 回测页传自己的。 */
export function StrategyErrorView({
  onRetry,
  title,
}: {
  readonly onRetry: () => void;
  readonly title?: string;
}) {
  const { t } = useLingui();
  return (
    <div className="flex flex-1 items-center justify-center p-6" data-testid="strategy-error">
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{title ?? t`Couldn’t load your strategies`}</EmptyTitle>
          <EmptyDescription>{t`Please try again in a moment.`}</EmptyDescription>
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

/** 区块标题：h2 + 可选 ⓘ + 右侧附加内容。 */
export function SectionHeading({
  title,
  info,
  children,
}: {
  readonly title: string;
  readonly info?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <div className="flex items-center gap-2 px-1">
      <h2 className="text-title m-0 font-semibold">{title}</h2>
      {info}
      {children}
    </div>
  );
}
