// 账户摘要的非-ready 呈现（SIGLA-506）—— skeleton / error+Retry / unavailable / degraded 提示。
//
// 🔒 这几块的存在意义就是**不说金融结论**：加载中不印 `--`、失败不印 `0` 或 `Low risk`，
// 而是说清「这是什么状态、能不能重来」。数值一律由 ready 快照那条路径渲染。
import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { AccountSummaryRead, AccountSummarySnapshot } from "@sigla/portfolio";

import { Card, DegradedNotice, ErrorCard, Skeleton, StatePanel } from "../../ui";

/** 骨架外壳：读屏语义（进度条 + 礼貌播报）两块骨架同一份。 */
function SummarySkeletonFrame({ children }: { children: React.ReactNode }) {
  const { t } = useLingui();
  return (
    <View
      testID="portfolio-account-summary-skeleton"
      accessibilityRole="progressbar"
      accessibilityLabel={t`Loading account summary`}
      accessibilityLiveRegion="polite"
    >
      {children}
    </View>
  );
}

/**
 * 稳定骨架：块尺寸与 ready 版式一一对应，切换时不跳版。
 *
 * 色块自 SIGLA-643 起走 `Skeleton` 原语（同一份 token + 同一份脉冲），不再各自手写
 * `bg-fill-2` / `bg-fill-3` 的裸 View——全仓骨架收敛成一处。
 * SIGLA-1060 起按子视图拆两块：Portfolio 只出价值区，Perps 只出账户模式摘要组。
 */
export function AccountValueSkeleton() {
  const { t } = useLingui();
  return (
    <SummarySkeletonFrame>
      <View className="px-gutter">
        <View className="px-0.5 pt-2">
          <Text className="text-body font-medium text-text-3">{t`Account Value`}</Text>
          <Skeleton className="mt-2 h-9 w-48 rounded-md" />
          <Skeleton className="mt-2 h-4 w-32 rounded-xs" />
        </View>
        <Skeleton className="mt-2 h-[108px] rounded-card" />
      </View>
    </SummarySkeletonFrame>
  );
}

/** SIGLA-1064 照稿版式：大数块（标题 + 36px 大数 + 次行）+ 填充卡内五行（与 ready 态行数一致）。 */
export function AccountModeSummarySkeleton() {
  return (
    <SummarySkeletonFrame>
      <View className="px-gutter">
        <View className="px-0.5 pt-1.5">
          <Skeleton className="h-4 w-24 rounded-xs" />
          <Skeleton className="mt-2 h-9 w-48 rounded-md" />
          <Skeleton className="mt-2 h-4 w-40 rounded-xs" />
        </View>
        <Skeleton className="mt-3.5 h-[196px] rounded-card" />
      </View>
    </SummarySkeletonFrame>
  );
}

/** 终态失败：当前无任何可安全展示的快照。 */
export function AccountSummaryErrorCard({
  onRetry,
  isRetrying,
}: {
  onRetry: () => void;
  isRetrying: boolean;
}) {
  const { t } = useLingui();
  return (
    <ErrorCard
      testID="portfolio-account-summary-error"
      variant="card"
      className="mx-gutter mt-2"
      message={t`We couldn’t load your account summary.`}
      hint={t`Check your connection and try again.`}
      retryLabel={t`Retry loading account summary`}
      onRetry={onRetry}
      isRetrying={isRetrying}
    />
  );
}

/** 非瞬时不可用：重试永远不会改变结果，故不给 Retry。 */
export function AccountSummaryUnavailableCard() {
  const { t } = useLingui();
  return (
    <Card className="mx-gutter mt-2">
      <StatePanel
        testID="portfolio-account-summary-unavailable"
        size="sm"
        message={t`Account summary unavailable`}
      />
    </Card>
  );
}

/**
 * 降级：快照仍自洽，但有切片失败或整份是上次成功值。
 *
 * 两种原因的文案必须分开：有切片彻底不可用时说「保留上一次成功加载的数值」就是假话
 * ——那几格现在是空的，不是旧的。故 `hasUnavailableSlice` 优先于 `isStale`。
 */
export function AccountSummaryDegradedNotice({
  hasUnavailableSlice,
  isStale,
  onRetry,
  isRetrying,
}: {
  hasUnavailableSlice: boolean;
  isStale: boolean;
  onRetry: () => void;
  isRetrying: boolean;
}) {
  const { t } = useLingui();
  return (
    <DegradedNotice
      testID="portfolio-account-summary-degraded"
      className="mx-gutter mt-4"
      message={
        hasUnavailableSlice || !isStale
          ? t`Some account data is unavailable right now.`
          : t`Some account data couldn’t be refreshed. Showing the last values that loaded.`
      }
      retryLabel={t`Retry loading account summary`}
      onRetry={onRetry}
      isRetrying={isRetrying}
    />
  );
}

/**
 * 读状态五态的唯一路由（SIGLA-1060：Portfolio / Perps 两个子视图共用）：loading → 该视图自己的骨架、
 * error → 说明 + Retry、unavailable → 无 Retry 的说明；ready / degraded 才把快照交给数据区。
 */
export function AccountSummaryReadView({
  read,
  skeleton,
  children,
}: {
  read: AccountSummaryRead;
  skeleton: ReactNode;
  children: (snapshot: AccountSummarySnapshot) => ReactNode;
}) {
  if (read.kind === "loading") return skeleton;
  if (read.kind === "error") {
    return <AccountSummaryErrorCard onRetry={read.retry} isRetrying={read.isRetrying} />;
  }
  if (read.kind === "unavailable") return <AccountSummaryUnavailableCard />;
  return children(read.snapshot);
}

/** 只在 degraded 时出提示；其余四态什么都不渲染。 */
export function AccountSummaryDegradedNoticeOf({ read }: { read: AccountSummaryRead }) {
  if (read.kind !== "degraded") return null;
  return (
    <AccountSummaryDegradedNotice
      hasUnavailableSlice={read.unavailableSlices.length > 0}
      isStale={read.isStale}
      onRetry={read.retry}
      isRetrying={read.isRetrying}
    />
  );
}
