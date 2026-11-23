import { describe, expect, it } from "vitest";

import type { StoredPosition } from "../ledger/ledgerSnapshot";
import type { EntryIntent, ExitIntent } from "../signal/dsl";
import type { MarketSpec } from "../value-objects/marketData";
import { ensureLiveExitOrders, waitsForReplacement } from "./exits";
import { emptyLiveLedger, type LiveLedgerSnapshot } from "./ledger";
import { keyLiveActions, planLiveWrites, type LivePlanInput } from "./planner";

const market: MarketSpec = { coin: "ETH", szDecimals: 3, maxLeverage: 20, marginTiers: [] };
const entry = (extra: Partial<EntryIntent> = {}): EntryIntent => ({
  kind: "entry",
  id: "L",
  direction: "long",
  qty: 100,
  qtyType: "percent_of_equity",
  limit: null,
  reason: null,
  ...extra,
});
const exit = (id: string, extra: Partial<ExitIntent> = {}): ExitIntent => ({
  kind: "exit",
  id,
  fromEntry: "L",
  stop: null,
  limit: null,
  trailOffset: null,
  trailPrice: null,
  reason: null,
  ...extra,
});
const position = (direction: "long" | "short" = "long"): StoredPosition => ({
  entryId: "L",
  direction,
  size: "1",
  entryPrice: "100",
  entryTime: 1,
  entryHlFee: "0",
  entryBuilderFee: "0",
  entryReason: null,
  funding: "0",
  lowest: "100",
  highest: "100",
});
const ledger = (extra: Partial<LiveLedgerSnapshot> = {}): LiveLedgerSnapshot => ({
  ...emptyLiveLedger("1000"),
  ...extra,
});
const input = (extra: Partial<LivePlanInput> = {}): LivePlanInput => ({
  deploymentId: "d",
  barOpenTime: 1234,
  coin: "ETH",
  leverage: 3,
  equity: "1000",
  seq: 0,
  intents: [entry()],
  ledger: ledger(),
  market,
  close: "100",
  ...extra,
});
const actions = (plan: ReturnType<typeof planLiveWrites>) =>
  plan.writes.map((write) => write.request.action);

