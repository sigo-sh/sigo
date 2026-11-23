/**
 * outcome 接入「未决写尝试」（ADR-0204 决策 3 / ADR-0215）：写目标规则、壳侧解除控制、平仓腿的登记。
 *
 * 原语（带身份的尝试、登记 / 结案 / 按会话与账户隔离）与编排归 account；outcome 只持有：
 * - 写目标：票据 = 结果 × Yes/No × 买卖；持仓行内动作（行内 Market / Limit 平仓、全部平仓）=
 *   该持仓（结果 × Yes/No）；
 * - 解除时机：票据只走显式重查（与受理同一条收尾，读账本里原 cloid，SIGLA-1570），平仓走后台
 *   `recoverOutcomeOrder`。
 */
import type {
  TradingWriter,
  UnresolvedAttemptLedger,
  UnresolvedWriteAttemptControl,
} from "@sigla/account";
import { trackUnresolvedAttempt } from "@sigla/account/server";

import type { OutcomeMarket } from "../../domain/entities/OutcomeMarket";
import type { OutcomeSide } from "../../domain/value-objects/OutcomeSide";
import type {
  OutcomeExchangeRepository,
  Side,
} from "../../infrastructure/OutcomeExchangeRepository";
import { classifyOutcomeOrderReceipt, type OutcomeSubmissionResult } from "./outcomeOrderFeedback";
import { recoverOutcomeOrder, type OutcomeOrderAuthorityReader } from "./recoverOutcomeOrder";

/** 报得出本次签名者的写口（ADR-0187：签名者身份是 writer 的事实，壳不传）。 */
export type OutcomeSigningWriter = Required<TradingWriter>;

/** 票据写目标：同结果同 Yes/No 同方向共用一把锁，反方向 / 另一侧 token 互不影响。 */
export function outcomeTicketWriteTarget(
  market: Pick<OutcomeMarket, "outcomeId">,
  outcomeSide: OutcomeSide,
  side: Side,
): string {
  return `outcome:ticket:${market.outcomeId}:${outcomeSide}:${side}`;
}

/** 持仓写目标：行内 Market / Limit 平仓与全部平仓共用一把锁（一个 token 一个仓）。 */
export function outcomePositionWriteTarget(
  market: Pick<OutcomeMarket, "outcomeId">,
  outcomeSide: OutcomeSide,
): string {
  return `outcome:position:${market.outcomeId}:${outcomeSide}`;
}

/**
 * 写入口发给壳的解除控制：任一写目标未决即锁；「我已核实」一并解除本动作的全部写目标（全部平仓
 * 一次覆盖多个持仓）。写目标规则不出 context——壳只拿控制，不拿 key。`targets` 现读：票据的
 * Yes/No 随草稿切换，命令须落在调用当刻的目标上。未接账本恒不锁、命令空转。
 */
export function outcomeUnresolvedControlOf(
  ledger: UnresolvedAttemptLedger | undefined,
  targets: () => ReadonlyArray<string>,
): UnresolvedWriteAttemptControl {
  return {
    isUnresolved: ledger !== undefined && targets().some((target) => ledger.isUnresolved(target)),
    // 壳侧登记没有订单身份：无身份的尝试遮住旧 cloid，重查不会误读，只能等用户确认已核实。
    register: () => {
      if (ledger) for (const target of targets()) ledger.register(target);
    },
    resolve: () => {
      if (ledger) for (const target of targets()) ledger.resolve(target);
    },
  };
}

/** 平仓接入未决写尝试所需：会话账本 + 权威读口（无交易账户即缺省，只登记不补查）。 */
export interface OutcomeCloseUnresolvedTracking {
  readonly ledger: UnresolvedAttemptLedger;
  readonly readAuthority: OutcomeOrderAuthorityReader | undefined;
}

/**
 * 平仓一腿结果不明：登记该持仓；有 cloid 且有读口就在后台按原 cloid 再回读（平仓提交本身不回读），
 * 得出结论（受理 / 拒绝）即结案本次尝试，仍不明则留锁。平仓无草稿可清，后台解锁不会留下可原样
 * 重发的输入。
 */
export function trackUnresolvedCloseLeg(
  tracking: OutcomeCloseUnresolvedTracking,
  writer: Pick<OutcomeExchangeRepository, "resolveOrderAuthority">,
  target: string,
  leg: OutcomeSubmissionResult,
): void {
  if (classifyOutcomeOrderReceipt({}, leg).status !== "unknown") return;
  const cloid = leg.kind === "outcome" ? leg.outcome.cloid : undefined;
  const { ledger, readAuthority } = tracking;
  trackUnresolvedAttempt(
    { ledger, target },
    cloid === undefined
      ? {}
      : {
          cloids: [cloid],
          ...(readAuthority
            ? {
                readBack: () =>
                  recoverOutcomeOrder(
                    { cloid, status: "unknown" },
                    readAuthority,
                    (read, authority) => writer.resolveOrderAuthority(read, authority),
                  ).then((recovered) => recovered.status !== "unknown"),
              }
            : {}),
        },
  );
}
