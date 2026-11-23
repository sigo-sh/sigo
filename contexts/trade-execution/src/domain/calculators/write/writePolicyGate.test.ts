import { describe, expect, it } from "vitest";

import { DEFAULT_TRADING_POLICY, type TradingPolicy } from "../../entities/tradingPolicy";
import {
  gateHlCancel,
  gateHlIsolatedMargin,
  gateHlLeverage,
  gateHlModify,
  gateHlOrder,
  gateHlOrders,
  gateHlPositionTpsl,
  gateHlTwap,
  gateHlWrite,
  opensPositionOf,
  WRITE_APPROVAL_REASONS,
  type GateContext,
  type GateVerdict,
  type HlModifyGateInput,
  type HlOrderGateInput,
  type HlWriteGateFacts,
} from "./writePolicyGate";

const ORDER: HlOrderGateInput = {
  action: "order",
  marketType: "perp",
  marketSymbols: ["BTC"],
  orderType: "market",
  reduceOnly: false,
  notionalUsd: "50.00",
  adverseDeviationPct: "3.0000",
  leverage: 20,
  driftSinceApprovalPct: null,
};

const CONTEXT: GateContext = {
  tainted: false,
  source: "user",
  entry: "app",
  routine: null,
  modelOrigin: "preset",
  customEndpointContext: false,
  killSwitch: false,
  usage: { dailyNotionalUsd: "0", dailyActions: 0, minuteActions: 0 },
  dayPnlUsd: "0",
};

const AUTO: TradingPolicy = { ...DEFAULT_TRADING_POLICY, mode: "auto" };
const PER_TRADE = DEFAULT_TRADING_POLICY;

describe("gateHlOrder · 档位", () => {
  it("每笔确认档：合规意图一律 needs_approval（per_trade_confirmation）", () => {
    expect(gateHlOrder(ORDER, PER_TRADE, CONTEXT)).toEqual({
      verdict: "needs_approval",
      reasons: ["per_trade_confirmation"],
    });
  });

  it("闸内自动档：额度内直接 allow", () => {
    expect(gateHlOrder(ORDER, AUTO, CONTEXT)).toEqual({ verdict: "allow", reasons: [] });
  });

  it("闸内自动档：超单笔 / 超当日累计 notional → needs_approval 并标原因", () => {
    expect(gateHlOrder({ ...ORDER, notionalUsd: "100.01" }, AUTO, CONTEXT)).toEqual({
      verdict: "needs_approval",
      reasons: ["exceeds_order_notional"],
    });
    // 当日已用 960 + 本单 50 > 1000
    expect(
      gateHlOrder(ORDER, AUTO, {
        ...CONTEXT,
        usage: { ...CONTEXT.usage, dailyNotionalUsd: "960" },
      }),
    ).toEqual({ verdict: "needs_approval", reasons: ["exceeds_daily_notional"] });
    // 恰好打满不算越界
    expect(
      gateHlOrder(ORDER, AUTO, {
        ...CONTEXT,
        usage: { ...CONTEXT.usage, dailyNotionalUsd: "950" },
      }).verdict,
    ).toBe("allow");
  });

  it("闸内自动档：污染上下文转人审", () => {
    expect(gateHlOrder(ORDER, AUTO, { ...CONTEXT, tainted: true })).toEqual({
      verdict: "needs_approval",
      reasons: ["tainted_context"],
    });
  });

  it("每笔确认档：超单笔上限只作标注", () => {
    expect(gateHlOrder({ ...ORDER, notionalUsd: "500" }, PER_TRADE, CONTEXT)).toEqual({
      verdict: "needs_approval",
      reasons: ["per_trade_confirmation", "exceeds_order_notional"],
    });
  });
});

describe("gateHlOrder · 不可关底线（两档都在）", () => {
  it("kill switch 拉下 → 一切写意图 deny（含 reduce-only）", () => {
    for (const policy of [AUTO, PER_TRADE])
      for (const reduceOnly of [false, true])
        expect(
          gateHlOrder({ ...ORDER, reduceOnly }, policy, { ...CONTEXT, killSwitch: true }),
        ).toEqual({ verdict: "deny", reasons: ["kill_switch"] });
  });

  it("venue 禁用动作（vaultTransfer / agentSendAsset）→ deny forbidden_action", () => {
    for (const action of ["vaultTransfer", "agentSendAsset"] as const)
      expect(gateHlOrder({ ...ORDER, action }, AUTO, CONTEXT)).toEqual({
        verdict: "deny",
        reasons: ["forbidden_action"],
      });
  });

  it("每日 / 每分钟 action 预算用尽 → deny（reduce-only 也算：每笔都扣地址额度）", () => {
    expect(
      gateHlOrder({ ...ORDER, reduceOnly: true }, AUTO, {
        ...CONTEXT,
        usage: { ...CONTEXT.usage, dailyActions: 100 },
      }),
    ).toEqual({ verdict: "deny", reasons: ["daily_action_budget"] });
    expect(
      gateHlOrder(ORDER, PER_TRADE, {
        ...CONTEXT,
        usage: { ...CONTEXT.usage, minuteActions: 10 },
      }),
    ).toEqual({ verdict: "deny", reasons: ["minute_action_limit"] });
    expect(
      gateHlOrder(ORDER, AUTO, { ...CONTEXT, usage: { ...CONTEXT.usage, dailyActions: 99 } })
        .verdict,
    ).toBe("allow");
  });

  it("日亏上限：近 24 h 盈亏触到 −$200 拒开仓，reduce-only 放行；读不到盈亏也拒开仓（fail-closed）", () => {
    expect(gateHlOrder(ORDER, AUTO, { ...CONTEXT, dayPnlUsd: "-200" })).toEqual({
      verdict: "deny",
      reasons: ["daily_loss_limit"],
    });
    expect(gateHlOrder(ORDER, AUTO, { ...CONTEXT, dayPnlUsd: "-199.99" }).verdict).toBe("allow");
    expect(
      gateHlOrder({ ...ORDER, reduceOnly: true }, AUTO, { ...CONTEXT, dayPnlUsd: "-5000" }).verdict,
    ).toBe("allow");
    expect(gateHlOrder(ORDER, AUTO, { ...CONTEXT, dayPnlUsd: null })).toEqual({
      verdict: "deny",
      reasons: ["daily_loss_unknown"],
    });
    expect(
      gateHlOrder({ ...ORDER, reduceOnly: true }, AUTO, { ...CONTEXT, dayPnlUsd: null }).verdict,
    ).toBe("allow");
  });
});

