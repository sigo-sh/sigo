import assert from "node:assert/strict";

import BigNumber from "bignumber.js";

import {
  accepted,
  cleanup,
  coinPosition,
  delay,
  exchange,
  hlPrice,
  info,
  iocOrder,
  market,
  positionTpsl,
  positionTpslOrder,
  preflight,
  requireHeld,
  setIsolatedLeverage,
  snapshot,
  statusesOf,
  type Credentials,
  type Probe,
} from "./hl";
import { liquidationFromMargin, marketSpec } from "./strategy";

// SIG-205 HL 事实（不经产品代码，只记 HL 怎么做）：逐仓 5x 开多 → 挂整仓止盈止损 → 同向加仓 → 只减仓平一半 → 名义不到 $10
// 的只减仓 → 加减仓后让整仓止损立即触发，看它平掉的是不是整个剩余仓位。每步记下 HL 报的仓位（数量、均价、逐仓保证金、强平价）
// 与成交（价、量、手续费），由 FINDINGS 按产品账本的口径复算。

const LEVERAGE = 5;

/** 记下这一步之后 HL 报的仓位与该币的整仓止盈止损。 */
async function observe(probe: Probe, auth: Credentials, label: string) {
  const current = await market(probe.coin);
  const after = await snapshot(probe, auth.user, `${label}.snapshot`);
  const position = coinPosition(probe, after);
  const tpsl = positionTpsl(probe, after);
  probe.record(`${label}.observed`, { mark: current.mark, position, tpsl });
  return { current, position, tpsl };
}

export async function facts(probe: Probe, auth: Credentials) {
  const started = Date.now();
  const baseline = await preflight(probe, auth);
  try {
    let current = await market(probe.coin);
    probe.record("market", current);
    accepted(
      await exchange(probe, auth, "leverage.isolated5x", setIsolatedLeverage(current, LEVERAGE)),
    );
    const lot = new BigNumber(12)
      .div(current.mark)
      .decimalPlaces(current.szDecimals, BigNumber.ROUND_UP);
    assert(lot.times(current.mark).lte(30), "单笔名义须 ≤ $30");

    // 1. 开多
    accepted(await exchange(probe, auth, "open", iocOrder(current, "buy", lot.toFixed(), false)));
    await delay(1_500);
    await requireHeld(probe, auth, "open");
    const opened = await observe(probe, auth, "open");

    // 2. 整仓止盈止损（离现价 ±10%，不会触发）
    const mark = new BigNumber(opened.current.mark);
    const legs = {
      tp: hlPrice(mark.times("1.1"), opened.current.szDecimals, "sell").toFixed(),
      sl: hlPrice(mark.times("0.9"), opened.current.szDecimals, "sell").toFixed(),
    };
    accepted(await exchange(probe, auth, "tpsl", positionTpslOrder(opened.current, legs)));
    await delay(1_500);
    const protectedPosition = await observe(probe, auth, "tpsl");
    assert.equal(protectedPosition.tpsl.length, 2, "整仓止盈止损应挂上两张");

    // 3. 同向加仓（非只减仓），数量同开仓
    current = await market(probe.coin);
    accepted(await exchange(probe, auth, "add", iocOrder(current, "buy", lot.toFixed(), false)));
    await delay(1_500);
    await requireHeld(probe, auth, "add");
    const added = await observe(probe, auth, "add");

    // 4. 只减仓平一半（按数量精度向下取整）
    const total = new BigNumber(added.position!.szi).abs();
    const half = total.times("0.5").decimalPlaces(current.szDecimals, BigNumber.ROUND_FLOOR);
    current = await market(probe.coin);
    accepted(
      await exchange(probe, auth, "reduce", iocOrder(current, "sell", half.toFixed(), true)),
    );
    await delay(1_500);
    await requireHeld(probe, auth, "reduce");
    const reduced = await observe(probe, auth, "reduce");

    // 5. 名义不到 $10 的只减仓：HL 收不收
    current = await market(probe.coin);
    const small = new BigNumber(4)
      .div(current.mark)
      .decimalPlaces(current.szDecimals, BigNumber.ROUND_FLOOR);
    const smallReply = await exchange(
      probe,
      auth,
      "reduceSmall",
      iocOrder(current, "sell", small.toFixed(), true),
    );
    probe.record("reduceSmall.statuses", statusesOf(smallReply));
    await delay(1_500);
    const afterSmall = await observe(probe, auth, "reduceSmall");

    // 6. 让整仓止损立即触发（多头止损挂在现价上方）：平掉的应是整个剩余仓位
    current = await market(probe.coin);
    const trigger = hlPrice(
      new BigNumber(current.mark).times("1.01"),
      current.szDecimals,
      "buy",
    ).toFixed();
    const fired = await exchange(
      probe,
      auth,
      "slFire",
      positionTpslOrder(current, { tp: null, sl: trigger }),
    );
    probe.record("slFire.statuses", statusesOf(fired));
    await delay(4_000);
    const afterFire = await observe(probe, auth, "slFire");

    const fills = (await info.userFills({ user: auth.user })).filter(
      (fill) => fill.coin === probe.coin && fill.time >= started,
    );
    probe.record("fills", fills);
    probe.record("summary", {
      sizes: {
        open: opened.position?.szi,
        add: added.position?.szi,
        reduce: reduced.position?.szi,
        reduceSmall: afterSmall.position?.szi ?? "0",
        slFire: afterFire.position?.szi ?? "0",
      },
      tpslAfterAdd: added.tpsl,
      tpslAfterReduce: reduced.tpsl,
    });
  } finally {
    await cleanup(probe, auth, baseline);
  }
}

