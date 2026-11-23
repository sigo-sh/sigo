/**
 * server-gate-probe —— **只** import context `/server` 门的最小 Worker（SIGLA-1651）。
 *
 * 不部署。存在只为把 `/server` 门的两条承诺变成 CI 断言：
 * - bundle 闸（`gateBundle.test.ts`）：照 Worker 的打包条件打本文件，产物不含 react / zustand；
 * - workerd 里的门公式对账（`gateProbe.integration.test.ts`）：三道门构造 repository、读 HL mainnet
 *   形状的响应，算出的强平距离 / 保证金率 / funding 年化与各 context 单测夹具逐字相等。
 *
 * 拼装形状照 SIGLA-1649 账户总览 / 行情总览（现 `hl__get_account` / `hl__get_markets`）的读取清单；真实的
 * 跨 context 拼装归 `contexts/bot` application，这里只验门发布的公式能在 Worker 里同口径跑通。
 */
import { OutcomeInfoRepository, projectOutcomeGroupMarkets } from "@sigla/outcome/server";
import {
  calcLiquidationDistance,
  hourlyFundingRate,
  periodFundingRate,
  PerpsInfoRepository,
} from "@sigla/perps/server";
import {
  buildAccountModeSummary,
  buildTradePortfolioValue,
  marginRatioFromAccountModeSummary,
  PortfolioInfoRepository,
  type AccountModeSummaryMode,
} from "@sigla/portfolio/server";
import {
  createInfoClient,
  isValidAddress,
  NetworkConfig,
  type Address,
} from "@sigla/shared-kernel/server";
import { SpotAccountRepository, SpotAccountState, SpotUsdcMarketIndex } from "@sigla/spot/server";

type InfoClient = ReturnType<typeof createInfoClient>;

/** HL 主 DEX 每小时结算 funding（https://hyperliquid.gitbook.io/hyperliquid-docs/trading/funding）。 */
const HL_MAIN_DEX_FUNDING_INTERVAL_HOURS = 1;

export interface GateProbeReport {
  /** coin → funding 年化（小数比率，4 位）。 */
  readonly fundingApr: Readonly<Record<string, string>>;
  /** 持仓 coin → 强平距离（小数比率）；`null` = HL 未给强平价或缺 mark。 */
  readonly liqDistance: Readonly<Record<string, string | null>>;
  /** 账户卡口径保证金率：manual 取 crossMarginRatio，portfolio margin 取 portfolioMarginRatio。 */
  readonly marginRatio: string | null;
  /** `portfolio` 读到的区间（day / week / month …）。 */
  readonly portfolioRanges: ReadonlyArray<string>;
}

/** 固定读 mainnet（SIGLA-1649：研究 / 告警与 App 当前网络解耦）。 */
export function createMainnetInfoClient(): InfoClient {
  const network = new NetworkConfig(null);
  network.lockNetwork("mainnet");
  return createInfoClient(network);
}

export async function readGateProbe(
  info: InfoClient,
  user: Address,
  mode: AccountModeSummaryMode,
): Promise<GateProbeReport> {
  const perps = new PerpsInfoRepository(info);
  const [ctxs, account, spotFields, history] = await Promise.all([
    perps.getAllAssetCtxs(),
    perps.getMainDexAccount(user),
    new SpotAccountRepository(info).getSpotAccountState(user),
    new PortfolioInfoRepository(info).getPortfolioHistory(user),
  ]);

  const fundingApr: Record<string, string> = {};
  for (const [coin, ctx] of ctxs) {
    fundingApr[coin] = periodFundingRate(
      hourlyFundingRate(ctx.funding, HL_MAIN_DEX_FUNDING_INTERVAL_HOURS),
      "year",
    ).toFixed(4);
  }

  const liqDistance: Record<string, string | null> = {};
  for (const position of account.summary.positions) {
    const markPx = ctxs.get(position.coin)?.markPx;
    const distance =
      markPx === undefined
        ? undefined
        : calcLiquidationDistance({ markPx, liquidationPx: position.liquidationPrice });
    liqDistance[position.coin] = distance?.toFixed() ?? null;
  }

  // 只估 USDC：主 DEX 抵押恒 USDC，探针不读 spot meta 拓扑（真实拓扑归 contexts/bot）。
  const valuation = new SpotUsdcMarketIndex([]).valuationWith(() => undefined);
  const spot = new SpotAccountState(spotFields, "mainnet");
  const summary = buildAccountModeSummary(
    mode,
    buildTradePortfolioValue({ balances: spot.balances, valuation, outcomeMarks: [] }),
    { dexes: [account.risk], valuation, collateralBalances: spot.balances },
    {
      portfolioMarginRatio: spot.portfolioMarginRatio,
      usdcToken: spot.usdcToken,
      portfolioBorrowRatios: spot.portfolioBorrowRatios,
    },
  );
  const marginRatio = marginRatioFromAccountModeSummary(summary);

  return {
    fundingApr,
    liqDistance,
    marginRatio: marginRatio?.toFixed() ?? null,
    portfolioRanges: history.map((snapshot) => snapshot.range),
  };
}

/** outcome 门（SIGLA-2298）：在架可交易 outcome 的群聊市场名单，与群聊绑定解析同一条读法。 */
export async function readOutcomeGroupMarketCount(info: InfoClient): Promise<number> {
  const meta = await new OutcomeInfoRepository(info).getOutcomeMetaDto();
  return projectOutcomeGroupMarkets(meta).length;
}

export default {
  async fetch(request: Request): Promise<Response> {
    const user = new URL(request.url).searchParams.get("user") ?? "";
    if (!isValidAddress(user)) return Response.json({ error: "invalid user" }, { status: 400 });
    const report = await readGateProbe(createMainnetInfoClient(), user, "disabled");
    return Response.json(report);
  },
};