describe("实盘下单规划（纯函数）", () => {
  it("市价开仓用 IOC、空 limit；覆盖只取部署币、杠杆与权益", () => {
    const plan = planLiveWrites(input());
    expect(plan.writes[0]?.request).toEqual({
      deploymentId: "d",
      key: { barOpenTime: 1234, seq: 0 },
      override: { coin: "ETH", leverage: 3, maxOrderNotionalUsd: "3000" },
      action: {
        kind: "order",
        coin: "ETH",
        side: "buy",
        size: "10",
        type: "ioc",
        limitPx: null,
        reduceOnly: false,
      },
    });
    expect(
      actions(
        planLiveWrites(
          input({ intents: [entry({ direction: "short", qtyType: "cash", qty: 100 })] }),
        ),
      )[0],
    ).toMatchObject({ side: "sell", size: "1" });
  });

  it("平仓只减仓、close 必须匹配 entry id；同向不加仓，反手先平后开", () => {
    const current = ledger({ position: position() });
    expect(
      actions(
        planLiveWrites(
          input({
            ledger: current,
            intents: [{ kind: "close", id: "other", reason: null }, entry()],
          }),
        ),
      ),
    ).toEqual([]);
    expect(
      actions(
        planLiveWrites(
          input({ ledger: current, intents: [{ kind: "close", id: "L", reason: null }] }),
        ),
      ),
    ).toEqual([
      {
        kind: "order",
        coin: "ETH",
        side: "sell",
        size: "1",
        type: "ioc",
        limitPx: null,
        reduceOnly: true,
      },
    ]);
    expect(
      actions(
        planLiveWrites(
          input({ ledger: current, intents: [entry({ id: "S", direction: "short" })] }),
        ),
      ),
    ).toMatchObject([
      { side: "sell", reduceOnly: true },
      { side: "sell", reduceOnly: false },
    ]);
  });

  it("GTC 替换、cancel 和改成市价都先撤自己的旧 oid", () => {
    const current = ledger({
      orders: [
        { intentId: "L", role: "entry", oid: 7, cloid: "old" },
        { intentId: "other", role: "entry", oid: 8, cloid: "other" },
      ],
    });
    const plan = planLiveWrites(input({ ledger: current, intents: [entry({ limit: 90.1234 })] }));
    expect(actions(plan)).toMatchObject([
      { kind: "cancel", oids: [7] },
      { type: "gtc", limitPx: "90.124", size: "11.095" },
    ]);
    expect(actions(planLiveWrites(input({ ledger: current })))[0]).toMatchObject({
      kind: "cancel",
      oids: [7],
    });
    expect(
      actions(planLiveWrites(input({ ledger: current, intents: [{ kind: "cancel", id: "L" }] }))),
    ).toEqual([{ kind: "cancel", coin: "ETH", oids: [7] }]);
  });

  it("数量截 lot，价格遵守 5 位有效数字、小数位上限和整数价例外", () => {
    const prices = [
      [2311.123, "2311.2"],
      [0.123456, "0.124"],
      [101896.03, "101897"],
    ] as const;
    for (const [limit, expected] of prices) {
      const qty = limit < 1 ? 100.1239 : 0.1239;
      expect(
        actions(
          planLiveWrites(
            input({ intents: [entry({ limit, qty, qtyType: "fixed" })], equity: "100000" }),
          ),
        )[0],
      ).toMatchObject({ limitPx: expected, size: limit < 1 ? "100.123" : "0.123" });
    }
    expect(
      actions(
        planLiveWrites(input({ intents: [entry({ direction: "short", limit: 2311.123 })] })),
      )[0],
    ).toMatchObject({ limitPx: "2311.1" });
  });

  it("$10 开仓边界、零权益、低于 lot，购买力上限均按 BigNumber", () => {
    expect(
      planLiveWrites(input({ intents: [entry({ qty: 9.999, qtyType: "cash" })] })).skipped,
    ).toEqual([{ intentId: "L", reason: "notional_below_minimum" }]);
    expect(
      actions(planLiveWrites(input({ intents: [entry({ qty: 10, qtyType: "cash" })] })))[0],
    ).toMatchObject({ size: "0.1" });
    expect(planLiveWrites(input({ equity: "0" })).skipped[0]?.reason).toBe("no_equity");
    expect(
      planLiveWrites(input({ intents: [entry({ qty: 0.0001, qtyType: "fixed" })] })).skipped[0]
        ?.reason,
    ).toBe("size_below_lot");
    expect(actions(planLiveWrites(input({ intents: [entry({ qty: 1000 })] })))[0]).toMatchObject({
      size: "30",
    });
    const exact = planLiveWrites(
      input({
        equity: "0.1",
        leverage: 3,
        close: "1",
        intents: [entry({ qtyType: "fixed", qty: 1 })],
      }),
    );
    expect(exact.skipped[0]?.reason).toBe("notional_below_minimum");
    expect(
      planLiveWrites(
        input({
          equity: "0.1",
          leverage: 3,
          intents: [{ kind: "close", id: "L", reason: null }],
          ledger: ledger({ position: position() }),
        }),
      ).writes[0]?.request.override.maxOrderNotionalUsd,
    ).toBe("0.3");
  });

  it("相同输入请求逐字节相同，barOpenTime 用开盘时刻、seq 从指定值连续递增", () => {
    const original = input({
      intents: [entry({ direction: "short" })],
      ledger: ledger({ position: position() }),
    });
    const before = JSON.stringify(original);
    const a = planLiveWrites(original).writes.map((write) => write.request);
    expect(JSON.stringify(a)).toBe(
      JSON.stringify(
        planLiveWrites(JSON.parse(before) as LivePlanInput).writes.map((write) => write.request),
      ),
    );
    expect(a.map((request) => request.key)).toEqual([
      { barOpenTime: 1234, seq: 0 },
      { barOpenTime: 1234, seq: 1 },
    ]);
    expect(JSON.stringify(original)).toBe(before);
  });
});

