// bot 头像（Sigla Design `MobileBotAvatar`，canvas 1792992298-ec44）：交易主题形状 × 色板颜色，两者都是封闭集合。
// 库里只存两个名字；路径几何与色值是渲染细节，归 mobile 壳的 `BotAvatar`（稿源 tooling/design-canvas gen_kit.py 的
// `BOT_SHAPES` / `BOT_COLORS`）。DDL 的 CHECK 与这里逐一对应（schemaV4）。
//
// 零运行时依赖：本文件经 `.` 门进 mobile（新建弹层的随机初值与选择器读这里）。

/** 15 种形状，顺序 = 新建弹层 5×3 网格的顺序；全部跟随色板。 */
export const BOT_AVATAR_SHAPES = [
  "coin",
  "candles",
  "bull",
  "bear",
  "diamond",
  "rocket",
  "bolt",
  "shield",
  "bell",
  "hourglass",
  "pie",
  "trend",
  "whale",
  "goldbar",
  "coins",
] as const;
export type BotAvatarShape = (typeof BOT_AVATAR_SHAPES)[number];

/** 12 色色板（Tailwind 500 档，色相铺满）；顺序 = 新建弹层色点 2×6 网格的顺序（暖 → 冷 → 中性）。 */
export const BOT_AVATAR_COLORS = [
  "red",
  "orange",
  "amber",
  "green",
  "teal",
  "cyan",
  "blue",
  "indigo",
  "violet",
  "fuchsia",
  "pink",
  "slate",
] as const;
export type BotAvatarColor = (typeof BOT_AVATAR_COLORS)[number];

export interface BotAvatar {
  readonly shape: BotAvatarShape;
  readonly color: BotAvatarColor;
}

/** 存量行（v4 之前建的自建 bot）的缺省头像，与 DDL DEFAULT 一致。 */
export const DEFAULT_BOT_AVATAR: BotAvatar = { shape: "coin", color: "blue" };

function pick<T>(items: readonly T[], random: () => number): T {
  // random() ∈ [0, 1)；夹一下防注入的替身回 1
  return items[Math.min(items.length - 1, Math.trunc(random() * items.length))] as T;
}

/** 新建 bot 的随机初值：15 形状 × 色板，免得列表里一排同样的头像。 */
export function randomBotAvatar(random: () => number = Math.random): BotAvatar {
  return { shape: pick(BOT_AVATAR_SHAPES, random), color: pick(BOT_AVATAR_COLORS, random) };
}