describe("gateHlOrder · 意图校验维度", () => {
  it("限价对 mark 不利偏离超价格保护 5% → deny price_protection；有利方向不限", () => {
    expect(
      gateHlOrder({ ...ORDER, orderType: "limit", adverseDeviationPct: "5.0001" }, AUTO, CONTEXT),
    ).toEqual({ verdict: "deny", reasons: ["price_protection"] });
    expect(
      gateHlOrder({ ...ORDER, orderType: "limit", adverseDeviationPct: "-40.0000" }, AUTO, CONTEXT)
        .verdict,
    ).toBe("allow");
  });

  it("开仓金额低于 HL 最小 $10 → deny below_min_notional；reduce-only 不拦（交 HL 判）", () => {
    expect(gateHlOrder({ ...ORDER, notionalUsd: "9.99" }, AUTO, CONTEXT)).toEqual({
      verdict: "deny",
      reasons: ["below_min_notional"],
    });
    expect(
      gateHlOrder({ ...ORDER, notionalUsd: "9.99", reduceOnly: true }, AUTO, CONTEXT).verdict,
    ).toBe("allow");
  });

  it("市场白名单按任一标识匹配（perp coin / spot 基础币 / BASE/USDC），大小写不敏感", () => {
    const policy = { ...AUTO, marketAllowlist: ["ETH", "HYPE"] };
    expect(gateHlOrder(ORDER, policy, CONTEXT)).toEqual({
      verdict: "deny",
      reasons: ["market_not_allowed"],
    });
    expect(
      gateHlOrder(
        { ...ORDER, marketType: "spot", marketSymbols: ["@107", "hype", "HYPE/USDC"] },
        policy,
        CONTEXT,
      ).verdict,
    ).toBe("allow");
  });

  it("批准时 mark 相对确认卡不利漂移超价格保护 → deny price_moved（市价单也拦）", () => {
    expect(gateHlOrder({ ...ORDER, driftSinceApprovalPct: "5.0100" }, AUTO, CONTEXT)).toEqual({
      verdict: "deny",
      reasons: ["price_moved"],
    });
    expect(gateHlOrder({ ...ORDER, driftSinceApprovalPct: "-8.0000" }, AUTO, CONTEXT).verdict).toBe(
      "allow",
    );
  });

  it("杠杆上限：开仓超出即 deny leverage_above_limit；reduce-only 不受限；缺省不设上限", () => {
    const policy = { ...AUTO, maxLeverage: 10 };
    expect(gateHlOrder(ORDER, policy, CONTEXT)).toEqual({
      verdict: "deny",
      reasons: ["leverage_above_limit"],
    });
    expect(gateHlOrder({ ...ORDER, reduceOnly: true }, policy, CONTEXT).verdict).toBe("allow");
    expect(gateHlOrder(ORDER, AUTO, CONTEXT).verdict).toBe("allow");
  });

  it("多条拒绝理由按底线优先排序：kill switch 在最前", () => {
    expect(
      gateHlOrder({ ...ORDER, notionalUsd: "1" }, AUTO, { ...CONTEXT, killSwitch: true })
        .reasons[0],
    ).toBe("kill_switch");
  });
});

describe("gateHlOrder · Routine 自动写四条件（ADR-0218 §5，SIGLA-1835）", () => {
  // 四条件全满足：active 委托 ∧ 闸内自动档 ∧ Routine 开了自动下单且预算够 ∧ 未污染
  const ROUTINE: GateContext = {
    ...CONTEXT,
    source: "routine",
    routine: {
      delegationActive: true,
      remainingBudgetUsd: "200",
      taskUntrusted: false,
    },
  };

  it("四条件全满足：allow（直接执行）", () => {
    expect(gateHlOrder(ORDER, AUTO, ROUTINE)).toEqual({ verdict: "allow", reasons: [] });
  });

  it("理由码闭合集不再含 unpinned_skill（ADR-0370）", () => {
    expect(WRITE_APPROVAL_REASONS as readonly string[]).not.toContain("unpinned_skill");
  });

  it("缺 ①：venue 没有 active 委托授权 → needs_approval（delegation_inactive）", () => {
    expect(
      gateHlOrder(ORDER, AUTO, {
        ...ROUTINE,
        routine: {
          delegationActive: false,
          remainingBudgetUsd: "200",
          taskUntrusted: false,
        },
      }),
    ).toEqual({ verdict: "needs_approval", reasons: ["delegation_inactive"] });
  });

  it("缺 ②：所有者在每笔确认档 → needs_approval（per_trade_confirmation）", () => {
    expect(gateHlOrder(ORDER, PER_TRADE, ROUTINE)).toEqual({
      verdict: "needs_approval",
      reasons: ["per_trade_confirmation"],
    });
  });

  it("缺 ③：Routine 没开「允许自动下单」→ needs_approval（routine_not_opted_in）", () => {
    expect(
      gateHlOrder(ORDER, AUTO, {
        ...ROUTINE,
        routine: {
          delegationActive: true,
          remainingBudgetUsd: null,
          taskUntrusted: false,
        },
      }),
    ).toEqual({ verdict: "needs_approval", reasons: ["routine_not_opted_in"] });
  });

  it("Routine 的 task 来自不可信来源（SIGLA-2027）→ needs_approval（routine_task_untrusted），预算 / 档位全满足也不放行", () => {
    expect(
      gateHlOrder(ORDER, AUTO, {
        ...ROUTINE,
        routine: {
          delegationActive: true,
          remainingBudgetUsd: "200",
          taskUntrusted: true,
        },
      }),
    ).toEqual({ verdict: "needs_approval", reasons: ["routine_task_untrusted"] });
  });

  it("缺 ③：Routine 预算余额不够这一笔 → needs_approval（routine_budget_exhausted）；恰好用完仍放行", () => {
    expect(
      gateHlOrder(ORDER, AUTO, {
        ...ROUTINE,
        routine: {
          delegationActive: true,
          remainingBudgetUsd: "49.99",
          taskUntrusted: false,
        },
      }),
    ).toEqual({ verdict: "needs_approval", reasons: ["routine_budget_exhausted"] });
    expect(
      gateHlOrder(ORDER, AUTO, {
        ...ROUTINE,
        routine: {
          delegationActive: true,
          remainingBudgetUsd: "50",
          taskUntrusted: false,
        },
      }).verdict,
    ).toBe("allow");
  });

  it("缺 ④：Run 被污染 → needs_approval（tainted_context）", () => {
    expect(gateHlOrder(ORDER, AUTO, { ...ROUTINE, tainted: true })).toEqual({
      verdict: "needs_approval",
      reasons: ["tainted_context"],
    });
  });

  it("Routine 来源但没给自动写授权（防御）：按未开处理", () => {
    expect(gateHlOrder(ORDER, AUTO, { ...ROUTINE, routine: null })).toEqual({
      verdict: "needs_approval",
      reasons: ["routine_not_opted_in"],
    });
  });

  it("底线照拦：kill switch 下 Routine 四条件全满足也 deny", () => {
    expect(gateHlOrder(ORDER, AUTO, { ...ROUTINE, killSwitch: true })).toEqual({
      verdict: "deny",
      reasons: ["kill_switch"],
    });
  });
});

