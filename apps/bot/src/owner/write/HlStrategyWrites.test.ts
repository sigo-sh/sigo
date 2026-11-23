import { describe, expect, it, vi } from "vitest";

import {
  liveCloidOf,
  liveWriteKeyOf,
  type Delegation,
  type LiveWriteRequest,
} from "@sigla/trade-execution/server";

import { setup, waitFor } from "../../../tests/testing/write/hlWriteHarness";

// 主缝（SIGLA-2041，spec §12 第 1、2、7 条）：strategy 的实盘部署经 Bot 写管线下单。同下单 / 撤单的装配（真 schema + 真仓储 + 真
// 委托签名口 + 真审批服务，HL 换内存替身），入口换成策略部署来源：没有 bot / Run / 模型，按（部署, 幂等键）幂等，闸内放行当场执行，
// 要审批的直接按拒回（策略单不等人确认）。

const DEPLOYMENT = "dep-1";
const BAR = Date.UTC(2026, 9, 31, 0, 0);
const KEY = { barOpenTime: BAR, seq: 0 };

const request = (
  action: LiveWriteRequest["action"],
  key: LiveWriteRequest["key"] = KEY,
  deploymentId = DEPLOYMENT,
): LiveWriteRequest => ({
  deploymentId,
  key,
  override: { coin: "BTC", leverage: 3, maxOrderNotionalUsd: "1000" },
  action,
});

/** 市价开多 0.0005 BTC（mark 100000 → $50，在默认单笔 $100 之内）。 */
const IOC_BUY: LiveWriteRequest["action"] = {
  kind: "order",
  coin: "BTC",
  side: "buy",
  size: "0.0005",
  type: "ioc",
  limitPx: null,
  reduceOnly: false,
};

/** 闸内自动档 + 该币已是逐仓 3x（开实盘时 strategy 先调好杠杆，同部署覆盖层的杠杆）。 */
async function autoSetup() {
  const t = await setup();
  t.autoMode();
  t.hl.leverageMode = { leverage: 3, marginMode: "isolated" };
  return t;
}

