// 仅进 canvas / DS bundle 的运行时（不属 uikit）：把卡片声明渲染成 DS 组件卡与 Web kit 板。
// build.mjs 把全部 `*.card.tsx` 的声明交给 createKit，导出 Sigla.KitCard / Sigla.KitGroup。
// eslint-disable-next-line import-x/no-extraneous-dependencies -- react 经 build.mjs 的 react-globals 指向 window.React，非本包运行期依赖
import * as React from "react";

import type { CardGroup, ComponentCard } from "@sigla/uikit/card";

import { BOARD_HEAD, BOARD_PAD, BOARD_WIDTH, CARD_GAP, CARD_HEAD } from "./kit-layout";

export const THEME_LABEL: Record<string, string> = { "web-dark": "Dark", "web-light": "Light" };

export function createKit(cards: readonly ComponentCard[]) {
  const byName = new Map(cards.map((c) => [c.name, c]));

  /** DS artifact 的单卡预览：主题由 artifact 页自己的主题开关（html[data-theme]）决定 */
  function KitCard({ name }: { name: string }) {
    const card = byName.get(name);
    if (!card) return <div className="text-destructive p-4">没有名为 {name} 的卡</div>;
    return <div className="bg-card text-foreground min-h-full p-4">{card.render()}</div>;
  }

  /** canvas Web kit 板：一个分组的全部卡，固定主题 */
  function KitGroup({ group, theme }: { group: CardGroup; theme: string }) {
    const list = cards.filter((c) => c.group === group);
    return (
      <div
        data-theme={theme}
        className="bg-background text-foreground"
        style={{
          boxSizing: "border-box",
          width: BOARD_WIDTH,
          padding: BOARD_PAD,
          display: "flex",
          flexDirection: "column",
          gap: CARD_GAP,
          fontFamily: "var(--font-sans)",
        }}
      >
        <header className="flex flex-col justify-center gap-1" style={{ height: BOARD_HEAD }}>
          <span className="type-label text-muted-foreground">
            ADR-0228 · 由 @sigla/uikit 的 *.card.tsx 生成 · {THEME_LABEL[theme] ?? theme}
          </span>
          <h1 className="type-display-sm m-0 font-semibold">Web kit · {group}</h1>
        </header>
        {list.map((card) => (
          <section key={card.name} className="flex flex-col">
            <h2
              className="type-body-lg m-0 flex items-center font-medium"
              style={{ height: CARD_HEAD }}
            >
              {card.name}
            </h2>
            <div
              className="rounded-surface border-border bg-card overflow-hidden border p-4"
              style={{ height: card.height }}
            >
              {card.render()}
            </div>
          </section>
        ))}
      </div>
    );
  }

  return { KitCard, KitGroup };
}