describe("gateHlCancel（SIGLA-1836）", () => {
  it("无审批豁免：每笔确认档照样人审；闸内自动档直接 allow", () => {
    expect(gateHlCancel(1, PER_TRADE, CONTEXT)).toEqual({
      verdict: "needs_approval",
      reasons: ["per_trade_confirmation"],
    });
    expect(gateHlCancel(1, AUTO, CONTEXT)).toEqual({ verdict: "allow", reasons: [] });
    expect(gateHlCancel(1, AUTO, { ...CONTEXT, tainted: true }).reasons).toEqual([
      "tainted_context",
    ]);
  });

  it("不产生 notional：当日累计已超额也不因额度转人审", () => {
    expect(
      gateHlCancel(1, AUTO, { ...CONTEXT, usage: { ...CONTEXT.usage, dailyNotionalUsd: "5000" } }),
    ).toEqual({ verdict: "allow", reasons: [] });
  });

  it("action 预算按这次要发的 L1 action 数计（1 个 cancel + 每个 TWAP 一个 twapCancel）", () => {
    const budget = AUTO.dailyActionBudget;
    const usage = { dailyNotionalUsd: "0", dailyActions: budget - 2, minuteActions: 0 };
    expect(gateHlCancel(2, AUTO, { ...CONTEXT, usage }).verdict).toBe("allow");
    expect(gateHlCancel(3, AUTO, { ...CONTEXT, usage })).toEqual({
      verdict: "deny",
      reasons: ["daily_action_budget"],
    });
  });

  it("kill switch 下撤单也 deny", () => {
    expect(gateHlCancel(1, AUTO, { ...CONTEXT, killSwitch: true }).reasons).toEqual([
      "kill_switch",
    ]);
  });

  it("Routine 来源：要开了「允许自动下单」，预算余额不参与", () => {
    const routine = { ...CONTEXT, source: "routine" as const };
    expect(
      gateHlCancel(1, AUTO, {
        ...routine,
        routine: {
          delegationActive: true,
          remainingBudgetUsd: "0",
          taskUntrusted: false,
        },
      }),
    ).toEqual({ verdict: "allow", reasons: [] });
    expect(
      gateHlCancel(1, AUTO, {
        ...routine,
        routine: {
          delegationActive: true,
          remainingBudgetUsd: null,
          taskUntrusted: false,
        },
      }).reasons,
    ).toEqual(["routine_not_opted_in"]);
  });
});

describe("gateHlOrder · 平仓（SIGLA-1836）", () => {
  it("marketSymbols = null（平仓）不受市场白名单约束", () => {
    const close = { ...ORDER, reduceOnly: true, marketSymbols: null };
    const policy = { ...AUTO, marketAllowlist: ["ETH"] };
    expect(gateHlOrder(close, policy, CONTEXT)).toEqual({ verdict: "allow", reasons: [] });
    expect(gateHlOrder({ ...ORDER, reduceOnly: true }, policy, CONTEXT).reasons).toEqual([
      "market_not_allowed",
    ]);
  });
});

const MODIFY: HlModifyGateInput = {
  rows: [
    {
      marketSymbols: ["BTC"],
      kind: "limit",
      reduceOnly: false,
      notionalUsd: "80.00",
      adverseDeviationPct: "-2.0000",
      leverage: 20,
    },
  ],
  maxOrderNotionalUsd: "80.00",
  addedNotionalUsd: "0.00",
  priceMoved: false,
};

describe("gateHlModify（SIGLA-1837）", () => {
  it("闸内自动档：只改价不加量 → allow（不重复吃当日额度）", () => {
    const busy = { ...CONTEXT, usage: { ...CONTEXT.usage, dailyNotionalUsd: "999" } };
    expect(gateHlModify(MODIFY, AUTO, busy)).toEqual({ verdict: "allow", reasons: [] });
  });

  it("增量叠上当日累计越线 → exceeds_daily_notional；新单超单笔上限 → exceeds_order_notional", () => {
    const grown = { ...MODIFY, maxOrderNotionalUsd: "150.00", addedNotionalUsd: "70.00" };
    const busy = { ...CONTEXT, usage: { ...CONTEXT.usage, dailyNotionalUsd: "950" } };
    expect(gateHlModify(grown, AUTO, busy)).toEqual({
      verdict: "needs_approval",
      reasons: ["exceeds_order_notional", "exceeds_daily_notional"],
    });
  });

  it("开仓方向的单受白名单 / 价格保护 / $10 下限；reduce-only 的 TP/SL 不受", () => {
    const policy = { ...AUTO, marketAllowlist: ["ETH"] };
    const bad = {
      ...MODIFY,
      rows: [{ ...MODIFY.rows[0]!, adverseDeviationPct: "6.0000", notionalUsd: "5.00" }],
    };
    expect(gateHlModify(bad, policy, CONTEXT)).toEqual({
      verdict: "deny",
      reasons: ["market_not_allowed", "price_protection", "below_min_notional"],
    });
    const tpsl = {
      ...bad,
      rows: [{ ...bad.rows[0]!, kind: "trigger" as const, reduceOnly: true }],
    };
    expect(gateHlModify(tpsl, policy, { ...CONTEXT, dayPnlUsd: null }).verdict).toBe("allow");
  });

  it("批准时价格动了让新价会成交 / 触发 → price_moved；kill switch 照拦", () => {
    expect(gateHlModify({ ...MODIFY, priceMoved: true }, AUTO, CONTEXT)).toEqual({
      verdict: "deny",
      reasons: ["price_moved"],
    });
    expect(gateHlModify(MODIFY, AUTO, { ...CONTEXT, killSwitch: true }).reasons).toContain(
      "kill_switch",
    );
  });

  it("Routine：预算只比增量", () => {
    const routine = { ...CONTEXT, source: "routine" as const };
    const grown = { ...MODIFY, addedNotionalUsd: "30.00" };
    expect(
      gateHlModify(grown, AUTO, {
        ...routine,
        routine: {
          delegationActive: true,
          remainingBudgetUsd: "20",
          taskUntrusted: false,
        },
      }).reasons,
    ).toEqual(["routine_budget_exhausted"]);
    expect(
      gateHlModify(MODIFY, AUTO, {
        ...routine,
        routine: {
          delegationActive: true,
          remainingBudgetUsd: "20",
          taskUntrusted: false,
        },
      }).verdict,
    ).toBe("allow");
  });
});

