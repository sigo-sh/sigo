/**
 * gameRowShell —— 行式赛事卡的**外壳几何常量**：真行（`GameRowCard`）、组头（`GameRowSection`）与
 * 加载骨架（`GameRowSkeleton`）共用这一份。
 *
 * 🔴 抽出来的唯一理由是**「骨架行高 = 真行高」必须是结构保证而不是两处凑巧写了同一串**（票 11）：
 * 骨架照抄一遍类串的话，下一次改稿高只会改到其中一处，而「加载完不跳」正是那一处漂了就失效的性质。
 * 同 `card/predictionCardShell` 的先例。
 */

/** 一行的外壳（定内边距 12 + 两块间 gap 8 + 圆角）——**行高由它 + 内容高度定死**。 */
export const GAME_ROW_SHELL = "bg-card flex flex-col gap-2 rounded-container p-3";

/**
 * meta 行（开赛时间 / 联赛 / 成交量 / 收藏星）。
 *
 * ⚠️ `min-h` 是 **26 不是稿上那个 22**：收藏星**恒渲**，而 uikit 的 `size="icon-sm"` = `size-6.5` = 26
 * ⇒ 真行的 meta 行实高恒 26，22 那个数从来没生效过。把实高写进常量是为了让**骨架照吃同一个高**
 * （骨架没有星，`min-h` 是它唯一的高度来源）——不写进来的话，骨架会矮 4px 而没有任何红灯。
 */
export const GAME_ROW_META =
  "text-muted-foreground flex min-h-[26px] items-center gap-2 text-label font-medium";

/** 左块（两队 / 组头标题）的宽度约束——与右侧赔率栅格的 `basis` 一起决定两栏怎么分。 */
export const GAME_ROW_LEFT_COLUMN = "min-w-[168px] flex-1";

/** 队名行的高（稿 `rowH` 34）——两向盘里队伍行与赔率格逐行对齐靠这个数。 */
export const GAME_ROW_LINE_HEIGHT = "h-[34px]";

/** 一队一行的外壳（队标 + 队名 + 战绩 + 比分）——高度即 `GAME_ROW_LINE_HEIGHT`。 */
export const GAME_ROW_TEAM_LINE = `flex items-center gap-2 ${GAME_ROW_LINE_HEIGHT}`;

/**
 * 组头那一行的外壳（左块 + 三档列名同排）。⚠️ 与 `GAME_ROW_SHELL` **不共用内边距**：组头没有卡面，
 * 只靠 `px-3` 与卡内文字对齐。
 */
export const GAME_ROW_GROUP_HEADER = "flex items-center gap-3.5 px-3";

/**
 * 组头左块的标题字号——**骨架那条灰条也裹在同字号的 `<span>` 里**：行盒由字体 strut 撑起 ⇒ 两边组头
 * 同高，第一行的 y 才对得上。
 * ⚠️ 组头缺标题时（联赛缺文案 / 缺日期）真组头只剩 11.5px 的件数 span，会比骨架矮一点点——那一档
 * 「不跳」退化成「几乎不跳」，与 0 条 game 行那一档同属已知取舍。
 */
export const GAME_ROW_GROUP_TITLE = "text-body font-bold";
