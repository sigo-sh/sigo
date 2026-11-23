/**
 * `TwapScheduleSummary` —— TWAP 子单调度摘要（TWAP 模式下替代下单面 footer），perps 与现货共用。
 *
 * 与官方下单区同三行：Runtime / Size per Suborder / Fees（不印 Frequency / Order Count）。
 * 纯呈现：各行值由调用方从各自票据投影并用各自 market 格式化后传入；费率未到印 `--`。
 * - Runtime 取调度的总分钟数，非法时长也照常显示（合法性由 `invalidTwapDuration` blocker 表达）；
 *   三格全空（0 分钟）时值为空，与官方一致
 * - 每子单量是**客户端 estimate 而非协议值**（HL 实际切片由服务端定），调用方带 `~` 前缀
 * - Fees 与官方同口径印**费率档**（taker / maker）而非本单金额：TWAP 按 30s 切片分批成交，
 *   母单提交时并不存在一个可确认的成交额
 *
 * 跨面共享件 ⇒ 住两个下单面（order-form / spot）的最近共同祖先（禁兄弟面互引）。
 */
import type { JSX, ReactNode } from "react";
import { Trans } from "@lingui/react/macro";

import { TwapRuntimeLabel } from "./TwapRuntimeLabel";

const DASH = "--";

function Row({
  label,
  value,
  testId,
}: {
  readonly label: ReactNode;
  readonly value: ReactNode;
  readonly testId: string;
}): JSX.Element {
  return (
    <div className="flex items-center justify-between">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-muted-foreground font-mono tabular-nums" data-testid={testId}>
        {value}
      </span>
    </div>
  );
}

export function TwapScheduleSummary({
  totalMinutes,
  sizePerSuborder,
  fees,
}: {
  /** 三格合计分钟数（含非法时长）；0 = 三格全空。 */
  readonly totalMinutes: number;
  /** 已格式化的每子单量（含 `~` 与单位）。 */
  readonly sizePerSuborder: string;
  /** 已格式化的费率档；未到时为 null。 */
  readonly fees: string | null;
}): JSX.Element {
  return (
    <div className="text-label flex flex-col gap-1.5 px-3 pb-3" data-testid="twap-schedule-summary">
      <Row
        label={<Trans>Runtime</Trans>}
        value={<TwapRuntimeLabel totalMinutes={totalMinutes} />}
        testId="twap-runtime"
      />
      <Row
        label={<Trans>Size per Suborder</Trans>}
        value={sizePerSuborder}
        testId="twap-size-per-suborder"
      />
      <Row label={<Trans>Fees</Trans>} value={fees ?? DASH} testId="twap-fees" />
    </div>
  );
}
