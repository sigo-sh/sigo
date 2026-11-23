/** 历史表分页器（Portfolio View All，SIGLA-1248）：官方 `1-25 of 549` + 上一页 / 下一页。 */
import type { JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";

import { FlatButton } from "@sigla/uikit/ui/flat";

import type { PagedRows } from "./usePagedRows";

export function AccountHistoryPager({
  pager,
  testId,
}: {
  readonly pager: NonNullable<PagedRows<unknown>["pager"]>;
  readonly testId: string;
}): JSX.Element {
  const { t } = useLingui();
  const { from, to, total } = pager;
  return (
    <div
      className="text-muted-foreground text-label flex items-center justify-end gap-2 px-3 py-2"
      data-testid={testId}
    >
      <span data-testid={`${testId}-range`}>
        <Trans>
          {from}-{to} of {total}
        </Trans>
      </span>
      <FlatButton
        variant="ghost"
        size="small"
        aria-label={t`Previous page`}
        disabled={!pager.hasPrevious}
        onClick={pager.previous}
        data-testid={`${testId}-previous`}
      >
        <ChevronLeftIcon className="size-4" />
      </FlatButton>
      <FlatButton
        variant="ghost"
        size="small"
        aria-label={t`Next page`}
        disabled={!pager.hasNext}
        onClick={pager.next}
        data-testid={`${testId}-next`}
      >
        <ChevronRightIcon className="size-4" />
      </FlatButton>
    </div>
  );
}