/** 减仓后剩余名义不到 $10：整仓只减仓 IOC 平掉还收不收（HL 对只减仓单的 $10 下限有没有整仓例外）。 */
export async function dust(probe: Probe, auth: Credentials) {
  const baseline = await preflight(probe, auth);
  try {
    let current = await market(probe.coin);
    accepted(
      await exchange(probe, auth, "leverage.isolated5x", setIsolatedLeverage(current, LEVERAGE)),
    );
    // 开约 $19.5，平约 $10.2，剩约 $9.4
    const open = new BigNumber(19.5)
      .div(current.mark)
      .decimalPlaces(current.szDecimals, BigNumber.ROUND_UP);
    const reduce = new BigNumber(10.2)
      .div(current.mark)
      .decimalPlaces(current.szDecimals, BigNumber.ROUND_UP);
    assert(open.times(current.mark).lte(30), "单笔名义须 ≤ $30");
    accepted(await exchange(probe, auth, "open", iocOrder(current, "buy", open.toFixed(), false)));
    await delay(1_500);
    await requireHeld(probe, auth, "open");
    current = await market(probe.coin);
    accepted(
      await exchange(probe, auth, "reduce", iocOrder(current, "sell", reduce.toFixed(), true)),
    );
    await delay(1_500);
    const left = await requireHeld(probe, auth, "reduce");
    current = await market(probe.coin);
    probe.record("dust.remaining", {
      szi: left.szi,
      notionalAtMark: new BigNumber(left.szi).times(current.mark).toFixed(),
    });
    const reply = await exchange(
      probe,
      auth,
      "closeDust",
      iocOrder(current, "sell", new BigNumber(left.szi).abs().toFixed(), true),
    );
    probe.record("closeDust.statuses", statusesOf(reply));
    await delay(1_500);
    await observe(probe, auth, "closeDust");
  } finally {
    await cleanup(probe, auth, baseline);
  }
}

/** HL 报的逐仓仓位：数量（带符号）、均价、不含未实现盈亏的逐仓保证金（rawUsd + 数量 × 均价）、强平价。 */
function isolatedOf(position: NonNullable<ReturnType<typeof coinPosition>>) {
  return {
    szi: position.szi,
    entryPx: position.entryPx,
    margin: new BigNumber(position.leverage.type === "isolated" ? position.leverage.rawUsd : "NaN")
      .plus(new BigNumber(position.szi).times(position.entryPx))
      .toFixed(),
    liquidationPx: position.liquidationPx,
  };
}

/**
 * 25% 减仓（区分两种减仓保证金模型：50% 时它们恰好相同）与空头加减仓。多头：开约 $44、减 25%；空头：开约 $22、加约 $22、
 * 减 25%。每步记 HL 的逐仓保证金，按三种模型算减仓后的值：
 * - A（产品）：剩余 =（1 − r）×（减仓前 − 平仓费）
 * - B：剩余 =（1 − r）× 减仓前 − r × 平仓费
 * - C：剩余 =（1 − r）× 减仓前 − 平仓费
 * 空头加仓后另把 HL 报的保证金代入产品强平价公式，和 HL 的强平价比。
 */
