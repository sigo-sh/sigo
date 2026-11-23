/**
 * spot → USDC 估值的两个价格帧读口（ADR-0129 决策 1/4）。
 *
 * - {@link useSpotUsdcValuation}：跨资产估值器，`markFor(token)` 走 O(1) 查表 + 至多一跳换算。
 * - {@link useSpotMarkPx}：单行**直报价**（BASE/USDC markPx），缺帧或无直报价市场交 `null`——
 *   给「就是要这个市场的价」的消费方（总览 HYPE 价、Core 发送候选集）。
 * - {@link useSpotValuationPx}：单行 USDC **估值价**（直报价优先，否则经 quote token 一跳折算，
 *   官方前端 `Dg` 同构），Balances 的 USDC Value / PNL 用它（markPx 而非 midPx，薄盘上两者差 2.5%+，
 *   SIGLA-64；ACDD 只有 ACDD/TZERO 市场，SIGLA-1249）。缺价交 `null`——官方会用 0 冒充（`$0.00`/`−100%`），
 *   我方有意不伪造。
 * - {@link useSpotBalanceMarkPx}：估值价口径，但只订阅给定余额行的估值——别的市场 tick
 *   不换身份（SIGLA-1075：全帧版每推一次都让整张余额表重渲）。
 *
 * 直报价与估值价语义**不同**，不要互相替代。
 *
 * 🔴 两个返回值都按输入快照身份缓存、**不随 render 换身份**：下游的摘要投影与行投影以输入身份
 * 判「要不要重算」（ADR-0129 决策 3），每 render 新造一个就让那层记忆化永远命不中。
 */
import { safeBNNullable, type MarketDataDemand } from "@sigla/shared-kernel";

import type { SpotBalance } from "../../../domain/entities/SpotBalance";
import type { SpotAssetCtx } from "../../../domain/SpotAssetCtx";
import type { SpotTokenDirectory } from "../../../domain/SpotTokenDirectory";
import {
  spotUsdcMarketIndexFor,
  spotUsdcValuationFor,
  type SpotMarkPxFrame,
  type SpotUsdcValuation,
} from "../../../domain/valuation/SpotUsdcValuation";
import { useSpotMarkets } from "./useSpotMarkets";
import { useSpotCtxsFrame, useSpotCtxsSelection } from "./useSpotMarketsAndCtxs";
import { useSpotTokenDirectory } from "./useSpotTokenDirectory";

type CtxFrame = ReadonlyMap<string, SpotAssetCtx>;

/** 帧读口按帧身份缓存：同一份 ctx map 恒交出同一个函数，估值器的缓存键才立得住。 */
const frameReaders = new WeakMap<CtxFrame, SpotMarkPxFrame>();

function markPxFrameFor(ctxs: CtxFrame): SpotMarkPxFrame {
  const cached = frameReaders.get(ctxs);
  if (cached !== undefined) return cached;
  const frame: SpotMarkPxFrame = (wsCoin) => safeBNNullable(ctxs.get(wsCoin)?.markPx) ?? undefined;
  frameReaders.set(ctxs, frame);
  return frame;
}

/**
 * 当帧的 spot→USDC 估值器（不做跨资产汇总，只发布「一个 token 折多少 USDC」）。
 * 拓扑索引按 spot meta 快照缓存，本对象构造 O(1)。
 */
export function useSpotUsdcValuation(demand: MarketDataDemand): SpotUsdcValuation {
  const { markets } = useSpotMarkets(demand);
  const ctxs = useSpotCtxsFrame(demand);
  return spotUsdcValuationFor(spotUsdcMarketIndexFor(markets), markPxFrameFor(ctxs));
}

/** 按 (拓扑索引, 当帧 ctx) 缓存的估值价查询；两者不变即交出同一个函数。 */
const valuationPxLookups = new WeakMap<
  SpotTokenDirectory<never, never>,
  WeakMap<CtxFrame, (balance: SpotBalance) => string | null>
>();

/**
 * 按余额行取 USDC 估值价（wire 形态字符串）：直报价原值优先；无直报价市场时经 quote token 一跳折算；
 * USDC 自身恒为 `"1"`；无路径或缺帧 `null`。
 */
export function useSpotValuationPx(
  demand: MarketDataDemand,
): (balance: SpotBalance) => string | null {
  const directory = useSpotTokenDirectory(demand);
  const valuation = useSpotUsdcValuation(demand);
  const ctxs = useSpotCtxsFrame(demand);
  const key = directory as unknown as SpotTokenDirectory<never, never>;
  let byFrame = valuationPxLookups.get(key);
  if (byFrame === undefined) {
    byFrame = new WeakMap();
    valuationPxLookups.set(key, byFrame);
  }
  const cached = byFrame.get(ctxs);
  if (cached !== undefined) return cached;
  const lookup = (balance: SpotBalance): string | null =>
    valuationPx(balance, directory, ctxs, valuation);
  byFrame.set(ctxs, lookup);
  return lookup;
}

