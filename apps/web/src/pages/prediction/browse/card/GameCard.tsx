import type { CSSProperties, ReactElement, ReactNode } from "react";
import { Trans } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { Clock } from "lucide-react";

import {
  useLiveProbability,
  type GameOutcome,
  type GamePredictionCardView,
} from "@sigla/prediction";
import {
  formatChancePercent,
  formatStartTime,
  formatVolume,
  isLiveGame,
} from "@sigla/prediction/shell";
import { cn } from "@sigla/uikit";

import { useNowMs } from "../../useNowMs";
import { FavoriteStar } from "../FavoriteStar";
import { useLeagueLabel } from "../leagueCopy";
import { TeamLogo } from "../TeamLogo";
import { PREDICTION_CARD_SHELL } from "./predictionCardShell";

/**
 * 一队一行：队标 + 比分（仅进行中）+ 队名（超长截断）+ 该队获胜概率（`%` 口径，与 binary/multi 卡统一）。
 *
 * 比分的另半条判据（两侧同生共死）已在 domain 收口 ⇒ 这里只剩 `live`（那条要 `now`，投影里没有时钟）。
 *
 * 概率吃 **WS 实时价**，未到价（冷启动）回退 REST 快照（PRD D4）——比赛进行中赔率跳得最快，静态数字与
 * 这张卡的用途相矛盾。订阅**逐队一条**、与多候选卡逐行订阅是同一个 hook ⇒ 共享同一条 socket，网格里
 * 多张 game 卡同时在场也不多开连接（transport + CoinFeed 双层 refcount 内化，见 `useLiveProbability`）。
 *
 * 🔴 **刻意不照二元卡的 `useLiveBinaryView`**（那边「三个值同源同刻」，No 侧由 Yes 取补数）：两队虽是
 * 同一个 moneyline 盘的两侧，但**各有各的 book**，两边中价不保证互补 ⇒ 拿一侧取补数是在编造另一侧的
 * 读数。代价是冷启动那一瞬可能一侧实时、一侧快照（两数之和 ≠ 100%）——两侧同时 retain，这一态只活到
 * 对面第一帧到达为止，而「印真实观测」比「印一个凑够 100% 的推算值」更接近这张卡的用途（PRD D4）。
 */
function TeamRow({
  outcome,
  live,
}: {
  readonly outcome: GameOutcome;
  readonly live: boolean;
}): ReactElement {
  const liveChance = useLiveProbability(outcome.tokenId);
  const chance = liveChance ?? outcome.chance;
  const score = live ? outcome.score : null;
  return (
    <div className="bg-fill-2/60 rounded-container flex h-8 items-center gap-2 px-2">
      <TeamLogo logoUrl={outcome.logoUrl} />
      {score !== null && (
        <>
          <span
            className="text-foreground text-body w-4 shrink-0 text-center font-bold tabular-nums"
            data-testid="team-score"
          >
            {score}
          </span>
          <span className="bg-border h-4 w-px shrink-0" />
        </>
      )}
      <span className="text-foreground text-body min-w-0 flex-1 truncate font-semibold">
        {outcome.title}
      </span>
      <span className="text-foreground text-body shrink-0 font-bold tabular-nums">
        {formatChancePercent(chance)}
      </span>
    </div>
  );
}

/** 三个 `<Link>` 共用的目的地（typed router 只认字面量 `to`，故 `as const` 后整包传递）。 */
type GameCardLink = {
  readonly to: "/$locale/prediction/markets/$eventSlug";
  readonly params: { readonly locale: string; readonly eventSlug: string };
};

/** 两档按钮共用的形与尺寸（配色是唯一的分叉，别让它把布局也复制一份）。 */
const TEAM_BUTTON_SHELL =
  "group relative flex h-9 min-w-0 flex-1 items-center justify-center overflow-hidden rounded-container px-2 text-body font-semibold transition-colors";

