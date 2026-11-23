/**
 * Vault Account State / 账户活动（`@sigla/vaults` 读模型）→ 账户活动表的读模型与行（SIGLA-989 / SIGLA-1049）。
 * web vault 详情表与 mobile vault 账户卡共用这一份映射（落在 portfolio 而非 vaults：portfolio 已依赖 vaults，
 * 反向会成环；行投影本就归 portfolio）。
 *
 * 只做形状映射，不做任何金融派生：
 * - 持仓：净额 / Entry / Margin / Funding / 强平价全由 vaults 的投影算好，这里装成 perps `Position`；
 *   Position Value / PNL / ROE 由消费方按实时 mark 经 perps `positionMarginView`（内部 `MarginService`）重算（`Σszi × (mark − Entry)`、
 *   `|Σszi| × Entry / leverage`，与官方合并行同式，见 SIGLA-990 FINDINGS）。
 * - 挂单 / 订单历史 / 成交 / 资金费 / TWAP：vaults 已把 Parent Vault 各地址记录合并、按时间倒序；经 perps 的
 *   DTO 工厂转成读模型（TP/SL 腿分类、TWAP 均价等口径归 perps），再经本包的行投影拿到与交易页同口径的行身份。
 *   vault 读只收 perp 记录，spot / outcome 两侧恒空。资金费每腿一行不轧差，行身份带来源地址
 *   （同币同刻两个 component 各一条）。
 */
import BigNumber from "bignumber.js";

import type { PerpMarket, VisiblePosition } from "@sigla/perps";
import {
  AccountSummary,
  fillFromUserFill,
  fundingEventFromDto,
  historicalOrderFromEntry,
  orderFromOpenOrder,
  Position,
  projectVisiblePositions,
  twapOrderFromActive,
  twapOrderFromHistoryEntry,
} from "@sigla/perps/server";
import { spotTokenDisplayName, type Address, type Network } from "@sigla/shared-kernel";
import { SpotBalance } from "@sigla/spot/server";
import type {
  VaultAccountState,
  VaultActiveTwap,
  VaultFill,
  VaultFunding,
  VaultHistoricalOrder,
  VaultOpenOrder,
  VaultTwapHistoryEntry,
} from "@sigla/vaults";

import {
  projectFillRows,
  projectHistoricalOrderRows,
  projectOpenOrderRows,
  projectSourcedFundingRows,
  type AccountActivityMarketMaps,
  type AccountFillRow,
  type AccountFundingRow,
  type AccountHistoricalOrderRow,
  type AccountOpenOrderRow,
} from "./accountActivityRows";
import type { TwapActivitySource } from "./accountTwapActivityRows";

const ZERO = new BigNumber(0);

function perpOnlyMaps(perpByCoin: ReadonlyMap<string, PerpMarket>): AccountActivityMarketMaps {
  return { perpByCoin, spotByCoin: new Map(), outcomeByCoin: new Map() };
}

/** vault 账户的 `AccountSummary`（保证金视图算 ROE / 名义价值要的账户上下文），持仓装成 perps `Position`。 */
export function vaultAccountSummary(
  vaultAddress: Address,
  state: VaultAccountState,
): AccountSummary {
  const positions = state.positions.map(
    (row) =>
      new Position({
        coin: row.coin,
        signedSize: row.signedSize,
        entryPrice: row.entryPrice,
        leverage: row.leverage,
        marginMode: row.marginMode,
        liquidationPrice: row.liquidationPrice,
        marginUsed: row.margin,
        cumFunding: row.cumFunding,
      }),
  );
  const { perpBalance } = state;
  return new AccountSummary({
    address: vaultAddress,
    accountValue: perpBalance?.total ?? ZERO,
    totalMarginUsed: perpBalance?.marginUsed ?? ZERO,
    withdrawable: perpBalance?.available ?? ZERO,
    positions,
  });
}

/**
 * 持仓行：vaults 已按快照仓位价值降序（官方缺省），交给 Side / Market 筛选投影（行身份、filtered-empty
 * 判据与其它表同源）。市场目录里查不到的币种没有格式化精度，整行不出——与账户活动持仓表同口径。
 * vault 读只有主 DEX 账户状态：持仓即主 DEX 一个切片。
 */
export function vaultVisiblePositions(
  account: AccountSummary,
  perpByCoin: ReadonlyMap<string, PerpMarket>,
): ReadonlyArray<VisiblePosition> {
  return projectVisiblePositions([{ dex: "", account }], perpByCoin);
}

/**
 * Balances：vault 的 spot 余额装成 spot `SpotBalance`（vault 不走 Portfolio Margin，PM 字段恒缺）；
 * `network` 只用于派生 Spot Token Display Name（ADR-0167）。
 */
export function vaultSpotBalances(state: VaultAccountState, network: Network): SpotBalance[] {
  return state.spotBalances.map(
    (row) =>
      new SpotBalance({
        coin: row.coin,
        token: row.token,
        displayName: spotTokenDisplayName(network, row.token, row.coin),
        total: row.total.toFixed(),
        hold: row.hold.toFixed(),
        entryNtl: row.entryNtl.toFixed(),
      }),
  );
}