/** 按 (拓扑索引, 当帧 ctx) 缓存的直报价查询；两者不变即交出同一个函数。 */
const markPxLookups = new WeakMap<
  SpotTokenDirectory<never, never>,
  WeakMap<CtxFrame, (balance: SpotBalance) => string | null>
>();

/** 按余额行取 USDC 直报价 markPx（wire 原值）；USDC 自身恒为 `"1"`。 */
export function useSpotMarkPx(demand: MarketDataDemand): (balance: SpotBalance) => string | null {
  const directory = useSpotTokenDirectory(demand);
  const ctxs = useSpotCtxsFrame(demand);
  const key = directory as unknown as SpotTokenDirectory<never, never>;
  let byFrame = markPxLookups.get(key);
  if (byFrame === undefined) {
    byFrame = new WeakMap();
    markPxLookups.set(key, byFrame);
  }
  const cached = byFrame.get(ctxs);
  if (cached !== undefined) return cached;
  const lookup = (balance: SpotBalance): string | null => directMarkPx(balance, directory, ctxs);
  byFrame.set(ctxs, lookup);
  return lookup;
}

type BalanceMarkPxLookup = (balance: SpotBalance) => string | null;

/** 按 (拓扑索引, 当帧持仓 markPx 切片) 缓存；切片浅比较不变即同一身份，故两者不变即交出同一个函数。 */
const heldMarkPxLookups = new WeakMap<
  SpotTokenDirectory<never, never>,
  WeakMap<ReadonlyArray<number | string | null>, BalanceMarkPxLookup>
>();

/**
 * {@link useSpotValuationPx} 的窄订阅版：只读 `balances` 的估值价（直报价或一跳折算，wire 形态）。
 * 切片是扁平的 `[token, markPx, token, markPx, …]`，浅比较——持仓之外的市场推帧不触发重渲，
 * 持仓集合或任一持仓 markPx 变了才换身份。token 必须进切片：lookup 只按切片身份缓存，只放 markPx
 * 的话持仓换了币但价格碰巧相同会拿到旧 lookup；也不能放 `[token, markPx]` 元组（每次新造，浅比较永不等）。
 * 不在 `balances` 里的 token 交 `null`。
 */
export function useSpotBalanceMarkPx(
  balances: ReadonlyArray<SpotBalance>,
  demand: MarketDataDemand,
): BalanceMarkPxLookup {
  const directory = useSpotTokenDirectory(demand);
  const { markets } = useSpotMarkets(demand);
  const index = spotUsdcMarketIndexFor(markets);
  const marks = useSpotCtxsSelection(demand, (ctxs) => {
    const valuation = spotUsdcValuationFor(index, markPxFrameFor(ctxs));
    return balances.flatMap((balance) => [
      balance.token,
      valuationPx(balance, directory, ctxs, valuation),
    ]);
  });
  const key = directory as unknown as SpotTokenDirectory<never, never>;
  let bySlice = heldMarkPxLookups.get(key);
  if (bySlice === undefined) {
    bySlice = new WeakMap();
    heldMarkPxLookups.set(key, bySlice);
  }
  const cached = bySlice.get(marks);
  if (cached !== undefined) return cached;
  const byToken = new Map<number, string | null>();
  for (let index = 0; index < marks.length; index += 2) {
    byToken.set(marks[index] as number, marks[index + 1] as string | null);
  }
  const lookup: BalanceMarkPxLookup = (balance) => byToken.get(balance.token) ?? null;
  bySlice.set(marks, lookup);
  return lookup;
}

/** 单行直报价：USDC 自身恒为 `"1"`；无 USDC 直报价市场或缺帧交 `null`。 */
function directMarkPx(
  balance: SpotBalance,
  directory: ReturnType<typeof useSpotTokenDirectory>,
  ctxs: CtxFrame,
): string | null {
  if (balance.coin === "USDC") return "1";
  const market = directory.usdcMarketFor(balance.token);
  if (market === undefined) return null;
  return ctxs.get(market.wsCoin)?.markPx ?? null;
}

/** 单行估值价：直报价原值优先（保持 wire 精度）；否则估值器一跳折算；缺价 `null`。 */
function valuationPx(
  balance: SpotBalance,
  directory: ReturnType<typeof useSpotTokenDirectory>,
  ctxs: CtxFrame,
  valuation: SpotUsdcValuation,
): string | null {
  const direct = directMarkPx(balance, directory, ctxs);
  if (direct !== null) return direct;
  return valuation.markFor(balance.token)?.toFixed() ?? null;
}