describe("HlStrategyWrites.submit：下单", () => {
  it("闸内自动档：当场成交；审批与执行账本没有 bot、记部署 id；cloid 由（部署, 幂等键）派生", async () => {
    const t = await autoSetup();
    const { strategy } = t.instance();

    const outcome = await strategy.submit(request(IOC_BUY));

    const cloid = await liveCloidOf(DEPLOYMENT, liveWriteKeyOf(KEY));
    expect(outcome).toEqual({
      status: "filled",
      cloid,
      oid: 1001,
      filledSize: "0.0005",
      avgPx: "100120",
    });
    expect(t.hl.placed).toHaveLength(1);
    expect(t.hl.placed[0]!.cloid).toBe(cloid);
    const approval = t.d.repos.approvals.findStrategyWrite(DEPLOYMENT, liveWriteKeyOf(KEY))!;
    expect(approval).toMatchObject({
      botId: null,
      sourceDeploymentId: DEPLOYMENT,
      status: "executed",
      decidedBy: "policy",
      sourceRunId: null,
    });
    expect(t.d.repos.executions.listByApproval(approval.id)).toMatchObject([
      { clientOrderId: cloid, botId: null, deploymentId: DEPLOYMENT, status: "settled" },
    ]);
    const audit = t.d.repos.audit.listByApproval(approval.id);
    expect(audit.find((event) => event.stage === "intent_created")).toMatchObject({
      botId: null,
      detail: {
        source: "strategy_deployment",
        deploymentId: DEPLOYMENT,
        writeKey: liveWriteKeyOf(KEY),
      },
    });
  });

  it("同一个键重发：不再下单，原样回首次的结果；换一根 K 线是新的一笔", async () => {
    const t = await autoSetup();
    const { strategy } = t.instance();

    const first = await strategy.submit(request(IOC_BUY));
    const again = await strategy.submit(request(IOC_BUY));
    const next = await strategy.submit(request(IOC_BUY, { barOpenTime: BAR + 60_000, seq: 0 }));

    expect(again).toEqual(first);
    expect(next).toMatchObject({ status: "filled" });
    expect(t.hl.placed).toHaveLength(2);
  });

  it("并发重发同一个键：只下一单，两次拿到同一个结果", async () => {
    const t = await autoSetup();
    const { strategy } = t.instance();

    const [a, b] = await Promise.all([
      strategy.submit(request(IOC_BUY)),
      strategy.submit(request(IOC_BUY)),
    ]);

    expect(a).toEqual(b);
    expect(t.hl.placed).toHaveLength(1);
  });

  it("限价 GTC 挂上 → resting", async () => {
    const t = await autoSetup();
    t.hl.next = "rest";
    const { strategy } = t.instance();

    const outcome = await strategy.submit(request({ ...IOC_BUY, type: "gtc", limitPx: "99000" }));

    expect(outcome).toMatchObject({ status: "resting", oid: 1001 });
    expect(t.hl.placed[0]!.wire.legs[0]).toMatchObject({
      px: "99000",
      type: { limit: { tif: "Gtc" } },
    });
  });

  it.each([
    { side: "buy", triggerPx: "110000", limitPx: null, protection: "121000" },
    { side: "sell", triggerPx: "90000", limitPx: null, protection: "81000" },
    { side: "buy", triggerPx: "110000", limitPx: "112000", protection: "112000" },
    { side: "sell", triggerPx: "90000", limitPx: "88000", protection: "88000" },
  ] as const)(
    "按触发价做价格保护，$side $triggerPx 的独立触发单可以挂上",
    async ({ side, triggerPx, limitPx, protection }) => {
      const t = await autoSetup();
      t.hl.next = "rest";
      expect(
        await t.instance().strategy.submit(
          request({
            ...IOC_BUY,
            side,
            triggerPx,
            limitPx,
            type: limitPx === null ? "ioc" : "gtc",
          }),
        ),
      ).toMatchObject({ status: "resting", oid: 1001 });
      expect(t.hl.placed[0]?.wire).toMatchObject({
        grouping: "na",
        legs: [
          {
            isBuy: side === "buy",
            px: protection,
            reduceOnly: false,
            type: { trigger: { triggerPx, isMarket: limitPx === null, tpsl: "sl" } },
          },
        ],
      });
    },
  );

  it.each([
    {
      side: "buy",
      triggerPx: "99000",
      limitPx: null,
      tif: "Ioc",
      price: "110000",
      status: "filled",
    },
    {
      side: "sell",
      triggerPx: "101000",
      limitPx: null,
      tif: "Ioc",
      price: "90000",
      status: "filled",
    },
    {
      side: "buy",
      triggerPx: "99000",
      limitPx: "98500",
      tif: "Gtc",
      price: "98500",
      status: "resting",
    },
    {
      side: "sell",
      triggerPx: "101000",
      limitPx: "101500",
      tif: "Gtc",
      price: "101500",
      status: "resting",
    },
  ] as const)(
    "触发价已越过后直接按 $side $tif 提交，并记录原因",
    async ({ side, triggerPx, limitPx, tif, price, status }) => {
      const t = await autoSetup();
      if (tif === "Gtc") t.hl.next = "rest";
      expect(
        await t.instance().strategy.submit(
          request({
            ...IOC_BUY,
            side,
            triggerPx,
            limitPx,
            type: limitPx === null ? "ioc" : "gtc",
          }),
        ),
      ).toMatchObject({ status, breakoutFallback: "trigger_already_crossed" });
      expect(t.hl.placed[0]?.wire.legs[0]).toMatchObject({ px: price, type: { limit: { tif } } });
    },
  );

  it("限价在触发价之外仍受价格保护闸约束", async () => {
    const t = await autoSetup();
    expect(
      await t.instance().strategy.submit(
        request({
          ...IOC_BUY,
          triggerPx: "110000",
          limitPx: "117000",
          type: "gtc",
        }),
      ),
    ).toEqual({ status: "denied", reasons: ["price_protection"] });
    expect(t.hl.placed).toEqual([]);
  });

  it("准备挂单时尚未触发，实际重报价跳空越价后按新 mark 发保护 IOC", async () => {
    const t = await autoSetup();
    t.hl.marks = ["100000", "111000"];
    const outcome = await t
      .instance()
      .strategy.submit(request({ ...IOC_BUY, triggerPx: "110000" }));
    expect(outcome).toMatchObject({
      status: "filled",
      breakoutFallback: "trigger_already_crossed",
    });
    expect(t.hl.placed[0]?.wire.legs[0]).toMatchObject({
      px: "122100",
      type: { limit: { tif: "Ioc" } },
    });
  });

  it("HL 收到前穿价导致 BadTriggerPx 时回专用拒因", async () => {
    const t = await autoSetup();
    vi.spyOn(t.hl, "place").mockResolvedValueOnce({
      kind: "statuses",
      statuses: [{ kind: "error", message: "Invalid TP/SL price. asset=0" }],
    });
    expect(
      await t.instance().strategy.submit(request({ ...IOC_BUY, triggerPx: "110000" })),
    ).toMatchObject({
      status: "rejected",
      reason: "breakout_trigger_unavailable",
    });
  });

  it("反手只挂一张，部署覆盖层按新增仓位量名义并核对旧仓", async () => {
    const t = await autoSetup();
    t.hl.next = "rest";
    t.hl.positions.set("BTC", "0.0003");
    const action = {
      ...IOC_BUY,
      side: "sell",
      triggerPx: "90000",
      reversalSize: "0.0003",
    } as const;
    const { strategy } = t.instance();
    const submit = request(action);
    expect(
      await strategy.submit({
        ...submit,
        override: { ...submit.override, maxOrderNotionalUsd: "20" },
      }),
    ).toMatchObject({ status: "resting" });
    expect(t.hl.placed[0]?.wire.legs[0]).toMatchObject({
      isBuy: false,
      sz: "0.0005",
      reduceOnly: false,
      type: { trigger: { triggerPx: "90000", isMarket: true, tpsl: "sl" } },
    });
    t.hl.positions.set("BTC", "0.0002");
    expect(await strategy.submit(request(action, { ...KEY, seq: 1 }))).toEqual({
      status: "denied",
      reasons: ["breakout_trigger_unavailable"],
    });
    expect(t.hl.placed).toHaveLength(1);
  });

  it("已核对的反手只把新增 $63 计入所有者单笔与当日额度", async () => {
    const t = await autoSetup();
    t.autoMode({ maxOrderNotionalUsd: "100", maxDailyNotionalUsd: "100" });
    t.hl.next = "rest";
    t.hl.positions.set("BTC", "0.0007");
    const { strategy } = t.instance();
    expect(
      await strategy.submit(
        request({
          ...IOC_BUY,
          side: "sell",
          size: "0.0014",
          triggerPx: "90000",
          reversalSize: "0.0007",
        }),
      ),
    ).toMatchObject({ status: "resting" });
    expect(t.hl.placed[0]?.wire.legs[0]?.sz).toBe("0.0014");
    expect(
      await strategy.submit(request({ ...IOC_BUY, size: "0.00037" }, { ...KEY, seq: 1 })),
    ).toMatchObject({ status: "resting" });
    expect(await strategy.submit(request(IOC_BUY, { ...KEY, seq: 2 }))).toEqual({
      status: "denied",
      reasons: ["exceeds_daily_notional"],
    });
  });

  it("HL 拒单 → rejected（原因给分类码）", async () => {
    const t = await autoSetup();
    t.hl.next = "insufficient_margin";
    const { strategy } = t.instance();

    expect(await strategy.submit(request(IOC_BUY))).toMatchObject({
      status: "rejected",
      reason: "insufficient_margin",
    });
  });

  it("发出去了、回执丢了、按 cloid 也查不到 → unknown（带 cloid），不重发", async () => {
    const t = await autoSetup();
    t.hl.next = "unknown_not_received";
    const { strategy } = t.instance();

    const outcome = await strategy.submit(request(IOC_BUY));
    const again = await strategy.submit(request(IOC_BUY));

    const cloid = await liveCloidOf(DEPLOYMENT, liveWriteKeyOf(KEY));
    expect(outcome).toEqual({ status: "unknown", cloid });
    expect(again).toEqual(outcome);
    expect(t.hl.placed).toHaveLength(1);
  });

  it("驱逐在途（提交后永不返回）→ 新实例重发同一个键：按 cloid 回读收口，不重发", async () => {
    const t = await autoSetup();
    t.hl.next = "hang";
    void t.instance().strategy.submit(request(IOC_BUY));
    await waitFor(() => t.hl.placed.length === 1);

    const outcome = await t.instance().strategy.submit(request(IOC_BUY));

    expect(outcome).toMatchObject({ status: "resting", oid: 1001 });
    expect(t.hl.placed).toHaveLength(1);
  });
});