export function vaultOpenOrderRows(
  orders: readonly VaultOpenOrder[],
  perpByCoin: ReadonlyMap<string, PerpMarket>,
): ReadonlyArray<AccountOpenOrderRow> {
  return projectOpenOrderRows(orders.map(orderFromOpenOrder), [], [], perpOnlyMaps(perpByCoin));
}

export function vaultFillRows(
  fills: readonly VaultFill[],
  perpByCoin: ReadonlyMap<string, PerpMarket>,
): ReadonlyArray<AccountFillRow> {
  return projectFillRows(fills.map(fillFromUserFill), [], [], perpOnlyMaps(perpByCoin));
}

export function vaultFundingRows(
  fundings: readonly VaultFunding[],
  perpByCoin: ReadonlyMap<string, PerpMarket>,
): ReadonlyArray<AccountFundingRow> {
  return projectSourcedFundingRows(
    fundings.map((funding) => ({ source: funding.address, event: fundingEventFromDto(funding) })),
    perpByCoin,
  );
}

export function vaultHistoricalOrderRows(
  orders: readonly VaultHistoricalOrder[],
  perpByCoin: ReadonlyMap<string, PerpMarket>,
): ReadonlyArray<AccountHistoricalOrderRow> {
  return projectHistoricalOrderRows(
    orders.map(historicalOrderFromEntry),
    [],
    [],
    perpOnlyMaps(perpByCoin),
  );
}

export interface VaultTwapRecords {
  readonly active: readonly VaultActiveTwap[];
  readonly history: readonly VaultTwapHistoryEntry[];
  readonly sliceFills: readonly VaultFill[];
}

/** TWAP 三子表的 perps 读模型（母单 / 历史 / 切片成交）。 */
export function vaultTwapSource(records: VaultTwapRecords): TwapActivitySource {
  return {
    active: records.active.map(twapOrderFromActive),
    history: records.history.map(twapOrderFromHistoryEntry),
    fills: records.sliceFills.map(fillFromUserFill),
  };
}

export interface VaultAccountActivityInput {
  /** vault 地址；非法地址（静态兜底 detail）为 `undefined`，此时无持仓 / 账户摘要。 */
  readonly vaultAddress: Address | undefined;
  readonly state: VaultAccountState | undefined;
  readonly openOrders: readonly VaultOpenOrder[];
  readonly orderHistory: readonly VaultHistoricalOrder[];
  readonly tradeHistory: readonly VaultFill[];
  readonly fundingHistory: readonly VaultFunding[];
  readonly twap: VaultTwapRecords;
  /** perp 市场目录（行按 coin join，目录里查不到的币种整行不出）。 */
  readonly perpByCoin: ReadonlyMap<string, PerpMarket>;
  /** 只用于派生 Spot Token Display Name（ADR-0167）。 */
  readonly network: Network;
}

export interface VaultAccountActivityData {
  /** vault 账户的 `AccountSummary`（`MarginService` 算 ROE / 名义价值要的账户上下文）。 */
  readonly summary: AccountSummary | undefined;
  /** 持仓（主 DEX 一个切片，vaults 已按快照仓位价值降序）。 */
  readonly positions: ReadonlyArray<VisiblePosition>;
  readonly spotBalances: ReadonlyArray<SpotBalance>;
  readonly openOrders: ReadonlyArray<AccountOpenOrderRow>;
  readonly fills: ReadonlyArray<AccountFillRow>;
  readonly fundings: ReadonlyArray<AccountFundingRow>;
  readonly historicalOrders: ReadonlyArray<AccountHistoricalOrderRow>;
  /** TWAP 三子表的 perps 读模型（vault 读只收 perp 记录，spot 两侧恒空）。 */
  readonly twap: TwapActivitySource;
}

/** vault 读模型 → 与交易页同口径的账户活动行 / 持仓 / 余额 / TWAP 读模型（web 详情表与 mobile 账户卡共用）。 */
export function projectVaultAccountActivity(
  input: VaultAccountActivityInput,
): VaultAccountActivityData {
  const { vaultAddress, state, perpByCoin } = input;
  const summary = state && vaultAddress ? vaultAccountSummary(vaultAddress, state) : undefined;
  return {
    summary,
    positions: summary ? vaultVisiblePositions(summary, perpByCoin) : [],
    spotBalances: state ? vaultSpotBalances(state, input.network) : [],
    openOrders: vaultOpenOrderRows(input.openOrders, perpByCoin),
    fills: vaultFillRows(input.tradeHistory, perpByCoin),
    fundings: vaultFundingRows(input.fundingHistory, perpByCoin),
    historicalOrders: vaultHistoricalOrderRows(input.orderHistory, perpByCoin),
    twap: vaultTwapSource(input.twap),
  };
}