describe("确保实际仓位的离场单与声明一致", () => {
  it.each(["long", "short"] as const)(
    "%s 合并同类离场单：最近的 SL 与 TP，且未声明的旧 id 保留",
    (direction) => {
      const current = ledger({
        position: position(direction),
        exits: [exit("old", { stop: 90, limit: 110 }), exit("new", { stop: 95, limit: 105 })],
      });
      const ensured = ensureLiveExitOrders(current, market);
      expect(ensured.actions[0]?.action).toEqual({
        kind: "position_tpsl",
        coin: "ETH",
        slTriggerPx: direction === "long" ? "95" : "90",
        tpTriggerPx: direction === "long" ? "105" : "110",
      });
    },
  );

  it("追踪只挂最后声明一张，offset / activation 对应；其余记 skipped", () => {
    const current = ledger({
      position: position(),
      exits: [
        exit("first", { trailOffset: 1 }),
        exit("last", { trailOffset: 2.12345, trailPrice: 108.1234 }),
      ],
    });
    const ensured = ensureLiveExitOrders(current, market);
    expect(ensured.actions.map((write) => write.action)).toEqual([
      { kind: "trailing_stop", coin: "ETH", retracementPx: "2.123", activationPx: "108.12" },
    ]);
    expect(ensured.skipped).toEqual([{ intentId: "first", reason: "superseded_trailing" }]);
    expect(
      ensureLiveExitOrders({ ...current, exits: [exit("last", { trailOffset: 1 })] }, market)
        .actions[0]?.action,
    ).toMatchObject({ activationPx: null });
  });

  it("无仓位、fromEntry 不匹配不挂；同声明不重挂，避免重置追踪极值", () => {
    expect(
      ensureLiveExitOrders(ledger({ exits: [exit("x", { stop: 90 })] }), market).actions,
    ).toEqual([]);
    expect(
      ensureLiveExitOrders(
        ledger({ position: position(), exits: [exit("x", { fromEntry: "other", stop: 90 })] }),
        market,
      ).actions,
    ).toEqual([]);
    const current = ledger({
      position: position(),
      exits: [exit("x", { stop: 90, limit: 110, trailOffset: 2 })],
    });
    const ensured = ensureLiveExitOrders(current, market);
    const confirmed = {
      ...current,
      protection: {
        tpsl: ensured.actions[0]!.protection!.signature,
        trailing: ensured.actions[1]!.protection!.signature,
      },
    };
    expect(ensureLiveExitOrders(confirmed, market).actions).toEqual([]);
    expect(keyLiveActions(ensured.actions, input()).map((write) => write.request.key.seq)).toEqual([
      0, 1,
    ]);
  });

  it("取消时直接撤；替换时先挂新的再撤旧的（撤单等新的挂上，SIG-199）；TP / SL 不互相冒名，追踪独立取消", () => {
    const current = ledger({
      position: position(),
      exits: [],
      protection: { tpsl: "old", trailing: "old" },
      orders: [
        { oid: 1, cloid: null, role: "tp", intentId: "tp" },
        { oid: 2, cloid: null, role: "sl", intentId: "sl" },
        { oid: 3, cloid: null, role: "trailing", intentId: "trail" },
      ],
    });
    expect(ensureLiveExitOrders(current, market).actions.map((write) => write.action)).toEqual([
      { kind: "cancel", coin: "ETH", oids: [1, 2] },
      { kind: "cancel", coin: "ETH", oids: [3] },
    ]);
    const replaced = ensureLiveExitOrders(
      { ...current, exits: [exit("new", { stop: 95 })] },
      market,
    ).actions;
    expect(replaced.map((write) => write.action)).toMatchObject([
      { kind: "position_tpsl", slTriggerPx: "95" },
      { kind: "cancel", oids: [1, 2] },
      { kind: "cancel", oids: [3] },
    ]);
    // 撤旧的那对等新的那对的签名落到本地已挂声明；整个撤掉（追踪没了）不用等
    const signature = replaced[0]!.protection!.signature!;
    expect(replaced[1]).toMatchObject({ afterProtection: { kind: "tpsl", signature } });
    expect(replaced[1]).not.toHaveProperty("protection");
    expect(replaced[2]).toMatchObject({ protection: { kind: "trailing", signature: null } });
    expect(waitsForReplacement(replaced[1]!, current)).toBe(true);
    expect(
      waitsForReplacement(replaced[1]!, {
        ...current,
        protection: { ...current.protection, tpsl: signature },
      }),
    ).toBe(false);
    expect(waitsForReplacement(replaced[2]!, current)).toBe(false);
  });

  it("追踪止损的替换同样先挂新的再撤旧的", () => {
    const current = ledger({
      position: position(),
      exits: [exit("trail", { trailOffset: 5 })],
      protection: { tpsl: null, trailing: "old" },
      orders: [{ oid: 3, cloid: null, role: "trailing", intentId: "trail" }],
    });
    const actions = ensureLiveExitOrders(current, market).actions;
    expect(actions.map((write) => write.action.kind)).toEqual(["trailing_stop", "cancel"]);
    expect(actions[1]).toMatchObject({
      action: { kind: "cancel", oids: [3] },
      afterProtection: { kind: "trailing", signature: actions[0]!.protection!.signature },
    });
  });
});