describe("HlStrategyWrites.submit：重发碰上没放行就收掉的那笔", () => {
  it("那笔建好审批后没来得及放行就过期了（确定没发出）→ denied，不当结果不明", async () => {
    const t = await autoSetup();
    const { strategy } = t.instance();
    const writeKey = liveWriteKeyOf(KEY);
    const pending = t.d.repos.approvals.create({
      botId: null,
      sourceDeploymentId: DEPLOYMENT,
      kind: "venue_write",
      action: "hl__place_order",
      intentHash: "h",
      intent: { network: "testnet", account: "0x" },
      preview: null,
      sourceRunId: null,
      sourceToolCallId: writeKey,
      reasonCodes: [],
      deadline: 0,
    });
    t.d.repos.approvals.transition(pending.id, "pending", { status: "expired" });

    expect(await strategy.submit(request(IOC_BUY))).toEqual({
      status: "denied",
      reasons: ["expired"],
    });
    expect(t.hl.placed).toHaveLength(0);
  });
});

describe("HlStrategyWrites.submit：没发出去的一律 denied", () => {
  it("每笔确认档：要审批的直接按拒回，不建审批卡", async () => {
    const t = await setup();
    const { strategy } = t.instance();

    const outcome = await strategy.submit(request(IOC_BUY));

    expect(outcome).toMatchObject({ status: "denied" });
    expect(outcome.status === "denied" && outcome.reasons.length).toBeGreaterThan(0);
    expect(t.d.repos.approvals.findStrategyWrite(DEPLOYMENT, liveWriteKeyOf(KEY))).toBeNull();
    expect(t.hl.placed).toHaveLength(0);
  });

  it("自动档越过单笔额度 → 拒（不转人审）", async () => {
    const t = await autoSetup();
    const { strategy } = t.instance();

    expect(await strategy.submit(request({ ...IOC_BUY, size: "0.01" }))).toEqual({
      status: "denied",
      reasons: ["exceeds_order_notional"],
    });
  });

  it("kill switch 拉下：开仓拒；撤单与平仓照发（SIGLA-2051）", async () => {
    const t = await autoSetup();
    t.d.repos.tradingPolicy.setKillSwitch(true, "web");
    t.hl.positions.set("BTC", "0.01");
    const resting = t.hl.rest("BTC", "0.0005");
    const { strategy } = t.instance();

    expect(await strategy.submit(request(IOC_BUY))).toMatchObject({
      status: "denied",
      reasons: ["kill_switch"],
    });
    expect(
      await strategy.submit(
        request({ kind: "cancel", coin: "BTC", oids: [resting] }, { barOpenTime: BAR, seq: 1 }),
      ),
    ).toEqual({ status: "applied" });
    expect(
      await strategy.submit(
        request(
          { ...IOC_BUY, side: "sell", size: "0.01", reduceOnly: true },
          { barOpenTime: BAR, seq: 2 },
        ),
      ),
    ).toMatchObject({ status: "filled" });
  });

  it("委托不在 → delegation_required；续签在途 → delegation_rotating（strategy 不计连拒）", async () => {
    const t = await autoSetup();
    const i = t.instance();
    const active = t.d.service.signing("hl")!;
    const renewal: Delegation = { ...active, id: "renewal", status: "submitted" };

    expect(await i.strategyWith(() => []).submit(request(IOC_BUY))).toEqual({
      status: "denied",
      reasons: ["delegation_required"],
    });
    expect(await i.strategyWith(() => [active, renewal]).submit(request(IOC_BUY))).toEqual({
      status: "denied",
      reasons: ["delegation_rotating"],
    });
    expect(t.hl.placed).toHaveLength(0);
  });

  it("未知币 → unknown_instrument", async () => {
    const t = await autoSetup();
    const { strategy } = t.instance();

    expect(await strategy.submit(request({ ...IOC_BUY, coin: "NOPE" }))).toEqual({
      status: "denied",
      reasons: ["unknown_instrument"],
    });
  });
});

