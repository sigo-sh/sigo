/**
 * PredictionHolder — 持仓榜的一行（ADR-0065 A-20 · PRD R-C1 / R-C2 / R-D2）。
 *
 * 上游 `/holders` 一行只给「谁 + 多少份额」，**没有任何金额字段**（无 `avgPrice` / PnL / 持仓额）
 * ⇒ 读模型只持 `shares`，印 $ 要 shares × 秒级价，与 120s 快照的刷新节奏错配（A-20.7）。
 *
 * 展示名走**共享判别式** `resolveProfileDisplayName`（ADR-0065 A-20.3）——同一个上游 profile 系统被
 * comments 与 holders 各观测到一半占位形态，两处各留一份必然漂移。最终展示串（截地址 / `Anon` 文案）
 * 仍归壳。
 *
 * React-free（domain 铁律）；份额全程 BigNumber（金融算术硬规则——份额也算）。
 */
import type BigNumber from "bignumber.js";

import type { HoldersColumnRef, HoldersColumnsRef } from "../calculators/market/holdersColumns";
import {
  resolveProfileDisplayName,
  type ProfileDisplayName,
  type ProfileIdentityFields,
} from "../value-objects/profileDisplayName";

/**
 * 一发拉多少（`limit` 是**每组**条数 ⇒ 两组各 50）。
 *
 * 50 = 官网客户端硬上限，我们**一发就拉全**（ADR-0065 A-20.6，本轮推翻原「照稿 8 行」）：上游 `limit`
 * 硬顶 500（官方 OpenAPI 的 `maximum: 20` 是错的），且该端点**无 `offset` 语义** ⇒ 任何「翻页」在
 * 我们这儿都只能是假的。字节代价可忽略：`limit=8` 1.5 KB gzip → `limit=50` 6.5 KB gzip（同 market 实测）。
 */
export const HOLDER_FETCH_LIMIT = 50;

/**
 * 折叠态每列印多少（面板级单颗 `Show more` 一点展到各自尽头）。
 *
 * 🔴 **拆成两个数 = 原来那道红灯没了**：`limit` 与渲染行数同源时，「拉 8 印 10」这种漂移会立刻红。
 * 替代闸是 `PredictionHolder.test.ts` 里那条 `HOLDER_ROWS_COLLAPSED <= HOLDER_FETCH_LIMIT`——印得比
 * 拉得多，多出来的行永远拿不到数据。
 */
export const HOLDER_ROWS_COLLAPSED = 10;

/** 一行的**原料**（线格式的裁剩子集，缺省一律 null/false 由 ACL 边界归一）。 */
export interface PredictionHolderFields extends ProfileIdentityFields {
  readonly avatarUrl: string | null;
  readonly shares: BigNumber;
}

export interface PredictionHolder {
  /** **原样、不小写化**（同 `CommentAuthor` 的既有口径：地址原样存，比较时才 `sameAddress`）。 */
  readonly proxyWallet: string;
  readonly displayName: ProfileDisplayName;
  /** `profileImage` 空串已在 ACL 归一成 `null`（实测 80% 为空 ⇒ 兜底是常态，不是异常）。 */
  readonly avatarUrl: string | null;
  /** 持有份额（shares）。**不是金额**——上游零金额字段。 */
  readonly shares: BigNumber;
}

/** `/holders` 响应里的一个组 = 一个 outcome token 的榜。**组数不恒为 2、组序不可依赖**。 */
export interface PredictionHolderGroup {
  /** 线格式的 `group.token` = clobTokenId。定侧**只认它**。 */
  readonly tokenId: string;
  /** 组内已按份额严格降序（服务端保证）⇒ 客户端**不重排**。 */
  readonly holders: readonly PredictionHolder[];
}

/** 装好人的一列：列锚 + 该侧的榜。 */
export interface HolderColumn extends HoldersColumnRef {
  readonly holders: readonly PredictionHolder[];
}

export function projectPredictionHolder(fields: PredictionHolderFields): PredictionHolder {
  return {
    // 实测 721/721 行都有 `proxyWallet`；缺了也只是展示名落 `anon` 档，不该丢整行。
    proxyWallet: fields.proxyWallet ?? "",
    displayName: resolveProfileDisplayName(fields),
    avatarUrl: fields.avatarUrl,
    shares: fields.shares,
  };
}

/**
 * 组 → 两列（**domain 纯函数，hook 只调用不算**——派生别在组件/hook 里裸算）。
 *
 * 🔴 **定侧只用 `group.token` 对 `columns[].tokenId` 匹配，匹配不上的组丢弃**；禁位置假设、禁
 * `outcomeIndex`。实测多 market 请求时组顺序**既不按 market 交错、也不按请求序**（先全部 outcome0
 * 组再全部 outcome1 组，且每一半内部还是乱的）⇒ 任何位置假设都会静默错位到别的盘上。
 *
 * 三种空形态一视同仁落到「该列 `holders: []`」：顶层 `null`（ACL 已归一成 `[]`）· 某组被整个省略
 * （上游**从不**下发 `holders: []`）· 只剩 1 组（结算后赢家赎回衰减，updown 常态）。
 */
export function projectHolderColumns(
  groups: readonly PredictionHolderGroup[],
  ref: HoldersColumnsRef,
): readonly [HolderColumn, HolderColumn] {
  const holdersByTokenId = new Map(groups.map((group) => [group.tokenId, group.holders]));
  const fill = (column: HoldersColumnRef): HolderColumn => ({
    ...column,
    // 保序：服务端组内已严格降序，客户端再排一次只会有第二份口径。
    holders: holdersByTokenId.get(column.tokenId) ?? [],
  });
  return [fill(ref.columns[0]), fill(ref.columns[1])];
}
