/**
 * TWAP 三子表（Active / History / Fill History）的行投影：perps 读模型（`TwapOrder` / `Fill`）→ 带筛选身份的
 * 展示行。纯函数，两条读路共用——自己账户（`usePortfolioTwapActivity`，HL 用户级 TWAP channel）与只读的
 * vault 视角（`@sigla/vaults` 已把 Parent Vault 各地址记录合并好，经 `vaultTwapSource` 转成读模型后喂进来）。
 *
 * 母单的品类判定与 spot 市场 join 在 `resolveTwapRowMarket`（spot 母单拿 canonical 名与精度，`PURR/USDC`
 * 而非 `@107`）。Fill History 的 spot 子单仍 join 不上（perps `Fill` 不带 `feeToken`，拼不出精确的 spot
 * 成交行），由投影整条丢掉。
 */
import type { Fill, PerpMarket, TwapOrder } from "@sigla/perps";
import { formatDateTime } from "@sigla/shared-kernel";
import type { SpotMarket } from "@sigla/spot";

import type {
  PortfolioTwapFillActivityRow,
  PortfolioTwapHistoryActivityRow,
} from "../PortfolioActivityData";
import {
  formatMaybePrice,
  formatMaybeSizeValue,
  formatTwapRuntimeHms,
} from "../portfolioActivityFormat";
import { presentAccountFillRow } from "./accountActivityPresentation";
import type { AccountActivityRowIdentity } from "./accountActivityProjection";
import { projectFillRows, type AccountActivityMarketMaps } from "./accountActivityRows";
import { resolveTwapRowMarket, type TwapMarketMaps } from "./accountTwapRows";

/**
 * Active 卡展示 + 切市场需要的已解析市场，按品类判别（SIGLA-1222）：perp 分支供 Terminate 复用，
 * spot 分支展示专用（Terminate 走 `twapTerminateActions` 按 coin 自行反查 spot 市场，不读这个字段）。
 */
type PortfolioTwapActiveMarket =
  | { readonly kind: "perp"; readonly market: PerpMarket | undefined }
  | { readonly kind: "spot"; readonly market: SpotMarket | undefined };

/** Active 子表行：原始母单 + 已解析市场（判别联合，覆盖 perp / spot）+ 筛选身份。 */
export interface PortfolioTwapActiveRow extends AccountActivityRowIdentity {
  readonly id: string;
  readonly twap: TwapOrder;
  readonly market: PortfolioTwapActiveMarket;
}

function buildTwapActive(
  rows: ReadonlyArray<TwapOrder>,
  maps: TwapMarketMaps,
): ReadonlyArray<PortfolioTwapActiveRow> {
  return rows.map((twap) => {
    const { identity, perpMarket, spotMarket } = resolveTwapRowMarket(twap, maps);
    const market: PortfolioTwapActiveMarket =
      identity.type === "spot"
        ? { kind: "spot", market: spotMarket }
        : { kind: "perp", market: perpMarket };
    return {
      ...identity,
      market,
      id:
        twap.twapId === undefined ? `${twap.coin}-${String(twap.startTime)}` : String(twap.twapId),
      twap,
    };
  });
}

function buildTwapHistory(
  rows: ReadonlyArray<TwapOrder>,
  maps: TwapMarketMaps,
  locale: string,
  limit: number | undefined,
): ReadonlyArray<PortfolioTwapHistoryActivityRow> {
  return rows.slice(0, limit).map((twap, index) => {
    const { identity, format, sizeUnit } = resolveTwapRowMarket(twap, maps);
    const averagePrice = twap.averagePrice;
    return {
      ...identity,
      // twapHistory 每条是一次状态事件：同一母单可在同一秒内连发两条（testnet 实测 17838 的
      // waitingForTrigger → activated 同为 1789614639s），故 status 进 id，否则行 key 撞车。
      id: `twap-hist-${String(twap.twapId ?? index)}-${String(twap.createdTime ?? twap.startTime)}-${twap.status}`,
      coin: sizeUnit,
      market: identity.marketLabel,
      direction: twap.isBuy ? "Long" : "Short",
      directionSide: twap.isBuy ? "long" : "short",
      totalSizeValue: formatMaybeSizeValue(format, twap.size),
      executedSizeValue: twap.hasExecution ? formatMaybeSizeValue(format, twap.executedSize) : null,
      averagePriceValue: averagePrice ? formatMaybePrice(format, averagePrice) : null,
      totalRuntime: formatTwapRuntimeHms(twap.totalMinutes),
      triggerPriceValue: twap.triggerPrice ? formatMaybePrice(format, twap.triggerPrice) : null,
      maxMinPriceValue: twap.stopPrice ? formatMaybePrice(format, twap.stopPrice) : null,
      randomize: twap.randomize ? "Yes" : "No",
      reduceOnly: twap.reduceOnly ? "Yes" : "No",
      status: twap.status,
      time: formatDateTime(twap.createdTime ?? twap.startTime, locale),
    };
  });
}

function buildTwapFills(
  fills: ReadonlyArray<Fill>,
  markets: ReadonlyMap<string, PerpMarket>,
  locale: string,
  limit: number | undefined,
): ReadonlyArray<PortfolioTwapFillActivityRow> {
  // 子单成交与 Trade History 同一 published row，故走同一条账户活动行 → 展示投影的路，
  // 不在这里另写一套格式化（两套必然漂移）。join 不上市场的成交由投影整条丢掉。
  // 逐条投影而不是整批：`projectFillRows` 会按成交时间倒排，而 TWAP 子单表照来源顺序展示，
  // 整批过一遍等于顺手改了这张表的排序。
  // 截断放在 join **之后**：先截再 join 的话，join 不上市场的行（例如 HIP-3 子单混进来，
  // 而 `usePerpMarkets` 只发主 DEX）会把截断额度白占掉，表悄悄变短。
  const maps: AccountActivityMarketMaps = {
    perpByCoin: markets,
    spotByCoin: new Map(),
    outcomeByCoin: new Map(),
  };
  return fills
    .flatMap((fill) =>
      projectFillRows([fill], [], [], maps).map((row) => ({
        ...presentAccountFillRow(row, locale),
        type: row.type,
        side: row.side,
        marketKey: row.marketKey,
        marketLabel: row.marketLabel,
        marketFilterLabel: row.marketFilterLabel,
      })),
    )
    .slice(0, limit);
}

export interface TwapActivitySource {
  readonly active: ReadonlyArray<TwapOrder>;
  readonly history: ReadonlyArray<TwapOrder>;
  readonly fills: ReadonlyArray<Fill>;
}

export interface TwapActivityRows {
  readonly active: ReadonlyArray<PortfolioTwapActiveRow>;
  readonly history: ReadonlyArray<PortfolioTwapHistoryActivityRow>;
  readonly fills: ReadonlyArray<PortfolioTwapFillActivityRow>;
}

/**
 * 三子表行投影。`limit` 只截 History / Fill History（Active 是运行中母单，无窗口）；省略即不截断。
 */
export function projectTwapActivityRows(
  source: TwapActivitySource,
  maps: TwapMarketMaps,
  locale: string,
  options: { readonly limit?: number } = {},
): TwapActivityRows {
  return {
    active: buildTwapActive(source.active, maps),
    history: buildTwapHistory(source.history, maps, locale, options.limit),
    fills: buildTwapFills(source.fills, maps.perpByCoin, locale, options.limit),
  };
}