describe("gateHlPositionTpsl（SIGLA-1837）", () => {
  it("按 action 数过底线；不产生 notional；每笔确认档照样人审", () => {
    expect(gateHlPositionTpsl(3, false, AUTO, CONTEXT)).toEqual({ verdict: "allow", reasons: [] });
    expect(gateHlPositionTpsl(1, false, PER_TRADE, CONTEXT).reasons).toEqual([
      "per_trade_confirmation",
    ]);
    const nearLimit = { ...CONTEXT, usage: { ...CONTEXT.usage, minuteActions: 8 } };
    expect(gateHlPositionTpsl(3, false, AUTO, nearLimit).reasons).toEqual(["minute_action_limit"]);
  });

  it("批准时触发价已到会立即成交的一侧 → price_moved", () => {
    expect(gateHlPositionTpsl(1, true, AUTO, CONTEXT)).toEqual({
      verdict: "deny",
      reasons: ["price_moved"],
    });
  });
});

describe("SIGLA-1838 · TWAP / 逐仓保证金 / 杠杆", () => {
  const TWAP = {
    marketType: "perp" as const,
    marketSymbols: ["BTC"],
    reduceOnly: false,
    notionalUsd: "150",
    leverage: 20,
  };

  it("TWAP：总额计入单笔 / 当日累计；$100 下限对 reduce-only 也拦（HL 实测）", () => {
    expect(gateHlTwap(TWAP, AUTO, CONTEXT)).toEqual({
      verdict: "needs_approval",
      reasons: ["exceeds_order_notional"],
    });
    expect(gateHlTwap({ ...TWAP, notionalUsd: "100" }, AUTO, CONTEXT)).toEqual({
      verdict: "allow",
      reasons: [],
    });
    expect(gateHlTwap({ ...TWAP, notionalUsd: "99.99", reduceOnly: true }, AUTO, CONTEXT)).toEqual({
      verdict: "deny",
      reasons: ["below_min_notional"],
    });
  });

  it("TWAP：开仓受日亏 / 杠杆上限 / 白名单；reduce-only 不受日亏", () => {
    const losing = { ...CONTEXT, dayPnlUsd: "-200" };
    expect(gateHlTwap({ ...TWAP, notionalUsd: "100" }, AUTO, losing).reasons).toEqual([
      "daily_loss_limit",
    ]);
    expect(
      gateHlTwap({ ...TWAP, notionalUsd: "100", reduceOnly: true }, AUTO, losing).verdict,
    ).toBe("allow");
    expect(
      gateHlTwap({ ...TWAP, notionalUsd: "100" }, { ...AUTO, maxLeverage: 10 }, CONTEXT).reasons,
    ).toEqual(["leverage_above_limit"]);
    expect(
      gateHlTwap({ ...TWAP, notionalUsd: "100" }, { ...AUTO, marketAllowlist: ["ETH"] }, CONTEXT)
        .reasons,
    ).toEqual(["market_not_allowed"]);
  });

  it("逐仓保证金：加保证金只过底线；减保证金后强平距离 < 10% → 闸内自动档转人审", () => {
    expect(
      gateHlIsolatedMargin({ removing: false, newLiquidationDistancePct: "3" }, AUTO, CONTEXT),
    ).toEqual({ verdict: "allow", reasons: [] });
    expect(
      gateHlIsolatedMargin({ removing: true, newLiquidationDistancePct: "9.9999" }, AUTO, CONTEXT),
    ).toEqual({ verdict: "needs_approval", reasons: ["liquidation_distance_low"] });
    expect(
      gateHlIsolatedMargin({ removing: true, newLiquidationDistancePct: "10" }, AUTO, CONTEXT)
        .verdict,
    ).toBe("allow");
    expect(
      gateHlIsolatedMargin({ removing: true, newLiquidationDistancePct: null }, AUTO, CONTEXT)
        .verdict,
    ).toBe("allow");
    expect(
      gateHlIsolatedMargin({ removing: false, newLiquidationDistancePct: null }, AUTO, {
        ...CONTEXT,
        killSwitch: true,
      }).reasons,
    ).toEqual(["kill_switch"]);
  });

  it("杠杆：超过所有者上限即拒；不设上限只过底线", () => {
    expect(gateHlLeverage(11, { ...AUTO, maxLeverage: 10 }, CONTEXT)).toEqual({
      verdict: "deny",
      reasons: ["leverage_above_limit"],
    });
    expect(gateHlLeverage(10, { ...AUTO, maxLeverage: 10 }, CONTEXT).verdict).toBe("allow");
    expect(gateHlLeverage(50, PER_TRADE, CONTEXT)).toEqual({
      verdict: "needs_approval",
      reasons: ["per_trade_confirmation"],
    });
  });
});

