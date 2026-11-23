/**
 * AccountActivityReadNotice —— 账户活动表读失败的统一呈现（SIGLA-1229）。
 *
 * 表只认 `AccountHistoryRead` 的判别（`@sigla/portfolio` 归约）：
 * - `error`（无快照 + 终态失败）：表头下失败文案 + Retry，**不是**骨架也**不是**「没有数据」的空态；
 * - `degraded`（有旧行 + 刷新失败）：旧行照出，表上方非阻断提示 + Retry；
 * - 其余 kind 不出提示。
 * 一份实现给 Positions / Open Orders / 三张历史表，失败文案与 Account summary 同口径（`xxx unavailable`）。
 */
import type { JSX, ReactNode } from "react";
import { Trans } from "@lingui/react/macro";

import type { AccountHistoryRead } from "@sigla/portfolio";
import { Alert, AlertDescription, AlertTitle } from "@sigla/uikit/ui/alert";
import { Button } from "@sigla/uikit/ui/button";

/** 表体只关心读状态，行由宿主另行投影（筛选 / 排序后）交进来，故与行类型无关。 */
export type AccountTableRead = AccountHistoryRead<unknown>;

export function AccountActivityReadNotice({
  read,
  title,
  testId,
}: {
  readonly read: AccountTableRead;
  /** 失败标题（`Positions unavailable` 一族，调用方按表给 Lingui 文案）。 */
  readonly title: ReactNode;
  readonly testId: string;
}): JSX.Element | null {
  if (read.kind !== "error" && read.kind !== "degraded") return null;
  const { retry, isRetrying } = read;
  return (
    <Alert variant="destructive" role="alert" data-testid={testId} className="m-2 w-auto">
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        {read.kind === "degraded" ? (
          <Trans>Showing the last loaded data. Refreshing failed.</Trans>
        ) : (
          <Trans>Unable to load this data. Check your connection and retry.</Trans>
        )}
        <Button type="button" variant="outline" size="small" disabled={isRetrying} onClick={retry}>
          <Trans>Retry</Trans>
        </Button>
      </AlertDescription>
    </Alert>
  );
}