describe("HlStrategyWrites.submit：离场单与撤单", () => {
  it.each([
    { position: "0.01", side: "sell", triggerPx: "110000", protection: "99000" },
    { position: "-0.01", side: "buy", triggerPx: "90000", protection: "99000" },
  ] as const)(
    "分批止盈挂带数量的 reduce-only 触发单 ($side)",
    async ({ position, side, triggerPx, protection }) => {
      const t = await autoSetup();
      t.hl.positions.set("BTC", position);
      t.hl.next = "rest";
      const outcome = await t.instance().strategy.submit(
        request({
          ...IOC_BUY,
          side,
          size: "0.00321",
          reduceOnly: true,
          triggerKind: "tp",
          triggerPx,
        }),
      );
      expect(outcome).toMatchObject({ status: "resting", oid: 1001 });
      expect(t.hl.placed[0]?.wire).toMatchObject({
        grouping: "na",
        legs: [
          {
            isBuy: side === "buy",
            px: protection,
            sz: "0.00321",
            reduceOnly: true,
            type: { trigger: { triggerPx, isMarket: true, tpsl: "tp" } },
          },
        ],
      });
    },
  );

  it("TP 的坏触发价回明确拒单，不套用突破单的穿价口径", async () => {
    const t = await autoSetup();
    t.hl.positions.set("BTC", "0.01");
    vi.spyOn(t.hl, "place").mockResolvedValueOnce({
      kind: "statuses",
      statuses: [{ kind: "error", message: "Invalid TP/SL price. asset=0" }],
    });
    expect(
      await t.instance().strategy.submit(
        request({
          ...IOC_BUY,
          side: "sell",
          reduceOnly: true,
          triggerKind: "tp",
          triggerPx: "110000",
        }),
      ),
    ).toMatchObject({ status: "rejected", reason: "order_rejected" });
  });

  it("仓位级止盈止损：两腿各带派生 cloid、回 oid；所有者手动挂的整仓 TP/SL 不动（不做替换）", async () => {
    const t = await autoSetup();
    t.hl.positions.set("BTC", "0.01");
    const manualTp = t.hl.rest("BTC", "0", {
      side: "sell",
      orderType: "Take Profit Market",
      triggerPx: "130000",
      reduceOnly: true,
      isPositionTpsl: true,
    });
    const { strategy } = t.instance();

    const outcome = await strategy.submit(
      request({ kind: "position_tpsl", coin: "BTC", tpTriggerPx: "110000", slTriggerPx: "95000" }),
    );

    const writeKey = liveWriteKeyOf(KEY);
    const tp = await liveCloidOf(DEPLOYMENT, writeKey, "tp");
    const sl = await liveCloidOf(DEPLOYMENT, writeKey, "sl");
    expect(t.hl.positionTpsls[0]!.legs.map((leg) => leg.cloid)).toEqual([tp, sl]);
    expect(outcome).toEqual({
      status: "applied",
      orders: [
        { oid: expect.any(Number), cloid: tp, role: "tp" },
        { oid: expect.any(Number), cloid: sl, role: "sl" },
      ],
    });
    expect(t.hl.cancelled).toHaveLength(0);
    expect(t.hl.book.get(manualTp)!.status).toBe("open");
  });

  it("追踪止损 → applied 带 trailing 单（|仓位| 全量、平仓方向）", async () => {
    const t = await autoSetup();
    t.hl.positions.set("BTC", "0.01");
    const { strategy } = t.instance();

    const outcome = await strategy.submit(
      request({ kind: "trailing_stop", coin: "BTC", retracementPx: "2000", activationPx: null }),
    );

    expect(t.hl.trailings[0]!.wire).toMatchObject({ isBuy: false, sz: "0.01", reduceOnly: true });
    expect(outcome).toEqual({
      status: "applied",
      orders: [{ oid: expect.any(Number), cloid: null, role: "trailing" }],
    });
  });

  it("没有仓位挂离场单 → no_position", async () => {
    const t = await autoSetup();
    const { strategy } = t.instance();

    expect(
      await strategy.submit(
        request({ kind: "position_tpsl", coin: "BTC", tpTriggerPx: "110000", slTriggerPx: null }),
      ),
    ).toEqual({ status: "denied", reasons: ["no_position"] });
  });

  it("撤本部署挂单是幂等的，旧单已经不在时仍撤同批挂单", async () => {
    const t = await autoSetup();
    const oid = t.hl.rest("BTC", "0.0005");
    const { strategy } = t.instance();

    expect(await strategy.submit(request({ kind: "cancel", coin: "BTC", oids: [oid] }))).toEqual({
      status: "applied",
    });
    expect(t.hl.book.get(oid)!.status).toBe("canceled");
    expect(
      await strategy.submit(
        request({ kind: "cancel", coin: "BTC", oids: [oid] }, { barOpenTime: BAR, seq: 1 }),
      ),
    ).toEqual({ status: "applied" });
    const next = t.hl.rest("BTC", "0.0005");
    expect(
      await strategy.submit(
        request({ kind: "cancel", coin: "BTC", oids: [oid, next] }, { ...KEY, seq: 2 }),
      ),
    ).toEqual({ status: "applied" });
    expect(t.hl.book.get(next)?.status).toBe("canceled");
  });
});

