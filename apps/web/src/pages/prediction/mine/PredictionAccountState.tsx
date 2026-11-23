/**
 * PredictionAccountState — My Predictions 的状态门（错误 / 加载 / 空 / 内容）。
 *
 * 照 portfolio `ActivityState` 的既有形状（error → loading&&empty → empty → children），
 * 但**多一个它没有的分支**，因为本页有一个 portfolio 没有的失败模式：
 *
 * 🔴 **错地址 = 静默空**（实测：HTTP 200 + `[]`，**不报错**）⇒ 身份没接对的表现是「页面空着」
 * 而不是「页面炸了」。故空态必须说清**为什么**空，不能只写一句「暂无持仓」。
 *
 * ✅ 身份 seam 已随票 03 接通（`usePredictionIdentity` 现在解析出真正的 active 账户地址），
 * 故 `emptyKind` 的两支**语义已改**：不再是「接没接对地址」，而是「查的是指定地址（DEV 覆盖）
 * 还是用户自己的账户」——后者要多补两句诚实的告诫。见 `EmptyKind`。
 *
 * **不得 fallback 到假数据**——`ActivityState` 的 docblock 就是来杀这个反模式的。
 */
import type { ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { AlertTriangle, RefreshCw, Wallet } from "lucide-react";

import { PredictionPositionsTruncatedError } from "@sigla/prediction/shell";
import { Button } from "@sigla/uikit/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@sigla/uikit/ui/empty";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

/** 空态的两种成因——**必须分开说**，见文件头。 */
export type EmptyKind =
  /** 查的是一个指定地址（DEV 覆盖），它就是没持仓/没活动——没有别的话要补。 */
  | "no-data"
  /**
   * 查的是**用户自己的活跃账户**（票 03 接通后的真实路径）：地址是对的，就是空。
   * 但仍有两句必须补（见下方文案）：Sigla 还下不了单，且我们只查 active 账户。
   */
  | "own-account";

function StateSkeleton() {
  const { t } = useLingui();
  return (
    <div aria-busy="true" aria-label={t`Loading`} className="flex flex-col gap-2.5 p-4">
      {[0, 1, 2, 3, 4].map((row) => (
        <Skeleton key={row} className="h-9 w-full" />
      ))}
    </div>
  );
}

export function PredictionAccountState({
  isSignedOut,
  isSessionResolving,
  isLoading,
  isError,
  error,
  isEmpty,
  emptyKind,
  emptyTitle,
  emptyDescription,
  onRetry,
  children,
}: {
  /** 未登录且无 DEV 覆盖 → 连接钱包 CTA。 */
  readonly isSignedOut: boolean;
  /**
   * 🔴 会话解析中（`Initializing`/`Preparing`/`Resolving`）→ **骨架，绝不闪连接 CTA**
   * （ADR-0055 Addendum 的既有教训：会话态未定时闪 CTA 会让已登录用户看到「连接钱包」）。
   */
  readonly isSessionResolving: boolean;
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly error: Error | null;
  readonly isEmpty: boolean;
  readonly emptyKind: EmptyKind;
  readonly emptyTitle: ReactNode;
  readonly emptyDescription: ReactNode;
  readonly onRetry?: (() => void) | undefined;
  readonly children: ReactNode;
}): ReactNode {
  // 会话未定 → 骨架优先于一切（先于 SignedOut 判断，否则就是那个「闪 CTA」的 bug）。
  if (isSessionResolving) return <StateSkeleton />;

  if (isSignedOut) {
    return (
      <Empty className="min-h-[380px]">
        <EmptyHeader>
          <Wallet className="text-muted-foreground mx-auto mb-2 size-6" />
          <EmptyTitle>
            <Trans>Connect your wallet</Trans>
          </EmptyTitle>
          <EmptyDescription>
            <Trans>Connect a wallet to view Polymarket positions for that address.</Trans>
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  if (isError) {
    // 撞 offset 顶：**不是**普通网络错——是「持仓多到取不完」，且我们不知道还剩多少。
    // 响亮地说不知道，而不是把取到的部分假装成全部（重试也没用，故不给 Retry）。
    const isTruncated = error instanceof PredictionPositionsTruncatedError;
    return (
      <Empty className="min-h-[380px]">
        <EmptyHeader>
          <AlertTriangle className="text-warning mx-auto mb-2 size-6" />
          <EmptyTitle>
            {isTruncated ? (
              <Trans>Too many positions to load</Trans>
            ) : (
              <Trans>Unable to load your predictions</Trans>
            )}
          </EmptyTitle>
          <EmptyDescription>
            {isTruncated ? (
              <Trans>
                This address holds more positions than the Polymarket Data API will page through, so
                we can&apos;t show a complete or accurate total. Nothing is shown rather than a
                partial figure that would look complete.
              </Trans>
            ) : (
              <Trans>Something went wrong fetching this data.</Trans>
            )}
          </EmptyDescription>
        </EmptyHeader>
        {!isTruncated && onRetry && (
          <Button
            type="button"
            variant="secondary"
            leftIcon={<RefreshCw className="size-4" />}
            onClick={onRetry}
          >
            <Trans>Retry</Trans>
          </Button>
        )}
      </Empty>
    );
  }

  // 背景重拉不该把已有的表清白（同 ActivityState 的 `isLoading && isEmpty`）。
  if (isLoading && isEmpty) return <StateSkeleton />;

  if (isEmpty) {
    return (
      <Empty className="min-h-[380px]">
        <EmptyHeader>
          <EmptyTitle>{emptyTitle}</EmptyTitle>
          <EmptyDescription>{emptyDescription}</EmptyDescription>
        </EmptyHeader>
        {emptyKind === "own-account" && (
          // 🔴 诚实：不得指挥用户去做当前做不到的事，**也不得说我们做不到当前做得到的事**。
          //
          // ⚠️ 这段文案**已经因为同一个原因过时两次**——它描述的是「Sigla 还缺什么能力」，而能力
          // 一直在往前走：
          //   1. 旧版说「this page isn't linked to your Polymarket account」→ seam 接通后成了谎；
          //   2. 上一版说「Sigla doesn't place Polymarket orders yet」→ 下单跑通后又成了谎，
          //      而且它在劝退用户去用一个**已经能用**的功能。
          // ⇒ 教训：**别在文案里描述自己的能力边界**，那是会漂的。只留与用户账户结构有关的告诫
          //   （下面这句），它不随我们的能力变化。
          <EmptyDescription className="text-muted-foreground/80 text-label max-w-[420px]">
            <Trans>
              This is your active Polymarket account — if you traded on polymarket.com under a
              different wallet type, those positions live elsewhere and aren&apos;t shown here.
            </Trans>
          </EmptyDescription>
        )}
      </Empty>
    );
  }

  return children;
}