describe("模型来源（ADR-0241 §5，SIGLA-1988）", () => {
  const USER = { source: "user", routine: null } as const;
  const ROUTINE_OFF = {
    source: "routine",
    routine: {
      delegationActive: true,
      remainingBudgetUsd: null,
      taskUntrusted: false,
    },
  } as const;
  const ROUTINE_ON = {
    source: "routine",
    routine: {
      delegationActive: true,
      remainingBudgetUsd: "1000",
      taskUntrusted: false,
    },
  } as const;

  // 来源 × 档位 × Routine 自动下单，期望值逐格手写。null = 拿不到来源，必须与 custom 完全相同（fail-closed）。
  it.each([
    ["preset", AUTO, USER, []],
    ["preset", AUTO, ROUTINE_OFF, ["routine_not_opted_in"]],
    ["preset", AUTO, ROUTINE_ON, []],
    ["preset", PER_TRADE, USER, ["per_trade_confirmation"]],
    ["preset", PER_TRADE, ROUTINE_OFF, ["per_trade_confirmation", "routine_not_opted_in"]],
    ["preset", PER_TRADE, ROUTINE_ON, ["per_trade_confirmation"]],
    ["custom", AUTO, USER, ["custom_endpoint"]],
    ["custom", AUTO, ROUTINE_OFF, ["custom_endpoint", "routine_not_opted_in"]],
    ["custom", AUTO, ROUTINE_ON, ["custom_endpoint"]],
    ["custom", PER_TRADE, USER, ["per_trade_confirmation", "custom_endpoint"]],
    [
      "custom",
      PER_TRADE,
      ROUTINE_OFF,
      ["per_trade_confirmation", "custom_endpoint", "routine_not_opted_in"],
    ],
    ["custom", PER_TRADE, ROUTINE_ON, ["per_trade_confirmation", "custom_endpoint"]],
    [null, AUTO, USER, ["custom_endpoint"]],
    [null, AUTO, ROUTINE_OFF, ["custom_endpoint", "routine_not_opted_in"]],
    [null, AUTO, ROUTINE_ON, ["custom_endpoint"]],
    [null, PER_TRADE, USER, ["per_trade_confirmation", "custom_endpoint"]],
    [
      null,
      PER_TRADE,
      ROUTINE_OFF,
      ["per_trade_confirmation", "custom_endpoint", "routine_not_opted_in"],
    ],
    [null, PER_TRADE, ROUTINE_ON, ["per_trade_confirmation", "custom_endpoint"]],
  ] as const)("来源 %s · 档位 %o · %o → %o", (modelOrigin, policy, routing, reasons) => {
    const verdict = gateHlOrder(ORDER, policy, { ...CONTEXT, ...routing, modelOrigin });
    expect(verdict).toEqual(
      reasons.length === 0
        ? { verdict: "allow", reasons: [] }
        : { verdict: "needs_approval", reasons },
    );
  });

  const MODIFY: HlModifyGateInput = {
    rows: [
      {
        marketSymbols: ["BTC"],
        kind: "limit",
        reduceOnly: false,
        notionalUsd: "50",
        adverseDeviationPct: "1",
        leverage: 20,
      },
    ],
    maxOrderNotionalUsd: "50",
    addedNotionalUsd: "0",
    priceMoved: false,
  };
  const TWAP = {
    marketType: "perp",
    marketSymbols: ["BTC"],
    reduceOnly: false,
    notionalUsd: "100",
    leverage: 20,
  } as const;
  const custom = { ...CONTEXT, modelOrigin: "custom" } as const;
  const preset = { ...CONTEXT, modelOrigin: "preset" } as const;

  // 每个写 tool 的闸入口都要覆盖：含 reduce-only 平仓、撤单这类只减险的写，自动档也不放行。
  it.each([
    ["下单", (c: GateContext) => gateHlOrder(ORDER, AUTO, c)],
    ["平仓", (c: GateContext) => gateHlOrder({ ...ORDER, reduceOnly: true }, AUTO, c)],
    ["撤单", (c: GateContext) => gateHlCancel(1, AUTO, c)],
    ["改单", (c: GateContext) => gateHlModify(MODIFY, AUTO, c)],
    ["止盈止损", (c: GateContext) => gateHlPositionTpsl(2, false, AUTO, c)],
    ["TWAP", (c: GateContext) => gateHlTwap(TWAP, AUTO, c)],
    [
      "逐仓保证金",
      (c: GateContext) =>
        gateHlIsolatedMargin({ removing: false, newLiquidationDistancePct: null }, AUTO, c),
    ],
    ["杠杆", (c: GateContext) => gateHlLeverage(10, AUTO, c)],
  ] as const)("%s：自定义端点转人审，预设放行", (_name, gate) => {
    expect(gate(custom)).toEqual({ verdict: "needs_approval", reasons: ["custom_endpoint"] });
    expect(gate(preset)).toEqual({ verdict: "allow", reasons: [] });
  });

  // 跨 Run 规则（SIGLA-1996）：本 Run 跑在预设上，但上下文里还有端点 Run 的输出——闸内自动档和 Routine 的「允许自动下单」都不放行。
  const presetAfterCustom = { ...preset, customEndpointContext: true } as const;
  it.each([
    ["下单", (c: GateContext) => gateHlOrder(ORDER, AUTO, c)],
    ["平仓", (c: GateContext) => gateHlOrder({ ...ORDER, reduceOnly: true }, AUTO, c)],
    ["撤单", (c: GateContext) => gateHlCancel(1, AUTO, c)],
    ["改单", (c: GateContext) => gateHlModify(MODIFY, AUTO, c)],
    ["止盈止损", (c: GateContext) => gateHlPositionTpsl(2, false, AUTO, c)],
    ["TWAP", (c: GateContext) => gateHlTwap(TWAP, AUTO, c)],
    [
      "逐仓保证金",
      (c: GateContext) =>
        gateHlIsolatedMargin({ removing: false, newLiquidationDistancePct: null }, AUTO, c),
    ],
    ["杠杆", (c: GateContext) => gateHlLeverage(10, AUTO, c)],
  ] as const)("%s：预设 Run 的上下文里还有端点输出 → 转人审", (_name, gate) => {
    expect(gate(presetAfterCustom)).toEqual({
      verdict: "needs_approval",
      reasons: ["custom_endpoint"],
    });
  });

  it("跨 Run：Routine 开了「允许自动下单」也转人审；端点输出不在上下文后恢复放行", () => {
    const routineOn = {
      source: "routine",
      routine: {
        delegationActive: true,
        remainingBudgetUsd: "1000",
        taskUntrusted: false,
      },
    } as const;
    expect(gateHlOrder(ORDER, AUTO, { ...presetAfterCustom, ...routineOn })).toEqual({
      verdict: "needs_approval",
      reasons: ["custom_endpoint"],
    });
    expect(gateHlOrder(ORDER, AUTO, { ...preset, ...routineOn })).toEqual({
      verdict: "allow",
      reasons: [],
    });
  });

  it("底线优先：自定义端点碰到 kill switch 仍是 deny，不建审批", () => {
    expect(gateHlOrder(ORDER, AUTO, { ...custom, killSwitch: true })).toEqual({
      verdict: "deny",
      reasons: ["kill_switch"],
    });
  });
});

