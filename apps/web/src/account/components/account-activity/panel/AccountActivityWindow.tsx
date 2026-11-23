// 账户历史表的窗口反馈（SIGLA-517）—— 两壳统一的 30 行窗口语义在 web 侧的呈现。
//
// 「筛完零命中」与「账户真实零历史」是两种反馈：前者清掉筛选就能恢复，故必须给出
// 清除入口；后者清了也还是空，给入口只会误导。
// （截断提示「Showing N of M」已按产品裁决去掉，web 不再印；mobile 仍保留。）
import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import { FlatButton } from "@sigla/uikit/ui/flat";

import { AccountActivityEmptyRows } from "./AccountActivityEmptyRows";
import type { AccountActivityWindowModel } from "./accountActivityWindowModel";

export function AccountActivityFilteredEmpty({
  model,
  testId,
}: {
  readonly model: AccountActivityWindowModel;
  readonly testId: string;
}): JSX.Element {
  return (
    <AccountActivityEmptyRows testId={testId}>
      <span className="flex flex-wrap items-center justify-center gap-2">
        <Trans>No records match your filters</Trans>
        <FlatButton
          variant="ghost"
          size="small"
          className="h-auto p-0 underline"
          onClick={model.onClearFilters}
        >
          <Trans>Clear filters</Trans>
        </FlatButton>
      </span>
    </AccountActivityEmptyRows>
  );
}