describe("HlStrategyWrites.readiness", () => {
  it("委托网络、主账户、委托状态与到期时刻、所有者的交易策略", async () => {
    const t = await autoSetup();
    const { strategy } = t.instance();
    const active = t.d.service.signing("hl")!;

    expect(strategy.readiness()).toEqual({
      network: active.network,
      masterAddress: active.principal,
      delegation: { status: "active", validUntil: active.validUntil },
      policy: {
        mode: "auto",
        killSwitch: false,
        maxOrderNotionalUsd: "100",
        maxDailyNotionalUsd: "1000",
        maxLeverage: null,
        dailyActionBudget: 100,
        perMinuteActionLimit: 10,
      },
    });
  });

  it("没有委托：部署网络、主账户未知、inactive", async () => {
    const t = await autoSetup();
    const { strategyWith } = t.instance();

    expect(strategyWith(() => []).readiness()).toMatchObject({
      network: "testnet",
      masterAddress: null,
      delegation: { status: "inactive", validUntil: null },
    });
  });
});

describe("部署覆盖层（SIGLA-2042，spec §11.2、§12 第 3 条）：只能比所有者更严", () => {
  it("不是本部署的币 → deployment_coin_mismatch", async () => {
    const t = await autoSetup();
    t.hl.ethListed = true;
    const { strategy } = t.instance();

    expect(await strategy.submit(request({ ...IOC_BUY, coin: "ETH", size: "0.01" }))).toEqual({
      status: "denied",
      reasons: ["deployment_coin_mismatch"],
    });
    expect(t.hl.placed).toHaveLength(0);
  });

  it("开仓名义超部署单笔上限（所有者的 $100 放得过）→ deployment_order_notional", async () => {
    const t = await autoSetup();
    const { strategy } = t.instance();

    const tight = {
      ...request(IOC_BUY),
      override: { coin: "BTC", leverage: 3, maxOrderNotionalUsd: "30" },
    };
    expect(await strategy.submit(tight)).toEqual({
      status: "denied",
      reasons: ["deployment_order_notional"],
    });
  });

  it("该币此刻杠杆高于运行配置 → deployment_leverage；不是逐仓 → deployment_margin_mode", async () => {
    const t = await autoSetup();
    const { strategy } = t.instance();

    t.hl.leverageMode = { leverage: 20, marginMode: "isolated" };
    expect(await strategy.submit(request(IOC_BUY))).toEqual({
      status: "denied",
      reasons: ["deployment_leverage"],
    });
    t.hl.leverageMode = { leverage: 3, marginMode: "cross" };
    expect(await strategy.submit(request(IOC_BUY, { barOpenTime: BAR, seq: 1 }))).toEqual({
      status: "denied",
      reasons: ["deployment_margin_mode"],
    });
    expect(t.hl.placed).toHaveLength(0);
  });

  it("批准执行前重报：价格动了让名义越过部署上限 → 不发（price_moved）", async () => {
    const t = await autoSetup();
    t.hl.marks = ["100000", "104000"];
    const { strategy } = t.instance();

    const tight = {
      ...request(IOC_BUY),
      override: { coin: "BTC", leverage: 3, maxOrderNotionalUsd: "51" },
    };
    expect(await strategy.submit(tight)).toEqual({ status: "denied", reasons: ["price_moved"] });
    expect(t.hl.placed).toHaveLength(0);
  });
});

