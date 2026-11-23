// 搜索空态的推荐交易员（SIGLA-2105 / ADR-0251）：复用搜索票的 Leaderboard 缓存，取 30D 窗口，
// 筛掉账户价值 < 10,000 USDC 与 ROI ≤ 0，按 PnL 排前 N；同等 PnL 下公开交易表现的 Sigla 用户靠前并叠身份。
// 隐私过滤只走 users 的地址批量反查（discoverable = 0 整行不出）；金额比较全程 BigNumber（ADR-0083 缓存公开快照，不造权威源）。
import type { LeaderboardRow } from "@sigla/leaderboard/server";
import { safeBN } from "@sigla/shared-kernel/server";
import type {
  TraderAddressLookup,
  TraderRecommendationRow,
  TraderSearchUser,
} from "@sigla/users/server";

/** 推荐条数（稿：Top traders · 30D 三行；接口给前 10 供后续复用）。 */
export const TRADER_RECOMMENDATION_LIMIT = 10;
/** 账户价值门槛（USDC）；可调常量，改这里即改产品口径。 */
export const TRADER_RECOMMENDATION_MIN_ACCOUNT_VALUE = "10000";
/** ROI 门槛：严格大于 0 才进推荐。 */
export const TRADER_RECOMMENDATION_MIN_ROI = "0";
/**
 * 身份反查的候选窗口：先按 PnL 取前 N（含边界同 PnL 的并列行）再查 D1，
 * 避免为整张榜单（几千行）逐地址反查。窗口外的行即使有 Sigla 身份也进不了前 10。
 */
export const TRADER_RECOMMENDATION_CANDIDATE_LIMIT = 100;

export interface TraderRecommendationDeps {
  readLeaderboard(): Promise<readonly LeaderboardRow[] | null>;
  lookupAddresses(addresses: readonly string[]): Promise<TraderAddressLookup>;
}

export interface TraderRecommendationResult {
  readonly items: readonly TraderRecommendationRow[];
}

export async function recommendTraders(
  deps: TraderRecommendationDeps,
): Promise<TraderRecommendationResult> {
  const rows = await deps.readLeaderboard();
  // 榜单读失败时给空列表：搜索空态少一块，不阻断搜索本身。
  if (rows === null) return { items: [] };

  const minAccountValue = safeBN(TRADER_RECOMMENDATION_MIN_ACCOUNT_VALUE);
  const minRoi = safeBN(TRADER_RECOMMENDATION_MIN_ROI);
  const eligible = rows.filter(
    (row) => row.accountValue.gte(minAccountValue) && row.performances.month.roi.gt(minRoi),
  );
  const byPnl = [...eligible].sort(compareByPnl);
  const candidates = takeThroughPnlTies(byPnl, TRADER_RECOMMENDATION_CANDIDATE_LIMIT);
  const lookup = await deps.lookupAddresses(candidates.map((row) => row.address));

  const visible = candidates.filter((row) => !lookup.hidden.has(row.address.toLowerCase()));
  const ranked = [...visible].sort((left, right) => compareRanked(left, right, lookup.users));
  return {
    items: ranked.slice(0, TRADER_RECOMMENDATION_LIMIT).map((row) => rowFor(row, lookup.users)),
  };
}

/** PnL 降序；同 PnL 按 ROI 降序、榜单原始名次升序，保证结果稳定。 */
function compareByPnl(left: LeaderboardRow, right: LeaderboardRow): number {
  return (
    right.performances.month.pnl.comparedTo(left.performances.month.pnl) ||
    right.performances.month.roi.comparedTo(left.performances.month.roi) ||
    left.sourceIndex - right.sourceIndex
  );
}

/** 同等 PnL 下公开交易表现的 Sigla 用户靠前；其余沿用 `compareByPnl`。 */
function compareRanked(
  left: LeaderboardRow,
  right: LeaderboardRow,
  users: ReadonlyMap<string, TraderSearchUser>,
): number {
  return (
    right.performances.month.pnl.comparedTo(left.performances.month.pnl) ||
    Number(users.has(right.address.toLowerCase())) -
      Number(users.has(left.address.toLowerCase())) ||
    right.performances.month.roi.comparedTo(left.performances.month.roi) ||
    left.sourceIndex - right.sourceIndex
  );
}

/** 取前 `limit` 行，并把与第 `limit` 行 PnL 相同的并列行一起带上（身份优先只在同 PnL 时生效）。 */
function takeThroughPnlTies(
  rows: readonly LeaderboardRow[],
  limit: number,
): readonly LeaderboardRow[] {
  if (rows.length <= limit) return rows;
  const cutoff = rows[limit - 1]!.performances.month.pnl;
  let end = limit;
  while (end < rows.length && rows[end]!.performances.month.pnl.isEqualTo(cutoff)) end += 1;
  return rows.slice(0, end);
}

function rowFor(
  row: LeaderboardRow,
  users: ReadonlyMap<string, TraderSearchUser>,
): TraderRecommendationRow {
  const address = row.address.toLowerCase();
  return {
    address,
    user: users.get(address) ?? null,
    leaderboardName: row.displayName,
    monthPnl: row.performances.month.pnl.toFixed(),
    monthRoi: row.performances.month.roi.toFixed(),
  };
}
