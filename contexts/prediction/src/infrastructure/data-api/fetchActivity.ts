/**
 * fetchActivity — 拉取一个 `PredictionAccount` 的活动流**一页**（Data API `GET /activity`）。
 *
 * 🔴 **源用 `/activity` 而非 `/trades`**（ADR-0065 Addendum 6 I-8）：后者 `takerOnly` **默认 true**，
 * 会**静默隐藏用户自己的 maker 成交**，且没有 `SPLIT`/`MERGE`/`REDEEM`。
 * ——同 `fetchPositions` 的 `sizeThreshold`：又一个「默认值替用户做减法」的陷阱。
 *
 * **与 `fetchPositions` 的分页策略刻意不同**：History **天然无界**（实测某 whale 2000 行仅覆盖
 * **~2.4 小时**）⇒ 不能「续拉至不满」（那等于要拉完一个无底洞），改为**按页取 + Load more**，
 * 由用户决定拉多深。这不是不一致，是两个面的**基数差了几个数量级**。
 */
import type { PredictionActivity } from "../../domain/entities/PredictionActivity";
import { dataApiClient } from "./dataApiClient";
import type { DataApiActivityDto } from "./dataApiDto";
import { mapActivity } from "./mapActivity";

/** 每页行数（官方上限 100）。 */
export const ACTIVITY_PAGE_LIMIT = 100;

export interface FetchActivityOptions {
  readonly account: string;
  /** 从第几行起（Load more 递增）。 */
  readonly offset: number;
  readonly signal?: AbortSignal;
}

export interface ActivityPage {
  /** 本页可显示的活动（已剔除 `DEPOSIT`/`WITHDRAWAL`、已丢弃不可映射行）。 */
  readonly activities: readonly PredictionActivity[];
  /**
   * 服务端**原始**返回行数（过滤前）。
   *
   * 🔴 分页判据**必须**用这个数，**不能**用 `activities.length`：客户端过滤会让一页 100 行缩水，
   * 若拿缩水后的长度判「不满 = 到底」，则**一页里恰好过滤掉几行就会让 Load more 提前消失**
   * ——用户的历史被静默截断（同 `fetchPositions` 的那条判据，换了个马甲）。
   */
  readonly rawCount: number;
}

/**
 * 返回一页活动（**不含** `DEPOSIT`/`WITHDRAWAL`——见 `EXCLUDED_TYPES`），按时间倒序（官方默认）。
 *
 * 收**全部其余 type**：这些是用户真金白银发生过的事，**我们没有资格替他隐藏**。
 * 未取样 / 未来新增的 type 由 `PredictionActivity.shape` 的兜底形态接住，不在此处过滤。
 */
export async function fetchActivity(options: FetchActivityOptions): Promise<ActivityPage> {
  const { account, offset, signal } = options;

  const dtos = await dataApiClient
    .get("activity", {
      searchParams: { user: account, limit: ACTIVITY_PAGE_LIMIT, offset },
      ...(signal ? { signal } : {}),
    })
    .json<readonly DataApiActivityDto[]>();

  const activities: PredictionActivity[] = [];
  for (const dto of dtos) {
    const mapped = mapActivity(dto);
    if (mapped && !isExcluded(mapped.type)) activities.push(mapped);
  }
  return { activities, rawCount: dtos.length };
}

/**
 * `DEPOSIT` / `WITHDRAWAL` **不属本 tab**——它们本是已砍的 Transfers tab 的内容
 * （CONTEXT.md §Phase-2c）。
 *
 * ✅ **「出真 deposit wallet 后复验」已做**（2026-07-17，票 03）：拿三个**真的** deposit wallet 复扫，
 * 仍是 **0 命中**——含 `0x7f25d6b5…`，它**刚收过一笔真钱 bridge 充值**（2.2 pUSD，findings §9）
 * 却是 **0 行活动**。⇒ **bridge 充值根本不产生 `DEPOSIT` 活动行**，「只对 deposit-wallet 流记账」
 * 这个假说就此**被证伪**。这个过滤是空操作，留着只因语义上它们属于另一个面。
 *
 * 顺带实测到一个**未取样过的新 type：`YIELD`**（legacy UUPS 钱包上 7 行）——它没被过滤，由
 * `PredictionActivity.shape` 的兜底形态接住并正常渲染，正如设计所愿。
 */
const EXCLUDED_TYPES: ReadonlySet<string> = new Set(["DEPOSIT", "WITHDRAWAL"]);

function isExcluded(type: string): boolean {
  return EXCLUDED_TYPES.has(type);
}
