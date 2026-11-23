// 公开群发现的展示派生（SIGLA-2319，设计稿 `*-group-directory*` / `web-command-groups` / `mobile-search-groups` /
// `web-market-chat` / `MobileMarketGroupCard`）：群目录分区、目录 / 搜索行的头像与活跃度、嵌入预览的消息行。
// 两壳只照它选渲染件，不在壳里排序 / 去重 / 判折叠。
import type {
  GroupDirectoryResponse,
  GroupDiscoveryEntry,
  MarketGroupPreviewMessage,
  MarketGroupSummary,
} from "../value-objects/groupProtocol";
import {
  groupListAvatarOf,
  marketGroupAvatarOf,
  type GroupListAvatarView,
} from "./groupListAvatar";

/** 目录 / 搜索行头像：自动群按群键画币种 / outcome 图标 + 官方角标，运营官方群 = 人群图标 + 角标，自建群 = 人群图标。 */
export function groupDiscoveryAvatarOf(entry: GroupDiscoveryEntry): GroupListAvatarView {
  return groupListAvatarOf(
    { groupKey: entry.groupKey ?? null, official: entry.official, iconUrl: null },
    entry.name,
  );
}

/** `Official` 字样只给运营建的官方群（自建群挂 official）；自动群靠头像角标标识。 */
export function groupDiscoveryOfficialChip(entry: GroupDiscoveryEntry): boolean {
  return entry.official && entry.origin === "user";
}

/**
 * 目录行的 `Joined`：服务端按 D1 成员投影标的 `joined`，或本人收件箱里已有这个群（投影节流写回期间
 * 两边会短暂不一致，收件箱是客户端的成员态权威，ADR-0284 §1）。
 */
export function groupDiscoveryJoined(
  entry: GroupDiscoveryEntry,
  inboxGroupIds: ReadonlySet<string>,
): boolean {
  return entry.joined || inboxGroupIds.has(entry.groupId);
}

/** 「我的市场」行头像：按市场键画，挂响应里的官方角标。 */
export function marketGroupSummaryAvatarOf(summary: MarketGroupSummary): GroupListAvatarView {
  return marketGroupAvatarOf(summary.market, summary.name ?? summary.market, summary.official);
}

/** 搜索行右侧的活跃度：近 24 小时有消息给条数，没有就给最后活跃时间（`Active 3d ago`）。 */
export type GroupDiscoveryActivity =
  | { readonly kind: "messages24h"; readonly count: number }
  | { readonly kind: "lastActive"; readonly at: string };

export function groupDiscoveryActivityOf(entry: GroupDiscoveryEntry): GroupDiscoveryActivity {
  return entry.messages24h > 0
    ? { kind: "messages24h", count: entry.messages24h }
    : { kind: "lastActive", at: entry.lastActiveAt };
}

export interface GroupDirectoryView {
  /** 我的市场：按在线数降序，虚群垫底；没有群（`none`）的市场不出。 */
  readonly myMarkets: readonly MarketGroupSummary[];
  readonly official: readonly GroupDiscoveryEntry[];
  /** 热门市场：去掉已在「我的市场」里出现的群。 */
  readonly hot: readonly GroupDiscoveryEntry[];
  readonly community: readonly GroupDiscoveryEntry[];
  /**
   * 整页空态（`No groups to show yet.`）：目录已读到、四个分区全空，且「我的市场」也确定为空——
   * 没有任何自选 / 持仓，或批量接口已回、这些市场都没有群。批量接口还没回时不出整页空态。
   */
  readonly empty: boolean;
}

function myMarketsOrder(summaries: readonly MarketGroupSummary[]): readonly MarketGroupSummary[] {
  return summaries
    .filter((summary) => summary.state !== "none")
    .map((summary, index) => ({ summary, index }))
    .sort((left, right) => {
      const leftVirtual = left.summary.state === "virtual" ? 1 : 0;
      const rightVirtual = right.summary.state === "virtual" ? 1 : 0;
      if (leftVirtual !== rightVirtual) return leftVirtual - rightVirtual;
      const online = right.summary.onlineCount - left.summary.onlineCount;
      return online !== 0 ? online : left.index - right.index;
    })
    .map(({ summary }) => summary);
}

/**
 * 群目录四分区（ADR-0284 §5）。`myMarkets` = 本人自选 + 持仓的市场键（未登录只有本机自选），
 * `summaries` = 它们的批量市场群结果，`directory` = 服务端三区（读到前为 null）。空分区由壳整段不画。
 */
export function groupDirectoryViewOf(input: {
  readonly myMarkets: readonly string[];
  readonly summaries: readonly MarketGroupSummary[];
  readonly directory: GroupDirectoryResponse | null;
}): GroupDirectoryView {
  const myMarkets = myMarketsOrder(input.summaries);
  const mine = new Set(
    myMarkets.flatMap((summary) => (summary.groupId === null ? [] : [summary.groupId])),
  );
  const official = input.directory?.official ?? [];
  const hot = (input.directory?.hot ?? []).filter((entry) => !mine.has(entry.groupId));
  const community = input.directory?.community ?? [];
  // 批量接口按请求顺序逐个回（ADR-0284 §5）：条数对上 = 已回。
  const myMarketsSettled = input.summaries.length >= input.myMarkets.length;
  const empty =
    input.directory !== null &&
    myMarketsSettled &&
    myMarkets.length === 0 &&
    official.length === 0 &&
    hot.length === 0 &&
    community.length === 0;
  return { myMarkets, official, hot, community, empty };
}

/** 嵌入预览的一条消息：我屏蔽的人折叠（ADR-0281 §7，可点开），纯图片只给 `Photo` 占位。 */
export interface MarketGroupPreviewRow {
  readonly seq: number;
  readonly senderId: string;
  readonly role: MarketGroupPreviewMessage["role"];
  readonly at: string;
  readonly blocked: boolean;
  readonly content: { readonly kind: "text"; readonly body: string } | { readonly kind: "photo" };
}

export function marketGroupPreviewRowsOf(
  messages: readonly MarketGroupPreviewMessage[] | undefined,
  blockedIds: ReadonlySet<string>,
): readonly MarketGroupPreviewRow[] {
  return (messages ?? []).map((message) => ({
    seq: message.seq,
    senderId: message.senderId,
    role: message.role,
    at: message.at,
    blocked: blockedIds.has(message.senderId),
    // 纯图片消息正文为 null 且带 hasImage；没有正文也没有图片的（卡片等）给空正文，不冒充图片。
    content:
      message.body !== null
        ? { kind: "text", body: message.body }
        : message.hasImage
          ? { kind: "photo" }
          : { kind: "text", body: "" },
  }));
}
