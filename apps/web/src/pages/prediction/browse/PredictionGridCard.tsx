import type { ReactElement } from "react";
import { Link, useParams } from "@tanstack/react-router";

import type { PredictionCardView } from "@sigla/prediction";

import { GameCard } from "./card/GameCard";
import { MultiPredictionCard } from "./card/MultiPredictionCard";
import { PredictionCard } from "./card/PredictionCard";
import { UpDownCard } from "./card/UpDownCard";

/**
 * PredictionGridCard — 网格里一张预测卡的**统一分派壳**：按 `kind` 分流渲 updown / game / binary / multi
 * 四种卡视图，并给整卡包一层 `<Link>` 进详情（**game 除外**，见下）。
 *
 * 收编前这段「kind → 组件」四元链在 4 个渲染点（`PredictionPage` / `CryptoSurface` / `WeatherSurface`
 * / `FacetBrowseSurface`）逐字重复——每加一种 `kind` 都要改 4 处、漏一处即静默丢卡（「Up/Down≠Yes/No」
 * 陷阱的结构性温床）。收进一处后新增卡型只改这里。detail 路由 + `prediction-card` testid 一并归此。
 *
 * `key` 仍留在调用点的 `.map`（React 契约，组件内加不了自己的 key）。
 */
export function PredictionGridCard({ card }: { readonly card: PredictionCardView }): ReactElement {
  const { locale } = useParams({ from: "/$locale" });
  // game 卡**自带三个链接**（行区 + 两个按钮，PRD D5）⇒ 这里不能再包一层 `<Link>`：`<a>` 嵌 `<a>` 是
  // 非法 DOM。testid / kind 标记随之落到 `GameCard` 自己的 `<article>` 上（网格计数照旧可数）。
  if (card.kind === "game") return <GameCard card={card} />;
  return (
    <Link
      to="/$locale/prediction/markets/$eventSlug"
      params={{ locale, eventSlug: card.slug }}
      className="block"
      data-testid="prediction-card"
    >
      {card.kind === "updown" ? (
        <UpDownCard card={card} />
      ) : card.kind === "binary" ? (
        <PredictionCard card={card} />
      ) : (
        <MultiPredictionCard card={card} />
      )}
    </Link>
  );
}
