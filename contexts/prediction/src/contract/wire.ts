import { z } from "zod";

// 浏览线格式（BFF → 壳）：Gamma event 的裁剪子集。客户端再经 ACL（`mapGammaEvent`）复原成领域态。
// 响应宽进（ADR-0319 §4）：`z.object`，未知字段剥掉不拒；可选字段一律 `exactOptional`（缺省 = 不下发，不是 `undefined`）。
// 🔴 服务端出口按本 schema 剥字段：线格式新增字段要先加在这里，否则被静默裁掉。

const numberOrString = z.union([z.number(), z.string()]);

/** market 级线格式（只下发壳读的字段；`competitive` / `volumeNum` / `liquidityNum` 只给 `sportsMarketType` 非空的赛盘）。 */
export const marketWireSchema = z.object({
  id: z.string(),
  conditionId: z.exactOptional(z.string()),
  groupItemTitle: z.exactOptional(z.string().nullable()),
  /** stringified-JSON 数组（Polymarket quirk）：`'["Yes", "No"]'`。 */
  outcomes: z.exactOptional(z.string().nullable()),
  clobTokenIds: z.exactOptional(z.string().nullable()),
  outcomePrices: z.exactOptional(z.string().nullable()),
  closed: z.exactOptional(z.boolean()),
  active: z.exactOptional(z.boolean()),
  sportsMarketType: z.exactOptional(z.string().nullable()),
  line: z.exactOptional(numberOrString.nullable()),
  competitive: z.exactOptional(numberOrString.nullable()),
  volumeNum: z.exactOptional(numberOrString.nullable()),
  liquidityNum: z.exactOptional(numberOrString.nullable()),
  /** Sigla 自加（非上游）：英文基线 `outcomes`，locale 无关的判别式靠它（SIGLA-564）。 */
  canonicalOutcomes: z.exactOptional(z.string().nullable()),
});

export const teamWireSchema = z.object({
  name: z.exactOptional(z.string().nullable()),
  alias: z.exactOptional(z.string().nullable()),
  logo: z.exactOptional(z.string().nullable()),
  color: z.exactOptional(z.string().nullable()),
  record: z.exactOptional(z.string().nullable()),
});

/** 网格事件的线格式。 */
export const eventWireSchema = z.object({
  id: z.string(),
  slug: z.string(),
  title: z.exactOptional(z.string()),
  image: z.exactOptional(z.string().nullable()),
  icon: z.exactOptional(z.string().nullable()),
  endDate: z.exactOptional(z.string().nullable()),
  volume: z.exactOptional(numberOrString.nullable()),
  volume24hr: z.exactOptional(numberOrString.nullable()),
  liquidity: z.exactOptional(numberOrString.nullable()),
  negRisk: z.exactOptional(z.boolean()),
  closed: z.exactOptional(z.boolean()),
  new: z.exactOptional(z.boolean()),
  createdAt: z.exactOptional(z.string().nullable()),
  seriesSlug: z.exactOptional(z.string().nullable()),
  live: z.exactOptional(z.boolean()),
  ended: z.exactOptional(z.boolean()),
  startTime: z.exactOptional(z.string().nullable()),
  teams: z.exactOptional(z.array(teamWireSchema)),
  score: z.exactOptional(z.string().nullable()),
  period: z.exactOptional(z.string().nullable()),
  tags: z.exactOptional(z.array(z.object({ slug: z.string() }))),
  markets: z.exactOptional(z.array(marketWireSchema)),
});

/** 搜索结果多带 event 评论数（结果行展示用）。 */
export const searchEventWireSchema = eventWireSchema.extend({
  commentCount: z.exactOptional(z.number().nullable()),
});

/** 事件分类面（= domain 的 `EVENT_CATEGORY_KEYS`；两边同值由 `contract/categoryKeys.conformance.test.ts` 守）。 */
export const EVENT_CATEGORY_WIRE_KEYS = [
  "politics",
  "crypto",
  "economics",
  "finance",
  "tech",
  "sports",
  "esports",
  "culture",
  "iran",
  "geopolitics",
  "weather",
] as const;
const surfaceWire = z.enum(EVENT_CATEGORY_WIRE_KEYS);

/** Hot topics 榜一行（ADR-0086 D6）：金额走 string，壳侧 `safeBN`。 */
export const hotTopicWireSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("category"),
    surface: surfaceWire,
    volume24hr: z.string(),
    eventCount: z.number(),
  }),
  z.object({
    kind: z.literal("facet"),
    surface: surfaceWire,
    facet: z.string(),
    volume24hr: z.string(),
    eventCount: z.number(),
  }),
]);

const commentMediaWireSchema = z.object({
  url: z.string(),
  altText: z.exactOptional(z.string().nullable()),
});
const commentPositionWireSchema = z.object({ tokenId: z.string(), positionSize: z.string() });
const commentProfileWireSchema = z.object({
  name: z.exactOptional(z.string().nullable()),
  pseudonym: z.exactOptional(z.string().nullable()),
  displayUsernamePublic: z.exactOptional(z.boolean().nullable()),
  proxyWallet: z.exactOptional(z.string().nullable()),
  profileImage: z.exactOptional(z.string().nullable()),
  positions: z.exactOptional(z.array(commentPositionWireSchema).nullable()),
});

/** 评论线格式（裁完之后的；上游 `reactions[]` 已去重成 `likeCount`，ADR-0088 D4）。 */
export const commentWireSchema = z.object({
  id: z.string(),
  parentCommentID: z.exactOptional(z.string().nullable()),
  createdAt: z.string(),
  body: z.exactOptional(z.string().nullable()),
  media: z.exactOptional(z.array(commentMediaWireSchema).nullable()),
  likeCount: z.number(),
  profile: z.exactOptional(commentProfileWireSchema.nullable()),
});

/** Instance strip 的一个兄弟窗（B5 四字段）。 */
export const windowInstanceWireSchema = z.object({
  slug: z.string(),
  endMs: z.number(),
  outcome: z.enum(["up", "down"]).nullable(),
  closed: z.boolean(),
});
