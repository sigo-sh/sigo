// 账户摘要行（SIGLA-502）—— 只做原生排版：标签（可点开释义）+ 数值（按投影给的 risk level 着色）。
// 释义 sheet 由行自持（ADR-0233，SIGLA-1917）：有释义的行就地声明一只 `InfoSheet`。
// SIGLA-1064 起风险档照设计稿只着色、不出随行徽标（等级文案改进读屏名）。
// 🔒 零公式、零阈值：`value` 由 `@sigla/portfolio` 的 `AccountModeSummary` 直接给，
// `riskLevel` 也是投影发布的 `normal | high`（>80% 才 high），本文件不认识任何百分比门槛。
import type BigNumber from "bignumber.js";

import { formatLeverage, formatRatioPct } from "@sigla/portfolio/shell";

import { maskBalance } from "../../../platform/format/maskPnl";
import { formatOfficialUsd, pnlTone } from "../../../platform/format/usd";
import { InfoSheet, Row, Sheet, useSheet, type RowTone } from "../../../ui";
import { formatPnlUsd } from "../format";
import type { AccountSummaryInfoMetric } from "./useAccountSummaryInfoText";

export interface AccountSummaryRowSpec {
  readonly label: string;
  readonly value: BigNumber | undefined;
  readonly format: "usd" | "pnl" | "ratio" | "leverage";
  readonly testID: string;
  /** 有释义的行：标签变可点（拉起 sheet）+ 同段文字做 a11y hint。 */
  readonly info?: AccountSummaryInfoMetric;
  /** 风险行（比率）：投影发布的等级，决定数值色；`riskLabel` 只进读屏名（照稿不出徽标）。 */
  readonly riskLevel?: "normal" | "high";
  readonly riskLabel?: string;
  /**
   * 该行所属切片读不到时印的文案（SIGLA-506 的 `Unavailable`）。给了就压过格式化——
   * 折成 `undefined` 走 `--` 会把「没读到」说成「这个账户就是没有」。
   */
  readonly unavailableText?: string;
}

const RISK_TONE: Record<"normal" | "high", RowTone> = {
  normal: "long",
  high: "short",
};

function formatRowValue(row: AccountSummaryRowSpec, hideBalances: boolean): string {
  if (row.unavailableText !== undefined) return row.unavailableText;
  if (row.format === "ratio") return formatRatioPct(row.value);
  if (row.format === "leverage") return formatLeverage(row.value);
  // 只遮**真有值**的金额格：`--` 是「没数据」，遮成掩码会让用户分不清藏起来与没加载出来。
  if (row.value === undefined) return row.format === "pnl" ? "--" : formatOfficialUsd(row.value);
  const text = row.format === "pnl" ? formatPnlUsd(row.value) : formatOfficialUsd(row.value);
  return maskBalance(text, hideBalances);
}

function valueTone(row: AccountSummaryRowSpec, hideBalances: boolean): RowTone | undefined {
  if (row.riskLevel !== undefined) return RISK_TONE[row.riskLevel];
  // 遮罩态一并中性化：只遮数字仍会从红/绿读出方向。
  if (row.format === "pnl") return hideBalances ? undefined : pnlTone(row.value);
  return undefined;
}

export function AccountSummaryRow({
  row,
  hideBalances,
  describe,
  divider,
}: {
  row: AccountSummaryRowSpec;
  hideBalances: boolean;
  describe: (metric: AccountSummaryInfoMetric) => string;
  /** 非首行开 hair 顶边。 */
  divider: boolean;
}) {
  const valueText = formatRowValue(row, hideBalances);
  const info = row.info;
  const description = info === undefined ? undefined : describe(info);
  const hasInfo = info !== undefined && description !== undefined;
  const infoSheet = useSheet();

  return (
    // 风险档照稿只着色、不出徽标；读屏另念随行风险文案（色不是唯一信道）。
    <>
      <Row
        divider={divider}
        label={row.label}
        value={valueText}
        tone={valueTone(row, hideBalances)}
        valueAccessibilityLabel={
          row.riskLabel === undefined ? undefined : `${valueText}, ${row.riskLabel}`
        }
        infoHint={description}
        onLabelPress={hasInfo ? () => void infoSheet.present() : undefined}
        labelTestID={info === undefined ? undefined : `account-summary-info-trigger-${info}`}
        testID={row.testID}
      />
      {hasInfo && (
        <Sheet controller={infoSheet} testID={`account-summary-info-sheet-${info}`}>
          <InfoSheet
            title={row.label}
            description={description}
            onClose={infoSheet.cancel}
            titleTestID={`account-summary-info-title-${info}`}
            bodyTestID={`account-summary-info-body-${info}`}
            closeTestID="account-summary-info-close"
          />
        </Sheet>
      )}
    </>
  );
}