/**
 * 一个队伍按钮：队品牌色字 + **同色遮罩**（亮 10% / 暗 20%，官方用法实测），队色缺失 / 两队撞色时整个
 * 回退中性面（PRD D10）。
 *
 * 🔴 **判定与钳制全在 domain**（`outcome.accent` 已是撞色回退 + 明度钳制之后的结果）——这里只把它塞进
 * CSS 变量，一行色彩逻辑都不算。
 *
 * ⚠️ **这里手写 `dark:` 是有意的例外**：uikit 那条「禁手写 `dark:` 覆盖」针对的是**语义色 token**
 * （它们自己就是主题感知的，再覆盖等于绕过 token）。队色是**运行时 API 数据**，没有、也不该有 token
 * 承载它，而暗色下限（PRD D11）必须跟着主题走 ⇒ 主题分支只能落在 CSS 变体上（inline style 里没有分支）。
 * 同理，队色 hex 进 style 不违反「禁写死颜色」探针——源码里没有 hex 字面量。
 *
 * hover 加的那一档遮罩不是新发明的视觉语言，是**与中性档的 hover 对齐**（中性档本来就是
 * `bg-fill-2 → bg-fill-2/70`）：两档按钮同在一张卡上，只有一档有反馈会读成「另一档不可点」。
 */
function TeamButton({
  outcome,
  linkTo,
}: {
  readonly outcome: GameOutcome;
  readonly linkTo: GameCardLink;
}): ReactElement {
  const accent = outcome.accent;
  if (accent === null) {
    return (
      <Link
        {...linkTo}
        className={cn(TEAM_BUTTON_SHELL, "bg-fill-2 hover:bg-fill-2/70 text-foreground")}
      >
        <span className="truncate">{outcome.title}</span>
      </Link>
    );
  }
  return (
    <Link
      {...linkTo}
      style={
        {
          "--team-surface": accent.surface,
          "--team-text": accent.textLight,
          "--team-text-dark": accent.textDark,
        } as CSSProperties
      }
      className={cn(TEAM_BUTTON_SHELL, "text-[var(--team-text)] dark:text-[var(--team-text-dark)]")}
    >
      <span
        aria-hidden
        data-testid="team-accent-surface"
        className="absolute inset-0 bg-[var(--team-surface)] opacity-10 transition-opacity group-hover:opacity-20 dark:opacity-20 dark:group-hover:opacity-30"
      />
      <span className="relative truncate">{outcome.title}</span>
    </Link>
  );
}

/**
 * 进行中的 footer 标记。**game 卡自己一份**（不复用 updown 卡那个 `LIVE` 徽）：官方紧凑档这一格印的是
 * 赛程进度（`GAME 3`），`LIVE` 是拿不到赛程序号时的回落形态 ⇒ 两张卡的这一格注定分家。
 */
function LiveMark({ children }: { readonly children: ReactNode }): ReactElement {
  return (
    <span className="text-short inline-flex shrink-0 items-center gap-1 font-semibold">
      <span className="bg-short size-1.5 animate-pulse rounded-full" />
      {children}
    </span>
  );
}

/**
 * GameCard — sports/esports moneyline 决胜盘的只读卡，照 Polymarket **官方紧凑档**（首页混合网格那一套）
 * 重排（PRD D1/D2）。
 *
 * 🔴 **没有缩略图、没有事件标题**——两队行本身就是卡的标题面。这是溢出消失的**结构性**原因，不是把
 * 尺寸挤进去：旧结构（binary 卡的标题头 + 两队行）内容高 209 > 卡高 186，网格里每一张 game 卡都画到
 * 卡外。省下的标题头 40 + gap 12 正好装下两队行与按钮，**卡高常量 186 不动**（四 kind 同高是既有不变量）。
 *
 * 🔴 **三个 `<Link>` 而非整卡一个**（PRD D5）：官方紧凑卡的行区与两个按钮各自可点，而 `<a>` 不能嵌
 * `<a>` ⇒ 网格分派壳（`PredictionGridCard`）对 game kind **不包外层 Link**，由本组件自己发三个链接
 * （同一目的地：该事件详情页）。
 *
 * 行与按钮印的是同一个展示名（domain 的 `GameOutcome.title`）+ CSS 截断：官网按钮另有一档更短的形态
 * （`"S. Costoulas"` → `"S. Cost."`），其规则逆推不全 ⇒ **不复刻**。
 */
