/**
 * commentFormat — Discussion 块的**纯格式化**（票 14 / PRD R-E）。
 *
 * ⚠️ **名字比内容窄**：Top Holders 面接上后（ADR-0065 A-20），身份那半（`profileDisplayText` /
 * `avatarColorClass` / `avatarInitial`）与份额格式化被两个 tab 共用，本文件实际是「Discussion 块的
 * 格式化」而不只是 comments 的。**不改名**是 A-20 的 R-D6 显式指定的落点（「复用 `commentFormat.ts`
 * 的 `avatarColorClass` / `avatarInitial`」）——重命名要动四个消费点换一个纯命名收益，不在本轮射程。
 *
 * 领域侧只给判别式（`ProfileDisplayName` 四档、`CommentContent` 四档）与 BigNumber 份额，
 * **最终展示串是壳的活**（ADR-0088 / 票 06 D6）：截地址是格式化、`Anon` 是文案（Lingui，故不在本文件）。
 *
 * 时间与数字一律走 `Intl` / BigNumber 的格式化能力，**不进 catalog**——同 `windowRangeLabel` 的口径。
 *
 * 另收本面的两个**展示决策**（同 `predictionFormat` 的分工：纯格式化 + 布局决策留壳）：排序菜单的
 * 展示序、以及把 Radix 的裸 `string` 收窄回封闭枚举的守卫。
 */
import BigNumber from "bignumber.js";

import type { CommentSort, ProfileDisplayName } from "@sigla/prediction";
import { priceToCents } from "@sigla/prediction/shell";
import { formatOfficialQuote, formatPercent, withThousands } from "@sigla/shared-kernel";

import { outcomeColorClass } from "../../outcomePalette";

/**
 * 排序菜单的**展示序**（稿 `PD_SORTS`：Newest / Most liked / Oldest）——与 domain 的
 * `COMMENT_SORTS` **刻意分开**：那份是「有哪几档」的成员清单（守卫与端点白名单认它），
 * 菜单里先印哪一条是**布局决策**，归壳。
 *
 * 🔴 配 parity 单测当闸：domain 加一档而这里忘了排，单测即红——否则新档会**静默消失在菜单里**。
 */
export const SORT_MENU_ORDER: readonly CommentSort[] = ["newest", "most-liked", "oldest"];

/** 把 Radix 的裸 `string` 收窄回我们的封闭枚举（`.` 门只出值清单，两个 `is*` 守卫在 server 门）。 */
export function isCommentEnumMember<T extends string>(
  members: readonly T[],
  value: string,
): value is T {
  return (members as readonly string[]).includes(value);
}

/** djb2 —— 稿里那份（`pdHash`）逐字同款：同一个作者恒得同一档色。 */
function hashString(value: string): number {
  let hash = 5381;
  for (const char of value) hash = (hash * 33 + char.charCodeAt(0)) >>> 0;
  return hash;
}

/**
 * 头像底色 class：**由最终显示串派生**（不是地址——显示名回落到哪一档，颜色就跟到哪一档）。
 *
 * 🔴 走既有的分类色 token 板（`outcomePalette` 的 `--chart-1..5`），**不抄稿里那 8 个写死 hex**——
 * 同 ADR-0061 与 `outcomePalette` 自己的口径（「稿的 `PRED_PALETTE` 是 8 个硬编码色值，按 ADR-0061
 * 走 token 而非像素」）。撞色概率随档数从 8 降到 5 变高，但头像色只是「同一个人恒同色」的线索、
 * 不承载语义 ⇒ 撞了无后果；真要更多档按那份注释的口径补 token，不是退回写死 hex。
 */
export function avatarColorClass(display: string): string {
  return outcomeColorClass(hashString(display));
}

/** 头像里那个字母：`0x…` 取地址首字符（跳过 `0x`），否则取首字符。 */
export function avatarInitial(display: string): string {
  const source = display.startsWith("0x") ? display.slice(2) : display;
  return (source[0] ?? "?").toUpperCase();
}

/**
 * 地址展示形态 `0x7a3f…e21c`（稿口径）。**不小写化**——地址在 domain 就是原样存的
 * （比较才 `sameAddress`），展示层再动一次大小写等于第二份口径。
 */