describe("调杠杆（SIGLA-2042，spec §12 第 6 条）：本部署币的逐仓杠杆", () => {
  const SET_3X: LiveWriteRequest["action"] = {
    kind: "set_leverage",
    coin: "BTC",
    leverage: 3,
    isolated: true,
  };

  it("设成逐仓 3x → applied；已经是这个设置也照发、回 applied", async () => {
    const t = await setup();
    t.autoMode();
    const { strategy } = t.instance();

    expect(await strategy.submit(request(SET_3X))).toEqual({ status: "applied" });
    expect(t.hl.leverages[0]).toMatchObject({ asset: 0, isCross: false, leverage: 3 });
    expect(await strategy.submit(request(SET_3X, { barOpenTime: BAR + 60_000, seq: 0 }))).toEqual({
      status: "applied",
    });
  });

  it("目标杠杆高于运行配置 → deployment_leverage；不是本部署的币 → deployment_coin_mismatch", async () => {
    const t = await setup();
    t.autoMode();
    t.hl.ethListed = true;
    const { strategy } = t.instance();

    expect(await strategy.submit(request({ ...SET_3X, leverage: 5 }))).toEqual({
      status: "denied",
      reasons: ["deployment_leverage"],
    });
    expect(
      await strategy.submit(request({ ...SET_3X, coin: "ETH" }, { barOpenTime: BAR, seq: 1 })),
    ).toEqual({ status: "denied", reasons: ["deployment_coin_mismatch"] });
    expect(t.hl.leverages).toHaveLength(0);
  });
});

