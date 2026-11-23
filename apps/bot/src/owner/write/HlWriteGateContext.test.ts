import { describe, expect, it } from "vitest";

import type { WriteRequestOutcome } from "@sigla/trade-execution/server";

import { setup } from "../../../tests/testing/write/hlWriteHarness";

// 闸上下文由写管线骨架统一组装（SIG-24）：跨全部写 tool 各走一遍 `request`，钉住 kill switch 透出、日亏只约束开仓、不开仓不读 portfolio。
// 主缝同其它 `*.integration.test.ts`：真 schema / 仓储 / 委托签名口 / 审批服务，只把 HL 换成内存替身。

type Harness = Awaited<ReturnType<typeof setup>>;
type Instance = ReturnType<Harness["instance"]>;

interface Variant {
  readonly name: string;
  /** 这次写开不开仓（日亏底线只约束开仓）。 */
  readonly opens: boolean;
  /** 摆好 HL 替身的状态（仓位 / 挂单 / 逐仓），返回发起 `request` 的调用。 */
  readonly arrange: (t: Harness) => (instance: Instance) => Promise<WriteRequestOutcome>;
}

/** 主 DEX BTC 多仓 0.01（平仓 / reduce-only / 止盈止损要它）。 */
function longBtc(t: Harness) {
  t.hl.positions.set("BTC", "0.01");
}

const BUY_LIMIT = { coin: "BTC", side: "buy", size: "0.001", orderType: "limit", limitPx: "99000" };
const SELL_REDUCE_LIMIT = {
  coin: "BTC",
  side: "sell",
  size: "0.001",
  orderType: "limit",
  limitPx: "101000",
  reduceOnly: true,
};

const VARIANTS: readonly Variant[] = [
  {
    name: "hl__place_order 开仓",
    opens: true,
    arrange: (t) => (i) =>
      i.pipeline.request(
        { coin: "BTC", side: "buy", notionalUsd: "50", orderType: "market" },
        t.userContext(),
      ),
  },
  {
    name: "hl__place_order reduce-only",
    opens: false,
    arrange: (t) => {
      longBtc(t);
      return (i) =>
        i.pipeline.request(
          { coin: "BTC", side: "sell", notionalUsd: "50", orderType: "market", reduceOnly: true },
          t.userContext(),
        );
    },
  },
  {
    name: "hl__close_position",
    opens: false,
    arrange: (t) => {
      longBtc(t);
      return (i) => i.pipeline.requestClose({ coin: "BTC" }, t.userContext());
    },
  },
  {
    name: "hl__place_orders 混合",
    opens: true,
    arrange: (t) => {
      longBtc(t);
      return (i) => i.batches.request({ orders: [BUY_LIMIT, SELL_REDUCE_LIMIT] }, t.userContext());
    },
  },
  {
    name: "hl__place_orders 全 reduce-only",
    opens: false,
    arrange: (t) => {
      longBtc(t);
      return (i) =>
        i.batches.request(
          { orders: [SELL_REDUCE_LIMIT, { ...SELL_REDUCE_LIMIT, limitPx: "102000" }] },
          t.userContext(),
        );
    },
  },
  {
    name: "hl__cancel_orders",
    opens: false,
    arrange: (t) => {
      t.hl.rest("BTC", "0.001");
      return (i) => i.cancels.request({ all: true }, t.userContext());
    },
  },
  {
    name: "hl__modify_order 开仓",
    opens: true,
    arrange: (t) => {
      const oid = t.hl.rest("BTC", "0.002", { limitPx: "90000" });
      return (i) => i.modifies.request({ orders: [{ oid, limitPx: "91000" }] }, t.userContext());
    },
  },
  {
    name: "hl__modify_order reduce-only",
    opens: false,
    arrange: (t) => {
      longBtc(t);
      const oid = t.hl.rest("BTC", "0.002", {
        side: "sell",
        limitPx: "110000",
        reduceOnly: true,
      });
      return (i) => i.modifies.request({ orders: [{ oid, limitPx: "111000" }] }, t.userContext());
    },
  },
  {
    name: "hl__set_position_tpsl",
    opens: false,
    arrange: (t) => {
      longBtc(t);
      return (i) =>
        i.positionTpsl.request({ coin: "BTC", tp: { triggerPx: "110000" } }, t.userContext());
    },
  },
  {
    name: "hl__place_twap 开仓",
    opens: true,
    arrange: (t) => (i) =>
      i.twaps.request(
        { coin: "BTC", side: "buy", notionalUsd: "300", minutes: 30 },
        t.userContext(),
      ),
  },
  {
    name: "hl__place_twap reduce-only",
    opens: false,
    arrange: (t) => {
      longBtc(t);
      return (i) =>
        i.twaps.request(
          { coin: "BTC", side: "sell", size: "0.002", minutes: 15, reduceOnly: true },
          t.userContext(),
        );
    },
  },
  {
    name: "hl__adjust_isolated_margin",
    opens: false,
    arrange: (t) => {
      longBtc(t);
      t.hl.isolated.set("BTC", { marginUsed: "100", liq: "90900", rawUsd: "-900" });
      t.hl.leverageMode = { leverage: 10, marginMode: "isolated" };
      return (i) => i.margins.request({ coin: "BTC", amountUsd: "20" }, t.userContext());
    },
  },
  {
    name: "hl__set_leverage",
    opens: false,
    arrange: (t) => (i) =>
      i.leverages.request({ coin: "BTC", leverage: 5, marginMode: "isolated" }, t.userContext()),
  },
];

