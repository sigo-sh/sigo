/**
 * 测试夹具：经 `PerpsOrderTicketRuntime` 观察一张草稿的逐侧呈现裁决（ADR-0107 决策 6）。
 *
 * 只读 runtime 发布的 verdict；「尝试后」视图经 ticket 的尝试位取得，与成品动作 `run()`
 * 对不可提交草稿置位同源（`run()` 本身由 `PerpsOrderTicketRuntime.test.ts` 直测）。
 * 草稿按用户手填对待：价格来源标为 user，行情不会回填空价。
 */
import type { OrderDraft } from "../../../../domain/value-objects/orderDraftTypes";
import type { OrderDraftBlocker } from "../../../../domain/value-objects/orderIssue";
import type { AssessOrderContext } from "../assessOrderDraft";
import {
  markOrderTicketAttempted,
  orderTicketState,
  seedOrderTicketDraft,
} from "../orderTicketState";
import { PerpsOrderTicketRuntime } from "../PerpsOrderTicketRuntime";
import type { PerpsSideVerdict, ResolvePerpsOrderTicketInput } from "../resolveOrderTicket";

export type TicketProbeContext = AssessOrderContext;

export interface TicketProbe {
  /** 尝试前的发布态。 */
  readonly verdict: PerpsSideVerdict;
  /** 对同一草稿做过一次提交尝试后的发布态（空必填类问题已亮出）。 */
  readonly attempted: PerpsSideVerdict;
  /** 尝试后可观察到的问题 code：主原因 + 各字段首条 + 表单级（同一字段被更高优先级遮住的不可见）。 */
  readonly codes: ReadonlyArray<OrderDraftBlocker>;
}

function ticketInput(
  ctx: TicketProbeContext,
): Omit<ResolvePerpsOrderTicketInput, "draft" | "attempted"> {
  return {
    market: ctx.market,
    leverage: ctx.leverage,
    marginMode: ctx.marginMode,
    isTradingModeAuthoritative: ctx.canUseTradingMode,
    maxSlippageBps: ctx.maxSlippageBps,
    accountReadState: ctx.account
      ? { status: "loaded", account: ctx.account }
      : { status: "unavailable" },
    ...(ctx.capacity ? { capacity: ctx.capacity } : {}),
    ...(ctx.mid !== undefined ? { mid: ctx.mid } : {}),
    ...(ctx.mark !== undefined ? { mark: ctx.mark } : {}),
    ...(ctx.bbo ? { bbo: ctx.bbo } : {}),
    ...(ctx.chase ? { chase: ctx.chase } : {}),
  };
}

export function probeTicket(draft: OrderDraft, ctx: TicketProbeContext): TicketProbe {
  const input = ticketInput(ctx);
  const runtime = new PerpsOrderTicketRuntime({
    identity: `ticket-probe:${ctx.market.coin}`,
    read: () => input,
    execute: () => Promise.reject(new Error("ticket probe never submits")),
  });
  const stop = runtime.activate();
  try {
    seedOrderTicketDraft(draft, ctx.market.coin);
    orderTicketState.setState({ priceSource: { kind: "user" } });
    const verdict = runtime.read()[draft.side];
    markOrderTicketAttempted(draft.side);
    const attempted = runtime.read()[draft.side];
    const codes = new Set<OrderDraftBlocker>();
    if (attempted.reason) codes.add(attempted.reason.code);
    for (const issue of attempted.feedback.values()) codes.add(issue.code);
    for (const issue of attempted.formFeedback) codes.add(issue.code);
    return { verdict, attempted, codes: [...codes] };
  } finally {
    stop();
  }
}