describe("gateHlOrders · 批量下单（SIGLA-2209，ADR-0260 §3）", () => {
  const TWO = [ORDER, { ...ORDER, marketSymbols: ["ETH"] }];

  it("每笔都合规：结论同单笔（每笔确认档 needs_approval / 闸内自动档 allow）", () => {
    expect(gateHlOrders(TWO, PER_TRADE, CONTEXT)).toEqual({
      verdict: "needs_approval",
      reasons: ["per_trade_confirmation"],
    });
    expect(gateHlOrders(TWO, AUTO, CONTEXT)).toEqual({ verdict: "allow", reasons: [] });
  });

  it("每笔照单笔维度判、取最严：任一笔 deny 即整批 deny（理由去重）", () => {
    expect(
      gateHlOrders(
        [
          ORDER,
          { ...ORDER, orderType: "limit", adverseDeviationPct: "9" },
          { ...ORDER, notionalUsd: "5" },
          { ...ORDER, orderType: "limit", adverseDeviationPct: "9" },
        ],
        AUTO,
        CONTEXT,
      ),
    ).toEqual({ verdict: "deny", reasons: ["price_protection", "below_min_notional"] });
    expect(
      gateHlOrders(
        [ORDER, { ...ORDER, marketSymbols: ["DOGE"] }],
        { ...AUTO, marketAllowlist: ["BTC"] },
        CONTEXT,
      ),
    ).toEqual({ verdict: "deny", reasons: ["market_not_allowed"] });
  });

  it("单笔上限按每一笔量：任一笔超即整批 needs_approval", () => {
    expect(gateHlOrders([ORDER, { ...ORDER, notionalUsd: "100.01" }], AUTO, CONTEXT)).toEqual({
      verdict: "needs_approval",
      reasons: ["exceeds_order_notional"],
    });
  });

  it("当日累计 notional 按整批合计：每笔都不超、合计越线即 needs_approval", () => {
    // 已用 910 + 50 + 50 > 1000；单笔看各自 960 都没超
    const usage = { ...CONTEXT.usage, dailyNotionalUsd: "910" };
    expect(gateHlOrder(ORDER, AUTO, { ...CONTEXT, usage }).verdict).toBe("allow");
    expect(gateHlOrders(TWO, AUTO, { ...CONTEXT, usage })).toEqual({
      verdict: "needs_approval",
      reasons: ["exceeds_daily_notional"],
    });
  });

  it("action 预算按笔数：剩 1 次时单笔能过、两笔整批 deny", () => {
    const usage = {
      ...CONTEXT.usage,
      dailyActions: AUTO.dailyActionBudget - 1,
    };
    expect(gateHlOrder(ORDER, AUTO, { ...CONTEXT, usage }).verdict).toBe("allow");
    expect(gateHlOrders(TWO, AUTO, { ...CONTEXT, usage })).toEqual({
      verdict: "deny",
      reasons: ["daily_action_budget"],
    });
    const minute = { ...CONTEXT.usage, minuteActions: AUTO.perMinuteActionLimit - 1 };
    expect(gateHlOrders(TWO, AUTO, { ...CONTEXT, usage: minute })).toEqual({
      verdict: "deny",
      reasons: ["minute_action_limit"],
    });
  });

  it("Routine 预算按合计：余额够单笔、不够整批即 routine_budget_exhausted", () => {
    const routine = { ...CONTEXT, source: "routine" as const };
    expect(
      gateHlOrders(TWO, AUTO, {
        ...routine,
        routine: {
          delegationActive: true,
          remainingBudgetUsd: "99",
          taskUntrusted: false,
        },
      }),
    ).toEqual({ verdict: "needs_approval", reasons: ["routine_budget_exhausted"] });
    expect(
      gateHlOrders(TWO, AUTO, {
        ...routine,
        routine: {
          delegationActive: true,
          remainingBudgetUsd: "100",
          taskUntrusted: false,
        },
      }).verdict,
    ).toBe("allow");
  });

  it("全是 reduce-only：日亏读不到也放行（只拦开仓）", () => {
    const reduce = TWO.map((order) => ({ ...order, reduceOnly: true }));
    expect(gateHlOrders(reduce, AUTO, { ...CONTEXT, dayPnlUsd: null }).verdict).toBe("allow");
    expect(gateHlOrders([...reduce, ORDER], AUTO, { ...CONTEXT, dayPnlUsd: null })).toEqual({
      verdict: "deny",
      reasons: ["daily_loss_unknown"],
    });
  });
});

