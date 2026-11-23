import type { ReactElement, ReactNode } from "react";
import { Plural } from "@lingui/react/macro";

import { cn } from "@sigla/uikit";

import { useGameOddsTierLabels } from "../../../gameOddsCopy";
import {
  GAME_ODDS_COLUMNS,
  GAME_ODDS_GRID_SHELL,
  GAME_ODDS_HEADER_CELL,
  type GameOddsColumnKey,
} from "./gameOddsColumns";
import { GAME_ROW_GROUP_HEADER, GAME_ROW_GROUP_TITLE, GAME_ROW_LEFT_COLUMN } from "./gameRowShell";

interface GameRowSectionProps {
  /** 组头标题（联赛显示名 / 日期串）；**缺文案或缺日期时省略**——不回落成裸 slug 或假日期。 */
  readonly title: string | undefined;
  /** 本组件数（组头副标印的就是它）。 */
  readonly count: number;
  /**
   * **整组都缺**的档（PRD D2 修订①）：该列表头置灰、**列仍在、列宽不变**。
   * 判据在 `resolveDimmedOddsColumns`（壳），组从数据派生 ⇒ 这里只负责渲。
   */
  readonly dimmedColumns?: readonly GameOddsColumnKey[];
  /** 本组的行。 */
  readonly children: ReactNode;
}

/**
 * GameRowSection —— 行式赛事区的**一个分组**：组头（标题 + 件数 + 三档列名）+ 该组的行（PRD D1/F3）。
 *
 * 组头与行体**共用同一份赔率栅格几何**（`GAME_ODDS_GRID_SHELL` + `GAME_ODDS_COLUMNS` 的列宽比例），
 * 列名因此恰好落在自己那列上方；稿把这条写在几何常量旁边，两处各写一份必漂。三档列名每组**重复渲
 * 一次**（滚到页面中部仍知道每列是什么），文案复用同一份壳内常量字典（PRD L2）。
 *
 * 🔴 **窄屏丢列也共用这份名册**（`column.drop`，票 10）：表头与格子照同一个字段一起消失 ⇒ 「表头对得上
 * 格子」是结构保证，不是两处判据凑巧同步。
 *
 * 🔴 组头副标**印件数不印聚合成交量**（PRD F3），走 ICU plural：`n=1` 出 `1 game` 不是 `1 games`。
 * 空组不存在（组从数据派生，见 `groupGameRows`）。
 */
export function GameRowSection({
  title,
  count,
  dimmedColumns = [],
  children,
}: GameRowSectionProps): ReactElement {
  const labels = useGameOddsTierLabels();
  return (
    <section className="flex flex-col gap-2" data-testid="game-row-section">
      <div className={GAME_ROW_GROUP_HEADER}>
        <div className={cn("flex items-baseline gap-2", GAME_ROW_LEFT_COLUMN)}>
          {title !== undefined && (
            <span className={cn("text-foreground truncate", GAME_ROW_GROUP_TITLE)}>{title}</span>
          )}
          <span className="text-muted-foreground text-label shrink-0 font-medium">
            <Plural value={count} one="# game" other="# games" />
          </span>
        </div>
        <div className={GAME_ODDS_GRID_SHELL}>
          {GAME_ODDS_COLUMNS.map((column) => {
            const dimmed = dimmedColumns.includes(column.key);
            return (
              <span
                key={column.key}
                data-testid={`game-odds-header-${column.key}`}
                data-dimmed={dimmed}
                className={cn(
                  GAME_ODDS_HEADER_CELL,
                  column.grow,
                  // 窄屏丢列（票 10）与组级置灰**作用在不同轴上**：丢的是整列、灰的是文字色，
                  // 两者可以同时成立（整组缺档的那一列在宽屏置灰、窄屏照样第一个被丢）
                  column.drop,
                  // 整组缺档 ⇒ **只改文字色**（列宽不动，⛔ 不做整列不渲）
                  dimmed ? "text-muted-foreground/40" : "text-muted-foreground",
                )}
              >
                {labels[column.key]}
              </span>
            );
          })}
        </div>
      </div>
      <div className="flex flex-col gap-2">{children}</div>
    </section>
  );
}