export function truncateAddress(address: string): string {
  if (address.length <= 11) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/**
 * 四档判别式 → **最终展示串**：handle / pseudonym 原样、address 截、anon 出文案。
 *
 * 判别式是**共享**的（ADR-0065 A-20.3：comments 与 holders 各观测到一半上游占位形态），展示串
 * 因此也只该有一份——两个面各拼一次必漂（截几位、`Anon` 大小写都是口径）。
 *
 * `anonLabel` 走参数而不在本文件调 Lingui：本文件是纯格式化，文案由调用方从 `useLingui` 取。
 */
export function profileDisplayText(name: ProfileDisplayName, anonLabel: string): string {
  switch (name.kind) {
    case "handle":
    case "pseudonym":
      return name.value;
    case "address":
      return truncateAddress(name.value);
    case "anon":
      return anonLabel;
  }
}

/**
 * `Intl.RelativeTimeFormat` 的构造是**贵**的（要开 ICU 数据），而列表每分钟整屏重算一次相对时间
 * ⇒ 一行一个实例等于每分钟造几十个。缓存一份：locale 取 `undefined`（浏览器 locale），运行期不变。
 */
let cachedRelativeTimeFormat: Intl.RelativeTimeFormat | null = null;

function relativeTimeFormat(): Intl.RelativeTimeFormat {
  cachedRelativeTimeFormat ??= new Intl.RelativeTimeFormat(undefined, {
    numeric: "auto",
    style: "narrow",
  });
  return cachedRelativeTimeFormat;
}

const SECOND_MS = 1_000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/**
 * 相对时间 `5m ago` / `3h ago` / `2d ago` / `now`。
 *
 * 走 `Intl.RelativeTimeFormat` 而不是自己拼「数字 + 单位 + ago」：单位词与词序是 per-locale 的，
 * 自己拼必然在某个 locale 上拼错，且拼出来的串还得进 catalog（时间不是文案）。
 *
 * 时间取 `nowMs` **参数**、不在函数里读时钟：render 期读 `Date.now()` 会让组件掉出 React Compiler
 * 的自动记忆化，且用例没法造确定性断言。
 */
export function formatCommentAge(createdAtIso: string, nowMs: number): string {
  const createdMs = Date.parse(createdAtIso);
  // 时间戳不可解析（上游脏数据）→ 退回 `now`，**不渲 `NaNm ago`**。
  return formatRelativeAge(createdMs, nowMs);
}

function formatRelativeAge(createdMs: number, nowMs: number): string {
  const format = relativeTimeFormat();
  if (!Number.isFinite(createdMs)) return format.format(0, "second");

  const elapsed = Math.max(0, nowMs - createdMs);
  if (elapsed < MINUTE_MS) return format.format(0, "second");
  if (elapsed < HOUR_MS) return format.format(-Math.floor(elapsed / MINUTE_MS), "minute");
  if (elapsed < DAY_MS) return format.format(-Math.floor(elapsed / HOUR_MS), "hour");
  return format.format(-Math.floor(elapsed / DAY_MS), "day");
}

/** event trade 的 Unix 秒 → 相对时间；时间不是金融值，单位换算后复用同一套 ICU 口径。 */
export function formatActivityAge(timestamp: BigNumber, nowMs: number): string {
  const createdMs = timestamp.times(SECOND_MS).toNumber();
  return formatRelativeAge(createdMs, nowMs);
}

/** Activity 行份额：只格式化数值；`shares` 单位在 JSX 里走 Lingui。 */
export function formatActivityShares(shares: BigNumber): string {
  // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding -- 份额（shares）数量不是 quote 金额；原 toFormat 按 ADR-0168 改走 toFixed + withThousands
  return withThousands(shares.toFixed(2));
}

/** 成交价以 cents 展示，只留必要小数。 */
export function formatActivityPrice(price: BigNumber): string {
  return `${withThousands(priceToCents(price).toFixed())}¢`;
}

/** Activity 行的成交名义金额。入参已由 entity 派生，壳只格式化。 */
export function formatActivityUsd(amount: BigNumber): string {
  return `$${formatOfficialQuote(amount)}`;
}

/** 持仓徽章上的份额 `2,370`（**向下取整**：印出来的数不该大于他真正持有的）。 */
export function formatBadgeShares(shares: BigNumber): string {
  // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding, quote-format-gate/no-bare-rounding-mode -- 份额（shares）数量不是 quote 金额，方向是份额语义（见函数注释）；原 toFormat 按 ADR-0168 改走 toFixed + withThousands
  return withThousands(shares.toFixed(0, BigNumber.ROUND_DOWN));
}

/**
 * 持仓榜一行的份额 `147` / `1,062,124`：**千分位 + 取整 + 不缩写**（PRD R-D3，照官网实测
 * `146.607058 → 147`、`1,062,124` 原样印）。
 *
 * 🔴 舍入是 `ROUND_HALF_UP`，与上面徽章那份的 `ROUND_DOWN` **刻意不同**：徽章是「他至少持有这么多」
 * 的身份线索（宁可少印），榜单印的是这一行的份额本身，四舍五入才是官网口径。
 * `minBalance=1` 保证不会舍出一个 `0`。
 */
export function formatHolderShares(shares: BigNumber): string {
  // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding, quote-format-gate/no-bare-rounding-mode -- 份额（shares）数量不是 quote 金额，方向是份额语义（见函数注释）；原 toFormat 按 ADR-0168 改走 toFixed + withThousands
  return withThousands(shares.toFixed(0, BigNumber.ROUND_HALF_UP));
}

const COUNT_THOUSAND = 1_000;

/** tab 徽章上的评论数 `847` / `2.2k`（稿口径）。 */
export function formatCommentCount(count: number): string {
  if (count < COUNT_THOUSAND) return String(count);
  // 无量纲计数走 `formatPercent`（无量纲出口，HALF_UP——ADR-0132 决策 5）。
  return `${withThousands(formatPercent(count / COUNT_THOUSAND, 1))}k`;
}