/** 起一套：摆好替身、可选改策略，返回 request 调用。 */
async function arranged(variant: Variant, before: (t: Harness) => void = () => undefined) {
  const t = await setup();
  const request = variant.arrange(t);
  before(t);
  const instance = t.instance();
  return { t, request: () => request(instance) };
}

describe("写管线骨架统一组装闸上下文（SIG-24）", () => {
  it.each(VARIANTS)("基线：$name 正常建审批（入参合法，后面几组的拒是闸给的）", async (variant) => {
    const { request } = await arranged(variant);
    expect((await request()).output).toMatchObject({ status: "awaiting_approval" });
  });

  it.each(VARIANTS)("(a) kill switch 拉闸：$name → kill_switch，不建审批", async (variant) => {
    const { t, request } = await arranged(variant, (t) =>
      t.d.repos.tradingPolicy.setKillSwitch(true, "web"),
    );
    expect(await request()).toMatchObject({ ok: false, output: { error: "kill_switch" } });
    expect(t.d.repos.approvals.listUnresolved(t.bot.botId)).toHaveLength(0);
  });

  it.each(VARIANTS)(
    "(b) 日亏到线：$name 开仓 → daily_loss_limit，不开仓不带 daily_loss_*",
    async (variant) => {
      const { t, request } = await arranged(variant, (t) => {
        t.hl.dayPnl = "-200";
      });
      const outcome = await request();
      if (variant.opens)
        expect(outcome).toMatchObject({ ok: false, output: { error: "daily_loss_limit" } });
      else {
        expect(outcome.output).toMatchObject({ status: "awaiting_approval" });
        expect(JSON.stringify(outcome)).not.toContain("daily_loss");
        expect(JSON.stringify(t.d.repos.approvals.listUnresolved(t.bot.botId))).not.toContain(
          "daily_loss",
        );
      }
    },
  );

  it.each(VARIANTS)(
    "(c) 日亏读不到：$name 开仓 → daily_loss_unknown，不开仓 portfolio 读 0 次",
    async (variant) => {
      const { t, request } = await arranged(variant, (t) => {
        t.hl.dayPnl = null;
      });
      const outcome = await request();
      if (variant.opens) {
        expect(outcome).toMatchObject({ ok: false, output: { error: "daily_loss_unknown" } });
        expect(t.hl.portfolioReads).toBeGreaterThan(0);
      } else {
        expect(outcome.output).toMatchObject({ status: "awaiting_approval" });
        expect(t.hl.portfolioReads).toBe(0);
      }
    },
  );
});
