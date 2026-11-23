// 下单卡的两类行原语（SIGLA-594 / ADR-0117）—— perps 与 spot 共用的**纯呈现件**，只格式化不算钱。
//
// `TicketSummaryRow`  = 摘要行（Order Value / Entry Price / Liq. Price / Fees），稿 L448；
// `TicketAvailableRow` = 可用额行（紧贴 Size 输入与滑杆，带充值入口），稿 L533-537。
// `TicketMetricInfoSheet` = 指标释义 sheet（标签可点时拉起；ADR-0233 由持有它的行 / 确认页自持）。
import type { ReactNode } from "react";
import { Trans } from "@lingui/react/macro";

import { InfoSheet, Row, Sheet, useSheetWith, type SubjectSheet } from "../../ui";

/** 缺数据占位（下单卡所有行同一枚字符，与确认页 `DASH` 同源）。 */
export const TICKET_DASH = "—";

export function TicketSummaryRow({
  label,
  value,
  tone = "muted",
  testID,
  info,
}: {
  readonly label: ReactNode;
  readonly value: string;
  /**
   * `alert` 只给**余额不足**（稿 L720 的 `insufficient → T.down`）。强平价不在此列：它是中性读数，
   * 恒红会把「这笔单有强平价」误报成告警。
   */
  readonly tone?: "muted" | "alert";
  readonly testID?: string;
  /** 有释义时标签可点（拉起 sheet）+ 同段文字做 a11y hint。 */
  readonly info?: {
    readonly title: string;
    readonly description: string;
    readonly testID: string;
  };
}) {
  const infoSheet = useSheetWith<TicketMetricInfo>();
  // 稿 L706 / L707：SANS 12 标签 + MONO 12 / w600 数值——即 `Row` 的 xs 档（稿 `T.text3` = muted-foreground）。
  return (
    <>
      <Row
        size="xs"
        label={label}
        value={value}
        tone={tone === "alert" ? "short" : undefined}
        testID={testID}
        infoHint={info?.description}
        labelAccessibilityLabel={info?.title}
        labelTestID={info?.testID}
        onLabelPress={
          info === undefined
            ? undefined
            : () => void infoSheet.present({ title: info.title, description: info.description })
        }
      />
      {info !== undefined && <TicketMetricInfoSheet sheet={infoSheet} />}
    </>
  );
}

/** 指标释义的主体：标题 + 一段说明（打开时快照，在场期间不被换掉）。 */
export interface TicketMetricInfo {
  readonly title: string;
  readonly description: string;
}

/**
 * 指标释义 sheet：声明在谁的子树里就归谁——下单卡的行（独立呈现）、确认 sheet 的 body（叠放其上，
 * Done / 下拉回到确认页，确认页状态不丢）。
 */
export function TicketMetricInfoSheet({
  sheet,
}: {
  readonly sheet: SubjectSheet<TicketMetricInfo, void>;
}) {
  return (
    <Sheet controller={sheet.controller} testID="ticket-metric-info-native-sheet">
      {sheet.subject !== null && (
        <InfoSheet
          title={sheet.subject.title}
          description={sheet.subject.description}
          onClose={sheet.controller.cancel}
          bodyTestID="ticket-metric-info-body"
          closeTestID="ticket-metric-info-close"
        />
      )}
    </Sheet>
  );
}

export function TicketAvailableRow({
  value,
  testID,
  adornment,
}: {
  readonly value: string;
  readonly testID: string;
  /** 数值右侧的挂件（充值入口，SIGLA-598）。本原语只摆位，不认识它做什么。 */
  readonly adornment?: ReactNode;
}) {
  return (
    // 稿 L536：MONO 12 / `T.text`，数值与挂件同一组。
    <Row
      size="xs"
      label={<Trans>Available</Trans>}
      value={value}
      trailing={adornment}
      testID={testID}
    />
  );
}
