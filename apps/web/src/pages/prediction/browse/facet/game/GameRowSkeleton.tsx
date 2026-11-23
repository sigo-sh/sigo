import type { ReactElement } from "react";

import { cn } from "@sigla/uikit";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

import { useGameOddsTierLabels } from "../../../gameOddsCopy";
import { GAME_ODDS_COLUMNS, GAME_ODDS_GRID_SHELL, GAME_ODDS_HEADER_CELL } from "./gameOddsColumns";
import {
  GAME_ROW_GROUP_HEADER,
  GAME_ROW_GROUP_TITLE,
  GAME_ROW_LEFT_COLUMN,
  GAME_ROW_LINE_HEIGHT,
  GAME_ROW_META,
  GAME_ROW_SHELL,
  GAME_ROW_TEAM_LINE,
} from "./gameRowShell";

/**
 * 骨架行数（票 11）——**恒 6 条**：一屏能装下的量级，不随上一次的结果走（那会把「上次看到几行」
 * 当成这次的预告，切 facet 时反而更跳）。
 */
const SKELETON_ROW_COUNT = 6;

/**
 * 组头那条灰条——**刻意 `h-3`（≤ 13.5px 字号的 ascent）**：它裹在与真组头同字号的 `<span>` 里，
 * 行盒因此由字体 strut 而不是灰条撑起 ⇒ 骨架组头与真组头同高，第一行的 y 才对得上。
 */
const HEADER_BAR = "inline-block h-3 w-[104px]";

/** 一队一行：队标圆盘 + 队名条（外壳与真行的 `TeamLine` 同一份 ⇒ 高度同步）。 */
function GameRowSkeletonTeamLine(): ReactElement {
  return (
    <div className={GAME_ROW_TEAM_LINE}>
      {/* 队标 28（同 `TeamLogo` 的 `size-7`） */}
      <Skeleton className="size-7 shrink-0 rounded-full" />
      <Skeleton className="h-3.5 w-[96px]" />
    </div>
  );
}

/** 一行的骨架：meta 行一条灰条 + 左两队块 + 右赔率栅格（每列两格），**几何与真行共用常量**。 */
function GameRowSkeletonRow(): ReactElement {
  return (
    <div className={GAME_ROW_SHELL} data-testid="game-row-skeleton-row">
      <div className={GAME_ROW_META}>
        <Skeleton className="h-3 w-[132px]" />
      </div>
      <div className="flex items-stretch gap-3.5">
        <div className={cn("flex flex-col justify-between gap-2", GAME_ROW_LEFT_COLUMN)}>
          <GameRowSkeletonTeamLine />
          <GameRowSkeletonTeamLine />
        </div>
        <div className={GAME_ODDS_GRID_SHELL}>
          {GAME_ODDS_COLUMNS.map((column) => (
            <div
              key={column.key}
              className={cn(
                "flex min-w-0 basis-0 flex-col justify-between gap-2",
                column.grow,
                // 窄屏丢列照同一份名册（票 10）——骨架与真行一起退，落地时列数不变
                column.drop,
              )}
            >
              <Skeleton className={cn(GAME_ROW_LINE_HEIGHT, "rounded-container")} />
              <Skeleton className={cn(GAME_ROW_LINE_HEIGHT, "rounded-container")} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * GameRowSkeleton —— 行式赛事面的**首次加载态**（票 11）：6 条与真行同形同高的骨架行，取代此前那颗
 * 居中 `LogoLoading`。
 *
 * 🔴 **只在行式面**（`GameSurface`）——其余 8 个 facet 面照旧转圈，本票不动它们。
 *
 * 🔴 **三档表头印真字、组头只印灰条**：表头文案跨项目恒定（是 chrome 不是数据），先印出来能让用户
 * 在数据落地前就读懂这一栏的结构；组头标题是**数据派生的**（联赛名 / 日期）⇒ 只画灰条，造个假名
 * 等于在加载态撒谎，落地那一刻还得换字。件数同理，整个不印。
 *
 * 🔴 **testid 与真行/真组头刻意不同**（`game-row-skeleton*`）：确定性层 e2e 大量用
 * `waitFor(game-row-card)` 当「数据到了」的信号，骨架一旦复用那个 testid，整组用例会被骨架骗过
 * = 假绿。组件测锁住这一条。
 *
 * ⚠️ 「加载完不跳」只做到**两向盘那一档的行几何恒定**（外壳常量与真行共用 ⇒ 行高相同、第一行落在
 * 同一处）。三处已知取舍——都源自**骨架先于数据存在、判不出这一档长什么样**，⛔ 不承诺逐像素：
 * - **三向盘（足球）真行更高**：ML 列三格、格高压到 30 ⇒ 比赛体 106 而不是 76；
 * - **某档 0 条 game 行**时骨架整个换成 `Futures & props` 方卡网格；
 * - **组头缺标题**（联赛缺文案 / 缺日期）时真组头只剩 11.5px 的件数 span，比骨架矮一点点。
 */
export function GameRowSkeleton(): ReactElement {
  const labels = useGameOddsTierLabels();
  return (
    <section className="flex flex-col gap-2" data-testid="game-row-skeleton">
      {/* 组头：外壳 / 左块 / 列名排版全部与 `GameRowSection` 共用常量 ⇒ 两边同高是结构保证 */}
      <div className={GAME_ROW_GROUP_HEADER}>
        <div className={cn("flex items-baseline gap-2", GAME_ROW_LEFT_COLUMN)}>
          <span aria-hidden className={GAME_ROW_GROUP_TITLE}>
            <Skeleton className={HEADER_BAR} />
          </span>
        </div>
        <div className={GAME_ODDS_GRID_SHELL}>
          {GAME_ODDS_COLUMNS.map((column) => (
            <span
              key={column.key}
              className={cn(
                GAME_ODDS_HEADER_CELL,
                "text-muted-foreground",
                column.grow,
                column.drop,
              )}
            >
              {labels[column.key]}
            </span>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        {Array.from({ length: SKELETON_ROW_COUNT }, (_, index) => (
          <GameRowSkeletonRow key={index} />
        ))}
      </div>
    </section>
  );
}