describe("策略部署来源（SIGLA-2041，spec §12 第 2 / 12 条）", () => {
  /** strategy 的实盘部署按收盘下单：没有 Run、没有模型，也没读过任何外部内容。 */
  const STRATEGY: GateContext = {
    ...CONTEXT,
    source: "strategy_deployment",
    modelOrigin: null,
    customEndpointContext: false,
  };

  it("不调用模型：模型来源、端点上下文、污染这几条不适用，自动档额度内直接 allow", () => {
    expect(gateHlOrder(ORDER, AUTO, STRATEGY)).toEqual({ verdict: "allow", reasons: [] });
    expect(
      gateHlOrder(ORDER, AUTO, { ...STRATEGY, tainted: true, customEndpointContext: true }),
    ).toEqual({ verdict: "allow", reasons: [] });
    expect(gateHlCancel(1, AUTO, STRATEGY)).toEqual({ verdict: "allow", reasons: [] });
    expect(gateHlPositionTpsl(1, false, AUTO, STRATEGY)).toEqual({ verdict: "allow", reasons: [] });
  });

  it("所有者的档位与额度照常：每笔确认档、超单笔额度仍要人审（策略入口按拒处理）", () => {
    expect(gateHlOrder(ORDER, PER_TRADE, STRATEGY)).toEqual({
      verdict: "needs_approval",
      reasons: ["per_trade_confirmation"],
    });
    expect(gateHlOrder({ ...ORDER, notionalUsd: "100.01" }, AUTO, STRATEGY)).toEqual({
      verdict: "needs_approval",
      reasons: ["exceeds_order_notional"],
    });
  });

  it("底线照拦：kill switch、开仓的 action 预算", () => {
    expect(gateHlOrder(ORDER, AUTO, { ...STRATEGY, killSwitch: true })).toEqual({
      verdict: "deny",
      reasons: ["kill_switch"],
    });
    expect(
      gateHlOrder(ORDER, AUTO, {
        ...STRATEGY,
        usage: { dailyNotionalUsd: "0", dailyActions: AUTO.dailyActionBudget, minuteActions: 0 },
      }),
    ).toEqual({ verdict: "deny", reasons: ["daily_action_budget"] });
  });

  describe("只减仓的写（SIGLA-2042，spec §12 第 10 / 11 条）", () => {
    /** 当日名义、当日 action、每分钟 action 都用满了。 */
    const EXHAUSTED = {
      dailyNotionalUsd: AUTO.maxDailyNotionalUsd,
      dailyActions: AUTO.dailyActionBudget,
      minuteActions: AUTO.perMinuteActionLimit,
    };
    /** 平仓：reduce-only，名义远超单笔上限。 */
    const CLOSE: HlOrderGateInput = { ...ORDER, reduceOnly: true, notionalUsd: "5000" };

    it("reduce-only 下单、撤单、止盈止损 / 追踪止损：不受 action 预算与单笔 / 当日名义上限约束", () => {
      const spent = { ...STRATEGY, usage: EXHAUSTED };
      expect(gateHlOrder(CLOSE, AUTO, spent)).toEqual({ verdict: "allow", reasons: [] });
      expect(gateHlCancel(3, AUTO, spent)).toEqual({ verdict: "allow", reasons: [] });
      expect(gateHlPositionTpsl(2, false, AUTO, spent)).toEqual({ verdict: "allow", reasons: [] });
    });

    it("每笔确认档也放行只减仓写（比 kill switch 弱的档位不拦得更多）；开仓照样要人审", () => {
      expect(gateHlOrder(CLOSE, PER_TRADE, STRATEGY)).toEqual({ verdict: "allow", reasons: [] });
      expect(gateHlCancel(1, PER_TRADE, STRATEGY)).toEqual({ verdict: "allow", reasons: [] });
      expect(gateHlPositionTpsl(1, false, PER_TRADE, STRATEGY)).toEqual({
        verdict: "allow",
        reasons: [],
      });
      expect(gateHlOrder(ORDER, PER_TRADE, STRATEGY)).toEqual({
        verdict: "needs_approval",
        reasons: ["per_trade_confirmation"],
      });
    });

    it("kill switch 拉下后仍放行（SIGLA-2051，spec §12 第 5 条）：撤单、平仓、止盈止损；开仓照拦", () => {
      const pulled = { ...STRATEGY, killSwitch: true };
      expect(gateHlCancel(1, AUTO, pulled)).toEqual({ verdict: "allow", reasons: [] });
      expect(gateHlOrder(CLOSE, AUTO, pulled)).toEqual({ verdict: "allow", reasons: [] });
      expect(gateHlPositionTpsl(1, false, AUTO, pulled)).toEqual({ verdict: "allow", reasons: [] });
      expect(gateHlOrder(ORDER, AUTO, pulled)).toEqual({
        verdict: "deny",
        reasons: ["kill_switch"],
      });
      expect(gateHlLeverage(3, AUTO, pulled)).toEqual({
        verdict: "deny",
        reasons: ["kill_switch"],
      });
    });

    it("只限策略来源：bot 自己的撤单、平仓在 kill switch 拉下后照旧全拦", () => {
      const pulled = { ...CONTEXT, killSwitch: true };
      expect(gateHlCancel(1, AUTO, pulled)).toEqual({ verdict: "deny", reasons: ["kill_switch"] });
      expect(gateHlOrder(CLOSE, AUTO, pulled)).toMatchObject({
        verdict: "deny",
        reasons: ["kill_switch"],
      });
    });

    it("仍受的：价格保护、批准时漂移", () => {
      expect(
        gateHlOrder(
          { ...CLOSE, orderType: "limit", adverseDeviationPct: "6", driftSinceApprovalPct: "6" },
          AUTO,
          STRATEGY,
        ),
      ).toEqual({ verdict: "deny", reasons: ["price_protection", "price_moved"] });
      expect(gateHlPositionTpsl(1, true, AUTO, STRATEGY)).toEqual({
        verdict: "deny",
        reasons: ["price_moved"],
      });
    });

    it("开仓照常受预算与名义上限；调杠杆不是只减仓", () => {
      const spent = { ...STRATEGY, usage: EXHAUSTED };
      expect(gateHlOrder(ORDER, AUTO, spent)).toEqual({
        verdict: "deny",
        reasons: ["daily_action_budget", "minute_action_limit"],
      });
      expect(gateHlLeverage(3, AUTO, spent)).toEqual({
        verdict: "deny",
        reasons: ["daily_action_budget", "minute_action_limit"],
      });
      expect(gateHlOrder({ ...ORDER, notionalUsd: "100.01" }, AUTO, STRATEGY)).toEqual({
        verdict: "needs_approval",
        reasons: ["exceeds_order_notional"],
      });
    });

    it("只限策略来源：bot 自己的 reduce-only 与撤单照旧受预算、档位", () => {
      expect(gateHlCancel(1, AUTO, { ...CONTEXT, usage: EXHAUSTED })).toEqual({
        verdict: "deny",
        reasons: ["daily_action_budget", "minute_action_limit"],
      });
      expect(gateHlOrder(CLOSE, PER_TRADE, CONTEXT)).toEqual({
        verdict: "needs_approval",
        reasons: ["per_trade_confirmation", "exceeds_order_notional", "exceeds_daily_notional"],
      });
    });
  });
});

