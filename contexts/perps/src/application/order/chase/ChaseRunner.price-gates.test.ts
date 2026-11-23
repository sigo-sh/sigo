import BigNumber from "bignumber.js";
import { describe, expect, it, vi } from "vitest";

import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { ChaseRunner, type ChaseClock } from "./ChaseRunner";

/**
 * chase 的两个价格意图在同一笔会话上的关系（ADR-0134 决策 1）：
 *
 * - **进 wire 的价** 走「协议量化」门 `roundToValidTick(value, side)`——买 floor / 卖 ceil，
 *   规整本身不得损害用户；session leg 记录的就是这个值，不再二次格式化。
 * - **展示值** 走「镜像权威值」门 `formatOfficialPrice*`（HALF_UP），读的是同一个 leg 价，
 *   故用户看到的价与签掉的价逐位同源：展示只加千分位，不改数。
 *
 * 样本刻意取非法 tick 的边界价（ETH `szDecimals=4` → 5 sig figs 生效），让两个方向真分叉。
 */
const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

function manualClock(): ChaseClock & { tick(): Promise<void> } {
  let callback: (() => Promise<void>) | undefined;
  return {
    now: () => 1_787_000_100_000,
    every: (_intervalMs, next) => {
      callback = next;
      return () => {
        callback = undefined;
      };
    },
    tick: async () => callback?.(),
  };
}

async function runOneLeg(
  side: "buy" | "sell",
  boundaryPrice: string,
): Promise<{ submittedPrice: string; legPrice: string }> {
  const submit = vi.fn().mockResolvedValue({
    status: "accepted",
    cloid: "0x00000000000000000000000000000001",
    oid: 101,
  });
  const runner = new ChaseRunner({
    bbo: { read: () => ({ bid: new BigNumber("1999.9"), ask: new BigNumber("2000.1") }) },
    clock: manualClock(),
    submitter: { submit },
    canceler: { cancelAndWaitForTerminal: vi.fn() },
  });
  await runner.start({
    market,
    side,
    size: "0.25",
    reduceOnly: false,
    boundaryPrice: new BigNumber(boundaryPrice),
  });
  const leg = runner.sessionsSnapshot()[0]?.currentLeg;
  expect(leg).not.toBeNull();
  return {
    submittedPrice: (submit.mock.calls[0]?.[0] as { price: string }).price,
    legPrice: leg?.price ?? "",
  };
}

describe("ChaseRunner 的展示值与进 wire 的价分走两个门", () => {
  it("卖单：wire 价向上取到最近合法 tick（不低于用户意图的边界价）", async () => {
    // 边界价 2000.02 非法（6 sig figs）；卖 → ceil → 2000.1。FLOOR/HALF_UP 都会给 2000.0 = 比意图卖得便宜。
    const { submittedPrice, legPrice } = await runOneLeg("sell", "2000.02");

    expect(submittedPrice).toBe("2000.1");
    expect(new BigNumber(submittedPrice).gte("2000.02")).toBe(true);
    expect(market.isValidPriceTick(submittedPrice)).toBe(true);
    // session leg 记的就是提交的那个价，不是另算一遍。
    expect(legPrice).toBe(submittedPrice);
    // 展示值 = 镜像门读同一个 leg 价：只加千分位，不改数。
    expect(market.formatOfficialPriceFormatted(legPrice)).toBe("2,000.1");
  });

  it("买单：wire 价向下取到最近合法 tick（不高于用户意图的边界价）", async () => {
    // 边界价 1999.98 非法（6 sig figs）；买 → floor → 1999.9。CEIL/HALF_UP 都会给 2000.0 = 比意图买得贵。
    const { submittedPrice, legPrice } = await runOneLeg("buy", "1999.98");

    expect(submittedPrice).toBe("1999.9");
    expect(new BigNumber(submittedPrice).lte("1999.98")).toBe(true);
    expect(market.isValidPriceTick(submittedPrice)).toBe(true);
    expect(legPrice).toBe(submittedPrice);
    expect(market.formatOfficialPriceFormatted(legPrice)).toBe("1,999.9");
  });

  it("重挂腿（reprice）同样走量化门：卖单新腿仍向上取", async () => {
    const submit = vi.fn().mockResolvedValue({
      status: "accepted",
      cloid: "0x00000000000000000000000000000001",
      oid: 101,
    });
    const clock = manualClock();
    let bbo = { bid: new BigNumber("1999.9"), ask: new BigNumber("2000.1") };
    const runner = new ChaseRunner({
      bbo: { read: () => bbo },
      clock,
      submitter: { submit },
      canceler: { cancelAndWaitForTerminal: vi.fn().mockResolvedValue({ remainingSize: "0.25" }) },
    });
    await runner.start({
      market,
      side: "sell",
      size: "0.25",
      reduceOnly: false,
      boundaryPrice: new BigNumber("2000.02"),
    });

    // ask 下移 → 决策要重挂；边界价仍是非法的 2000.02（HALF_UP 会给 2000.0），新腿必须照卖单方向向上取。
    bbo = { bid: new BigNumber("1999.9"), ask: new BigNumber("2000.05") };
    await clock.tick();

    const repriced = submit.mock.calls.at(-1)?.[0] as { price: string };
    expect(submit).toHaveBeenCalledTimes(2);
    expect(repriced.price).toBe("2000.1");
    expect(runner.sessionsSnapshot()[0]?.currentLeg?.price).toBe(repriced.price);
  });
});