export async function facts2(probe: Probe, auth: Credentials) {
  const started = Date.now();
  const baseline = await preflight(probe, auth);
  const feeOf = async (oid: number) =>
    (await info.userFills({ user: auth.user }))
      .filter((fill) => fill.oid === oid)
      .reduce((sum, fill) => sum.plus(fill.fee), new BigNumber(0));
  async function step(label: string, side: "buy" | "sell", size: BigNumber, reduceOnly: boolean) {
    const current = await market(probe.coin);
    const [status] = accepted(
      await exchange(probe, auth, label, iocOrder(current, side, size.toFixed(), reduceOnly)),
    );
    assert(typeof status === "object" && status.filled !== undefined, `${label} 没成交`);
    await delay(1_500);
    const held = await requireHeld(probe, auth, label);
    const fee = await feeOf(status.filled.oid);
    const observed = { fill: status.filled, fee: fee.toFixed(), position: isolatedOf(held) };
    probe.record(`${label}.observed`, observed);
    return observed;
  }
  function reduceModels(label: string, before: string, after: string, fee: string, ratio: string) {
    const kept = new BigNumber(1).minus(ratio);
    const models = {
      A: kept.times(new BigNumber(before).minus(fee)),
      B: kept.times(before).minus(new BigNumber(ratio).times(fee)),
      C: kept.times(before).minus(fee),
    };
    const gaps = Object.fromEntries(
      Object.entries(models).map(([name, value]) => [name, value.minus(after).abs().toFixed()]),
    );
    probe.record(`${label}.reduceModels`, {
      before,
      after,
      fee,
      ratio,
      models: Object.fromEntries(Object.entries(models).map(([k, v]) => [k, v.toFixed()])),
      gaps,
    });
    return gaps;
  }
  try {
    const first = await market(probe.coin);
    probe.record("market", first);
    accepted(
      await exchange(probe, auth, "leverage.isolated5x", setIsolatedLeverage(first, LEVERAGE)),
    );
    const lots = (usd: number) =>
      new BigNumber(usd).div(first.mark).decimalPlaces(first.szDecimals, BigNumber.ROUND_UP);

    // 多头：开 ~$44，减 25%（~$11）
    const longSize = lots(44);
    assert(longSize.times(first.mark).lte(50), "单笔名义须 ≤ $50");
    const longOpen = await step("long.open", "buy", longSize, false);
    const quarter = longSize.times("0.25").decimalPlaces(first.szDecimals, BigNumber.ROUND_FLOOR);
    const longReduce = await step("long.reduce25", "sell", quarter, true);
    const longGaps = reduceModels(
      "long.reduce25",
      longOpen.position.margin,
      longReduce.position.margin,
      longReduce.fee,
      quarter.div(longSize).toFixed(),
    );
    // 平掉多头剩下的，确认空仓再开空（同一币只有一个净仓位，残余多头会吃掉开空单）
    const longRest = new BigNumber(longReduce.position.szi).abs().toFixed();
    accepted(
      await exchange(
        probe,
        auth,
        "long.close",
        iocOrder(await market(probe.coin), "sell", longRest, true),
      ),
    );
    await delay(1_500);
    assert(
      coinPosition(probe, await snapshot(probe, auth.user, "long.closed")) === undefined,
      "多头没平干净",
    );

    // 空头：开 ~$22，加 ~$22，减 25%
    const shortSize = lots(22);
    const shortOpen = await step("short.open", "sell", shortSize, false);
    const shortAdd = await step("short.add", "sell", shortSize, false);
    const total = new BigNumber(shortAdd.position.szi).abs();
    const spec = marketSpec(probe.coin, first.szDecimals, first.maxLeverage);
    const liquidation = liquidationFromMargin(
      {
        size: total.toFixed(),
        entryPrice: shortAdd.position.entryPx,
        isolatedMargin: shortAdd.position.margin,
      },
      spec,
      "short",
    );
    probe.record("short.add.liquidation", {
      hl: shortAdd.position.liquidationPx,
      product: liquidation,
      // 均价 = 两笔按量加权
      weightedEntry: new BigNumber(shortOpen.fill.avgPx)
        .times(shortOpen.fill.totalSz)
        .plus(new BigNumber(shortAdd.fill.avgPx).times(shortAdd.fill.totalSz))
        .div(total)
        .toFixed(),
    });
    const shortQuarter = total.times("0.25").decimalPlaces(first.szDecimals, BigNumber.ROUND_FLOOR);
    const shortReduce = await step("short.reduce25", "buy", shortQuarter, true);
    const shortGaps = reduceModels(
      "short.reduce25",
      shortAdd.position.margin,
      shortReduce.position.margin,
      shortReduce.fee,
      shortQuarter.div(total).toFixed(),
    );
    const fills = (await info.userFills({ user: auth.user })).filter(
      (fill) => fill.coin === probe.coin && fill.time >= started,
    );
    probe.record("fills", fills);
    probe.record("summary", { longGaps, shortGaps });
  } finally {
    await cleanup(probe, auth, baseline);
  }
}