describe("闸事实 · opensPositionOf / gateHlWrite（SIG-24）", () => {
  const REDUCE: HlOrderGateInput = { ...ORDER, reduceOnly: true, marketSymbols: null };
  const MODIFY_OPENING: HlModifyGateInput = {
    rows: [
      {
        marketSymbols: ["BTC"],
        kind: "limit",
        reduceOnly: false,
        notionalUsd: "50",
        adverseDeviationPct: "0",
        leverage: 20,
      },
      {
        marketSymbols: ["BTC"],
        kind: "trigger",
        reduceOnly: true,
        notionalUsd: null,
        adverseDeviationPct: null,
        leverage: 20,
      },
    ],
    maxOrderNotionalUsd: "50",
    addedNotionalUsd: "0",
    priceMoved: false,
  };
  const MODIFY_REDUCE: HlModifyGateInput = {
    ...MODIFY_OPENING,
    rows: MODIFY_OPENING.rows.filter((row) => row.reduceOnly),
  };
  const TWAP = {
    marketType: "perp" as const,
    marketSymbols: ["BTC"],
    reduceOnly: false,
    notionalUsd: "100",
    leverage: 20,
  };

  /** 每种 kind 的事实 → 期望开不开仓 → 直调对应 `gateHl*` 的结论。 */
  const CASES: readonly {
    readonly name: string;
    readonly facts: HlWriteGateFacts;
    readonly opens: boolean;
    readonly direct: (policy: TradingPolicy, context: GateContext) => GateVerdict;
  }[] = [
    {
      name: "order 开仓",
      facts: { kind: "order", order: ORDER },
      opens: true,
      direct: (policy, context) => gateHlOrder(ORDER, policy, context),
    },
    {
      name: "order reduce-only",
      facts: { kind: "order", order: REDUCE },
      opens: false,
      direct: (policy, context) => gateHlOrder(REDUCE, policy, context),
    },
    {
      name: "orders 混合",
      facts: { kind: "orders", orders: [REDUCE, ORDER] },
      opens: true,
      direct: (policy, context) => gateHlOrders([REDUCE, ORDER], policy, context),
    },
    {
      name: "orders 全 reduce-only",
      facts: { kind: "orders", orders: [REDUCE, REDUCE] },
      opens: false,
      direct: (policy, context) => gateHlOrders([REDUCE, REDUCE], policy, context),
    },
    {
      name: "cancel",
      facts: { kind: "cancel", actionCount: 2 },
      opens: false,
      direct: (policy, context) => gateHlCancel(2, policy, context),
    },
    {
      name: "modify 有一笔开仓",
      facts: { kind: "modify", modify: MODIFY_OPENING },
      opens: true,
      direct: (policy, context) => gateHlModify(MODIFY_OPENING, policy, context),
    },
    {
      name: "modify 全 reduce-only",
      facts: { kind: "modify", modify: MODIFY_REDUCE },
      opens: false,
      direct: (policy, context) => gateHlModify(MODIFY_REDUCE, policy, context),
    },
    {
      name: "modify 量不了（null）",
      facts: { kind: "modify", modify: null },
      opens: false,
      direct: () => ({ verdict: "deny", reasons: ["price_moved"] }),
    },
    {
      name: "position_tpsl",
      facts: { kind: "position_tpsl", actionCount: 3, priceMoved: false },
      opens: false,
      direct: (policy, context) => gateHlPositionTpsl(3, false, policy, context),
    },
    {
      name: "twap 开仓",
      facts: { kind: "twap", twap: TWAP },
      opens: true,
      direct: (policy, context) => gateHlTwap(TWAP, policy, context),
    },
    {
      name: "twap reduce-only",
      facts: { kind: "twap", twap: { ...TWAP, reduceOnly: true } },
      opens: false,
      direct: (policy, context) => gateHlTwap({ ...TWAP, reduceOnly: true }, policy, context),
    },
    {
      name: "isolated_margin",
      facts: {
        kind: "isolated_margin",
        margin: { removing: true, newLiquidationDistancePct: "5" },
      },
      opens: false,
      direct: (policy, context) =>
        gateHlIsolatedMargin({ removing: true, newLiquidationDistancePct: "5" }, policy, context),
    },
    {
      name: "leverage",
      facts: { kind: "leverage", leverage: 10 },
      opens: false,
      direct: (policy, context) => gateHlLeverage(10, policy, context),
    },
  ];

  /** 覆盖各分支的上下文：正常 / 日亏触线 / 日亏读不到 / kill switch / 预算用尽 / Routine 未开。 */
  const CONTEXTS: readonly GateContext[] = [
    CONTEXT,
    { ...CONTEXT, dayPnlUsd: "-200" },
    { ...CONTEXT, dayPnlUsd: null },
    { ...CONTEXT, killSwitch: true },
    { ...CONTEXT, usage: { dailyNotionalUsd: "0", dailyActions: 10_000, minuteActions: 0 } },
    { ...CONTEXT, source: "routine" },
  ];

  it.each(CASES)("opensPositionOf：$name → $opens", ({ facts, opens }) => {
    expect(opensPositionOf(facts)).toBe(opens);
  });

  it.each(CASES)("gateHlWrite：$name 与直调对应 gateHl* 全等", ({ facts, direct }) => {
    for (const policy of [AUTO, PER_TRADE])
      for (const context of CONTEXTS)
        expect(gateHlWrite(facts, policy, context)).toEqual(direct(policy, context));
  });

  it.each(CASES.filter((c) => !c.opens))(
    "不变量：不开仓（$name）+ dayPnlUsd null → 结论里没有 daily_loss_*",
    ({ facts }) => {
      for (const policy of [AUTO, PER_TRADE]) {
        const verdict = gateHlWrite(facts, policy, { ...CONTEXT, dayPnlUsd: null });
        expect(verdict.reasons).not.toContain("daily_loss_unknown");
        expect(verdict.reasons).not.toContain("daily_loss_limit");
      }
    },
  );

  it("开仓 + dayPnlUsd null → daily_loss_unknown（对照组：不变量测试确实量得到日亏）", () => {
    for (const { facts } of CASES.filter((c) => c.opens))
      expect(gateHlWrite(facts, AUTO, { ...CONTEXT, dayPnlUsd: null }).reasons).toContain(
        "daily_loss_unknown",
      );
  });

  describe("入口（ADR-0320 §8，SIG-80）", () => {
    const TELEGRAM: GateContext = { ...CONTEXT, entry: "telegram" };
    const without = (reasons: readonly string[]) =>
      reasons.filter((reason) => reason !== "channel_entry");

    it("闸内自动档 + Telegram 入口：8 种写都不是 allow，且含 channel_entry", () => {
      const gated = CASES.filter((c) => gateHlWrite(c.facts, AUTO, CONTEXT).verdict !== "deny");
      // 8 种 kind 都有不被拒的样本（modify null 恒 deny price_moved，不在此列）
      expect(new Set(gated.map((c) => c.facts.kind))).toEqual(
        new Set([
          "order",
          "orders",
          "cancel",
          "modify",
          "position_tpsl",
          "twap",
          "isolated_margin",
          "leverage",
        ]),
      );
      for (const { facts } of gated) {
        const verdict = gateHlWrite(facts, AUTO, TELEGRAM);
        expect(verdict.verdict).toBe("needs_approval");
        expect(verdict.reasons).toContain("channel_entry");
      }
    });

    it("Telegram 入口只加 channel_entry：其余理由与 App 入口全等，deny 仍是同一组 deny", () => {
      for (const { facts } of CASES)
        for (const policy of [AUTO, PER_TRADE])
          for (const context of CONTEXTS.filter((c) => c.source === "user")) {
            const app = gateHlWrite(facts, policy, context);
            const telegram = gateHlWrite(facts, policy, { ...context, entry: "telegram" });
            if (app.verdict === "deny") expect(telegram).toEqual(app);
            else {
              expect(telegram.verdict).toBe("needs_approval");
              expect(without(telegram.reasons)).toEqual(app.reasons);
            }
          }
    });

    it("App 入口：闸内自动档照旧放行（对照组）", () => {
      expect(gateHlWrite({ kind: "order", order: ORDER }, AUTO, CONTEXT)).toEqual({
        verdict: "allow",
        reasons: [],
      });
    });

    it("只对 user 来源生效：Routine / 策略部署来源即使带 telegram 也不加 channel_entry", () => {
      for (const source of ["routine", "strategy_deployment"] as const)
        for (const { facts } of CASES)
          expect(
            gateHlWrite(facts, AUTO, { ...CONTEXT, source, entry: "telegram" }).reasons,
          ).not.toContain("channel_entry");
    });
  });
});
