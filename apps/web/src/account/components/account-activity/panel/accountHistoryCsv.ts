// 账户历史表「Export as CSV」的内容装配（官方实测见 `docs/spikes/hl-account-panel-columns/FINDINGS.md`
// 「导出」）：列同表头、值同表格显示文本；序列化原语在 `@sigla/shared-kernel`（`toCsv`）、下载原语在 `@sigla/uikit/lib/csv`，下载经
// `downloadHistoryCsv` 补 UTF-8 BOM。
// 时间列与表格同走 shared-kernel 的单一日期门面（表格经 `LocalDateTime`，SIGLA-656）。
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type { AccountFillRow, AccountFundingRow } from "@sigla/portfolio";
import { presentAccountFillTableRow, presentAccountFundingTableRow } from "@sigla/portfolio/shell";
import { formatDateTime, toCsv } from "@sigla/shared-kernel";
import { downloadCsv } from "@sigla/uikit/lib/csv";

/** Trade History（官方 `Time | Market | Direction | Price | Size | Trade Value | Fee | Closed PNL`）。 */
export function tradeHistoryCsv(
  rows: ReadonlyArray<AccountFillRow>,
  i18n: I18n,
  locale: string,
): string {
  return toCsv(
    [
      i18n._(msg`Time`),
      i18n._(msg`Market`),
      i18n._(msg`Direction`),
      i18n._(msg`Price`),
      i18n._(msg({ message: "Size", context: "order-quantity" })),
      i18n._(msg`Trade Value`),
      i18n._(msg`Fee`),
      i18n._(msg`Closed PNL`),
    ],
    rows.map((row) => {
      // 与表格同一份逐行投影（`presentAccountFillTableRows` 的 `view`）：导出值即表格显示文本。
      const view = presentAccountFillTableRow(row);
      return [
        formatDateTime(row.fill.timestamp, locale),
        view.marketLabel,
        row.fill.directionLabel,
        view.price,
        view.size,
        view.tradeValue,
        view.fee,
        view.closedPnl,
      ];
    }),
  );
}

/** Funding History（官方 `Time | Market | Size | Side | Payment | Rate`）。 */
export function fundingHistoryCsv(
  rows: ReadonlyArray<AccountFundingRow>,
  i18n: I18n,
  locale: string,
): string {
  const usdc = i18n._(msg`USDC`);
  return toCsv(
    [
      i18n._(msg`Time`),
      i18n._(msg`Market`),
      i18n._(msg({ message: "Size", context: "order-quantity" })),
      i18n._(msg`Side`),
      i18n._(msg`Payment`),
      i18n._(msg`Rate`),
    ],
    rows.map((row) => {
      const view = presentAccountFundingTableRow(row);
      return [
        formatDateTime(row.event.time, locale),
        view.marketLabel,
        view.size,
        row.event.positionSide,
        `${view.payment} ${usdc}`,
        view.rate,
      ];
    }),
  );
}

/**
 * UTF-8 BOM：Excel 靠它认出 UTF-8，缺了会按系统代码页解码，中文等非 ASCII 表头 / 文案成乱码。
 * 只加在本面板的导出上——uikit 的下载原语 Earn / Staking 也在用，不动它。
 */
const UTF8_BOM = "\uFEFF";

/** 下载账户历史 CSV（内容前补 UTF-8 BOM）。 */
export function downloadHistoryCsv(content: string, fileName: string): void {
  downloadCsv(`${UTF8_BOM}${content}`, fileName);
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** 导出文件名 `<prefix>_YYYYMMDD-HHmmss.csv`（设备本地时间，同表格时间列的时区口径）。 */
export function historyCsvFileName(prefix: string, at: Date): string {
  const date = `${String(at.getFullYear())}${pad2(at.getMonth() + 1)}${pad2(at.getDate())}`;
  const time = `${pad2(at.getHours())}${pad2(at.getMinutes())}${pad2(at.getSeconds())}`;
  return `${prefix}_${date}-${time}.csv`;
}