describe("只减仓的写（SIGLA-2042，spec §12 第 10 / 11 条）", () => {
  const CLOSE: LiveWriteRequest["action"] = {
    ...IOC_BUY,
    side: "sell",
    size: "0.01",
    reduceOnly: true,
  };

  it("每分钟 action 用满：开仓被拒，平仓（名义远超单笔上限）照发、也不占额度", async () => {
    const t = await autoSetup();
    t.autoMode({ perMinuteActionLimit: 1 });
    t.hl.positions.set("BTC", "0.01");
    const { strategy } = t.instance();

    expect(await strategy.submit(request(IOC_BUY))).toMatchObject({ status: "filled" });
    expect(await strategy.submit(request(IOC_BUY, { barOpenTime: BAR, seq: 1 }))).toEqual({
      status: "denied",
      reasons: ["minute_action_limit"],
    });
    expect(await strategy.submit(request(CLOSE, { barOpenTime: BAR, seq: 2 }))).toMatchObject({
      status: "filled",
    });
    expect(await strategy.submit(request(CLOSE, { barOpenTime: BAR, seq: 3 }))).toMatchObject({
      status: "filled",
    });
  });

  it("白名单里没有本部署的币：开仓被拒，平仓照发（同 hl__close_position）", async () => {
    const t = await autoSetup();
    t.autoMode({ marketAllowlist: ["ETH"] });
    t.hl.positions.set("BTC", "0.01");
    const { strategy } = t.instance();

    expect(await strategy.submit(request(IOC_BUY))).toEqual({
      status: "denied",
      reasons: ["market_not_allowed"],
    });
    expect(await strategy.submit(request(CLOSE, { barOpenTime: BAR, seq: 1 }))).toMatchObject({
      status: "filled",
    });
  });

  it("所有者切回每笔确认：开仓拒，平仓 / 撤单 / 离场单照常", async () => {
    const t = await setup();
    t.hl.leverageMode = { leverage: 3, marginMode: "isolated" };
    t.hl.positions.set("BTC", "0.01");
    const resting = t.hl.rest("BTC", "0.0005");
    const { strategy } = t.instance();

    expect(await strategy.submit(request(IOC_BUY))).toEqual({
      status: "denied",
      reasons: ["per_trade_confirmation"],
    });
    expect(await strategy.submit(request(CLOSE, { barOpenTime: BAR, seq: 1 }))).toMatchObject({
      status: "filled",
    });
    expect(
      await strategy.submit(
        request({ kind: "cancel", coin: "BTC", oids: [resting] }, { barOpenTime: BAR, seq: 2 }),
      ),
    ).toEqual({ status: "applied" });
    expect(
      await strategy.submit(
        request(
          { kind: "position_tpsl", coin: "BTC", tpTriggerPx: "110000", slTriggerPx: null },
          { barOpenTime: BAR, seq: 3 },
        ),
      ),
    ).toMatchObject({ status: "applied" });
  });
});

describe("策略单与 bot 的写合并计入所有者用量（SIGLA-2042）", () => {
  it("策略开仓吃掉的当日名义，bot 下一笔照算：超当日上限转人审", async () => {
    const t = await autoSetup();
    t.autoMode({ maxDailyNotionalUsd: "60" });
    const { strategy, pipeline } = t.instance();

    expect(await strategy.submit(request(IOC_BUY))).toMatchObject({ status: "filled" });
    const bot = await t.place(pipeline, {
      coin: "btc",
      side: "buy",
      notionalUsd: "20",
      orderType: "market",
    });

    expect(bot.output).toMatchObject({ status: "awaiting_approval" });
    expect(JSON.stringify(bot.output)).toContain("exceeds_daily_notional");
  });
});