export function GameCard({ card }: { readonly card: GamePredictionCardView }): ReactElement {
  const { locale } = useParams({ from: "/$locale" });
  // live 判据**复用 domain 既有谓词**（ADR-0078 D5），不新造第二套 live 定义；`now` 走全区块唯一那份
  // ticker（render 期保持纯，见 useNowMs），比赛开打/打完时卡自己翻面，不必等下一次取数。
  const nowMs = useNowMs();
  const live = isLiveGame(card, new Date(nowMs));
  const startLabel = formatStartTime(card.startTimeIso, locale);
  // 联赛 / 项目名：归属 slug 由投影给（PRD D13），这里只查 curated 字典——**缺文案就整格不印**，
  // 不回落裸 slug（`useLeagueLabel`）。
  const league = useLeagueLabel()(card.leagueSlug);
  const [teamA, teamB] = card.outcomes;
  // 解构出来喂 `<Trans>`：宏用**变量名**当占位符名，写成 `card.gameNumber` 会退化成 `GAME {0}`。
  const gameNumber = card.gameNumber;
  const linkTo = {
    to: "/$locale/prediction/markets/$eventSlug",
    params: { locale, eventSlug: card.slug },
  } as const;
  return (
    // 外壳 gap 收到 6：三块（两队行 68 + 按钮 36 + footer 37）+ 两道 gap 恰好落在内容盒 156 之内。
    // 🔴 三块都 `shrink-0`：不许 flex 把内容**压扁**来「装下」。压扁与溢出一样是坏结果，但压扁**没有
    // 红灯**（`scrollHeight` 照样 ≤ `clientHeight`）⇒ 关掉压缩，塞不下时才会被 e2e 溢出闸抓到。
    <article
      className={cn(PREDICTION_CARD_SHELL, "gap-1.5")}
      data-testid="prediction-card"
      data-card-kind="game"
    >
      {/* 两队行区（整块一个链接）；保 Gamma 顺序，不假设 home/away */}
      <Link {...linkTo} className="flex shrink-0 flex-col gap-1">
        <TeamRow outcome={teamA} live={live} />
        <TeamRow outcome={teamB} live={live} />
      </Link>

      {/* 两个等宽按钮：只印展示名、**不印价**（价就是上面那两个 `%`，官方也不重复印） */}
      <div className="flex shrink-0 gap-2">
        {card.outcomes.map((outcome) => (
          <TeamButton key={outcome.tokenId} outcome={outcome} linkTo={linkTo} />
        ))}
      </div>

      {/* footer：进行中印赛程进度（拿不到序号则回落通用 live 标记），否则（未开打 / 已结束）印开赛时间 */}
      <div className="border-border text-muted-foreground text-label mt-auto flex shrink-0 items-center gap-3 border-t pt-2.5 font-medium">
        {live ? (
          <LiveMark>
            {gameNumber === null ? <Trans>LIVE</Trans> : <Trans>GAME {gameNumber}</Trans>}
          </LiveMark>
        ) : (
          startLabel && (
            <span className="inline-flex shrink-0 items-center gap-1">
              <Clock className="size-3" />
              {startLabel}
            </span>
          )
        )}
        {/* 成交量 + 联赛 / 项目名同组右靠（官方紧凑档就是这个次序）；联赛名过长**截断自己**——
            左边那格与成交量都 `shrink-0`，压缩只落在这一格上 */}
        <div className="ml-auto flex min-w-0 items-center gap-1">
          <span className="text-foreground/80 shrink-0 font-semibold">
            <Trans>{formatVolume(card.volume)} Vol.</Trans>
          </span>
          {/* 联赛名不译（PRD D14）；`·` 是分隔符不是文案 */}
          {league !== undefined && <span className="truncate">· {league}</span>}
        </div>
        <FavoriteStar eventId={card.eventId} />
      </div>
    </article>
  );
}
