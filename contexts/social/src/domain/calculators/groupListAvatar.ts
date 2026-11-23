// 会话列表群行的头像（SIGLA-2332，设计稿 `web-sidebar` / `mobile-bot` 的群条目）：自动群（token / outcome）=
// 币种 / outcome 图标 + 官方角标，自建群 = 人群图标；上传过群图标的优先用图标。两壳只照它选渲染件。
import type { GroupHeadView } from "../value-objects/groupInboxProtocol";

/** 市场图标的协议身份：壳按当前网络拼 asset-branding 身份去取 logo。 */
export type GroupAvatarLogo =
  | { readonly kind: "perp"; readonly coin: string }
  | { readonly kind: "spot"; readonly tokenId: string };

export type GroupListAvatar =
  /** 上传过的群图标（相对 API origin 的读路径）。 */
  | { readonly kind: "icon"; readonly iconUrl: string }
  /**
   * 自动群：有 logo 身份就画 logo，取不到（或 outcome 问题群）回落成 `label` 首字母的币种圆。
   * `label` = perp 币符号（不带 dex 前缀，壳拿它对品牌色）；spot / 没有 logo 的用群名。
   */
  | { readonly kind: "market"; readonly logo: GroupAvatarLogo | null; readonly label: string }
  /** outcome 问题 / 独立群（SIGLA-2319，SIGLA-2315 第 1 批裁决）：图表方块，没有币种图标可取。 */
  | { readonly kind: "outcome" }
  /** 自建群 / 群头没到 / 旧服务端：人群图标。 */
  | { readonly kind: "people" };

export interface GroupListAvatarView {
  readonly avatar: GroupListAvatar;
  /** 官方角标（ADR-0278 §2：自动群默认挂，非锚独立群不挂）。 */
  readonly official: boolean;
}

/** 群键 → 市场图标身份：`asset:<sym>` / `asset:hip3:<dex>:<sym>` 走 perp，`asset:spot:<tokenId>` 走 spot，recurring outcome 用标的币。 */
function logoOfGroupKey(groupKey: string): GroupAvatarLogo | null {
  if (groupKey.startsWith("asset:spot:")) {
    const tokenId = groupKey.slice("asset:spot:".length);
    return tokenId === "" ? null : { kind: "spot", tokenId };
  }
  if (groupKey.startsWith("asset:hip3:")) {
    const [dex, ...rest] = groupKey.slice("asset:hip3:".length).split(":");
    const symbol = rest.join(":");
    return dex === undefined || dex === "" || symbol === ""
      ? null
      : { kind: "perp", coin: `${dex}:${symbol}` };
  }
  if (groupKey.startsWith("asset:")) {
    const symbol = groupKey.slice("asset:".length);
    return symbol === "" ? null : { kind: "perp", coin: symbol };
  }
  // outcome:recurring:<class>:<underlying>:<period> → 标的币的图标；question / standalone 没有图标。
  if (groupKey.startsWith("outcome:recurring:")) {
    const underlying = groupKey.slice("outcome:recurring:".length).split(":")[1];
    return underlying === undefined || underlying === ""
      ? null
      : { kind: "perp", coin: underlying };
  }
  return null;
}

/**
 * 群行头像。`source` = 群头（已加入的群）或邀请快照（只有图标）；缺省 / 旧服务端缺字段 → 人群图标。
 */
export function groupListAvatarOf(
  source: Pick<GroupHeadView, "groupKey" | "official" | "iconUrl"> | null | undefined,
  name: string,
): GroupListAvatarView {
  const official = source?.official === true;
  const iconUrl = source?.iconUrl ?? null;
  if (iconUrl !== null) return { avatar: { kind: "icon", iconUrl }, official };
  const groupKey = source?.groupKey ?? null;
  if (groupKey === null) return { avatar: { kind: "people" }, official };
  const logo = logoOfGroupKey(groupKey);
  if (logo === null && groupKey.startsWith("outcome:"))
    return { avatar: { kind: "outcome" }, official };
  return { avatar: { kind: "market", logo, label: marketLabelOf(logo, name) }, official };
}

/** 币种圆的标签：perp 取币符号（不带 dex 前缀），其余用群名。 */
function marketLabelOf(logo: GroupAvatarLogo | null, name: string): string {
  return logo?.kind === "perp" ? (logo.coin.split(":").pop() ?? name) : name;
}

/**
 * 按市场键画的群头像（虚群整页面板 SIGLA-2335；嵌入预览 / 我的市场 SIGLA-2319）：`perp:<coin>` / `spot:<tokenId>`
 * 取币种图标，outcome 画图表方块。整页面板只画币种圆、不挂官方角标（`official` 缺省 false）；嵌入预览与目录按响应的
 * `official` 挂角标。
 */
export function marketGroupAvatarOf(
  market: string,
  name: string,
  official = false,
): GroupListAvatarView {
  if (market.startsWith("outcome:")) return { avatar: { kind: "outcome" }, official };
  const logo: GroupAvatarLogo | null = market.startsWith("perp:")
    ? { kind: "perp", coin: market.slice("perp:".length) }
    : market.startsWith("spot:")
      ? { kind: "spot", tokenId: market.slice("spot:".length) }
      : null;
  return { avatar: { kind: "market", logo, label: marketLabelOf(logo, name) }, official };
}
