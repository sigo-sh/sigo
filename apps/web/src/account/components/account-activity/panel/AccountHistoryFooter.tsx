/**
 * 历史表底部链接行（官方实测见 `docs/spikes/hl-account-panel-columns/FINDINGS.md`「Trade History」
 * 「Funding History」「Order History」「导出」）：表格下方左侧文字链接，官方顺序
 * `View All` → `Export as CSV` → `Export More`。
 *
 * - `View All`：跳 Portfolio 对应历史 tab；宿主配置给了才出（只交易页）。
 * - `Export as CSV`：只 Trade / Funding History；直接下载、无弹窗，toast「Exported to CSV」。
 *   内容 = 宿主给的导出行（筛选 + 排序后的全部已加载行，不只可见窗口），点击时才取。
 * - `Export More`：只 Trade History；新窗口外链 HL 历史数据说明页。
 */
import type { JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";

import type { AccountFillRow, AccountFundingRow } from "@sigla/portfolio";
import { FlatButton } from "@sigla/uikit/ui/flat";
import { toast } from "@sigla/uikit/ui/sonner";

import { useLocaleLang } from "@/platform/i18n/localeStore";

import type { AccountActivityHistoryFooterConfig } from "../accountActivityConfig";
import { AccountActivityInset } from "./AccountActivityInset";
import {
  downloadHistoryCsv,
  fundingHistoryCsv,
  historyCsvFileName,
  tradeHistoryCsv,
} from "./accountHistoryCsv";

/** 官方「Export More」：HL 历史数据下载说明页。 */
const HL_HISTORICAL_DATA_URL = "https://hyperliquid.gitbook.io/hyperliquid-docs/historical-data";

/** 官方底部文字链接：12px、muted、hover 回前景色，无底色无下划线。 */
const FOOTER_LINK_CLASS =
  "text-muted-foreground hover:text-foreground h-auto p-0 hover:bg-transparent";

/** 历史表 → Portfolio `?tab=` 深链词汇（同 Portfolio 路由的 search 校验）。 */
const PORTFOLIO_HISTORY_TAB = {
  tradeHistory: "trade-history",
  fundingHistory: "funding-history",
  orderHistory: "order-history",
} as const;

type AccountHistoryFooterProps = {
  /** 宿主配置的底部链接（`AccountActivityConfig.historyFooter`）。 */
  readonly links: AccountActivityHistoryFooterConfig;
} & (
  | { readonly table: "tradeHistory"; readonly exportRows: () => ReadonlyArray<AccountFillRow> }
  | {
      readonly table: "fundingHistory";
      readonly exportRows: () => ReadonlyArray<AccountFundingRow>;
    }
  | { readonly table: "orderHistory" }
);

export function AccountHistoryFooter(props: AccountHistoryFooterProps): JSX.Element | null {
  const { t, i18n } = useLingui();
  const lang = useLocaleLang();
  const { links, table } = props;
  const canExportCsv = links.export && table !== "orderHistory";
  if (!links.viewAll && !canExportCsv) return null;

  const exportCsv = (): void => {
    if (props.table === "tradeHistory") {
      downloadHistoryCsv(
        tradeHistoryCsv(props.exportRows(), i18n, lang),
        historyCsvFileName("trade_history", new Date()),
      );
    } else if (props.table === "fundingHistory") {
      downloadHistoryCsv(
        fundingHistoryCsv(props.exportRows(), i18n, lang),
        historyCsvFileName("funding_history", new Date()),
      );
    }
    toast.success(t`Exported to CSV`);
  };

  return (
    <AccountActivityInset
      className="flex items-center gap-4 py-2"
      data-testid="account-history-footer"
    >
      {links.viewAll && <ViewAllLink tab={PORTFOLIO_HISTORY_TAB[table]} />}
      {canExportCsv && (
        <FlatButton variant="ghost" size="small" className={FOOTER_LINK_CLASS} onClick={exportCsv}>
          <Trans>Export as CSV</Trans>
        </FlatButton>
      )}
      {links.export && table === "tradeHistory" && (
        <FlatButton asChild variant="ghost" size="small" className={FOOTER_LINK_CLASS}>
          <a href={HL_HISTORICAL_DATA_URL} target="_blank" rel="noopener noreferrer">
            <Trans>Export More</Trans>
          </a>
        </FlatButton>
      )}
    </AccountActivityInset>
  );
}

function ViewAllLink({
  tab,
}: {
  readonly tab: (typeof PORTFOLIO_HISTORY_TAB)[keyof typeof PORTFOLIO_HISTORY_TAB];
}): JSX.Element {
  const { locale } = useParams({ from: "/$locale" });
  return (
    <FlatButton asChild variant="ghost" size="small" className={FOOTER_LINK_CLASS}>
      <Link to="/$locale/portfolio" params={{ locale }} search={{ tab }}>
        <Trans>View All</Trans>
      </Link>
    </FlatButton>
  );
}
