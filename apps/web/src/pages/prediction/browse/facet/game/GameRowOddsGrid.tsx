import type { CSSProperties, ReactElement, ReactNode } from "react";
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Link } from "@tanstack/react-router";

import {
  useLiveProbability,
  type GameDrawOutcome,
  type GameOutcome,
  type GamePredictionCardView,
  type GameSpreadSide,
  type GameTotalSide,
} from "@sigla/prediction";
import { formatChanceCents, formatSignedLine } from "@sigla/prediction/shell";
import { cn } from "@sigla/uikit";

import { TeamLogo } from "../../TeamLogo";
import {
  GAME_ODDS_COLUMNS,
  GAME_ODDS_GRID_SHELL,
  GAME_ROW_RECORD_DROP,
  type GameOddsColumn,
  type GameOddsColumnKey,
} from "./gameOddsColumns";
import { GAME_ROW_LEFT_COLUMN, GAME_ROW_TEAM_LINE } from "./gameRowShell";

/**
 * 赔率格的高——**两向 34（= `ROW_HEIGHT` 同值）/ 三向 30**（稿 `OddsGrid` 的 `h = threeWay ? 30 : rowH`）：
 * 三向的 ML 列要塞三格，压到 30 后比赛体高 `30×3 + 8×2 = 106`，队名两行（各 34）与两格的那两列都靠
 * `justify-between` **上下两端对齐**（格比队名行矮 4px ⇒ 中心不重合，对齐的是两端）。
 *
 * 🔴 走 **CSS 变量**而不是给四个格件各加一个高度 prop：格件本来一个都不认识「三向」这件事，让它们
 * 收一个只为改高度的 prop 会把这个概念散到四处；变量挂在比赛体上，一处定、四处继承。
 * ⚠️ 两个数都得是**字面量**（Tailwind 的 `h-[…]` 与 CSS 变量值都不能拼串），改稿高时两处一起改。
 */
const ODDS_CELL_HEIGHT = { twoWay: "34px", threeWay: "30px" } as const;

/** 缺档 / 缺价格子的占位（PRD D4）——**列宽不变**，且它不是链接。 */
const EMPTY_CELL = "—";

/**
 * 赔率格的 `aria-label` 与大小分格的整格串（PRD L3 + 用户故事 8）。
 *
 * 🔴 **刻意用 `i18n._(msg`…`)` 的独立纯函数、而不是组件里的 `t`…${}`**：带插值的 tagged template
 * React Compiler 降不了（BuildHIR「Handle tagged template with interpolations」），整个组件会
 * **静默失去自动记忆化**（`react-doctor` 实测 7 处）。这些函数不是组件、收 `i18n` 当入参，无此约束
 * （同 `@sigla/trading-kernel/headless` 的 `writeFeedbackText` / `SpotOrderForm` 的既有决策）。
 *
 * 占位符名来自**标识符**（`selection` / `price` / `line`）——内联表达式会把 msgid 变成 `{0}`。
 */
function moneylineCellLabel(i18n: I18n, selection: string, price: string): string {
  return i18n._(msg`Moneyline ${selection}, ${price}`);
}

function spreadCellLabel(i18n: I18n, selection: string, price: string): string {
  return i18n._(msg`Spread ${selection}, ${price}`);
}

function totalCellLabel(i18n: I18n, selection: string, price: string): string {
  return i18n._(msg`Total ${selection}, ${price}`);
}

/**
 * 大小分格印的**整格串**（⛔ 不做单字母 `O` / `U` 的 msgid：孤立字母翻不了，某些语言的
 * 「大 / 小」压根不是首字母）。
 */
function overUnderShort(i18n: I18n, side: GameTotalSide["side"], line: string): string {
  return side === "over" ? i18n._(msg`O ${line}`) : i18n._(msg`U ${line}`);
}

/** 同一格给读屏念的**拼全**版本（`O` 单念出来没有信息）。 */
function overUnderSpoken(i18n: I18n, side: GameTotalSide["side"], line: string): string {
  return side === "over" ? i18n._(msg`Over ${line}`) : i18n._(msg`Under ${line}`);
}

/**
 * 一队一行：队标 + 队名 + 战绩 + 比分（仅进行中）。
 *
 * 🔴 **概率不印在这一行**（与网格方卡的分叉）：行式卡右侧的赔率格已经印了价，同一个数字印两遍会把
 * 队名挤没。战绩 `0-0` 那层判据在 domain（`normalizeTeamRecord`），这里只判「有没有」。
 *
 * ⚠️ 窄屏（board <470）**战绩整格不印**（票 10，判据与丢 SPREAD 同档 ⇒ 共用 `GAME_ROW_RECORD_DROP`）；
 * 队名 / 比分 / live 点 / 队标恒在。
 */
function TeamLine({
  outcome,
  live,
}: {
  readonly outcome: GameOutcome;
  readonly live: boolean;
}): ReactElement {
  const score = live ? outcome.score : null;
  return (
    <div className={GAME_ROW_TEAM_LINE}>
      <TeamLogo logoUrl={outcome.logoUrl} />
      <span className="text-foreground text-body min-w-0 truncate font-semibold">
        {outcome.title}
      </span>
      {outcome.record !== null && (
        <span
          className={cn(
            "text-muted-foreground text-caption shrink-0 font-semibold tabular-nums",
            GAME_ROW_RECORD_DROP,
          )}
          data-testid="team-record"
        >
          {outcome.record}
        </span>
      )}
      {score !== null && (
        <span
          className="text-foreground text-title ml-auto shrink-0 pl-2 font-bold tabular-nums"
          data-testid="team-score"
        >
          {score}
        </span>
      )}
    </div>
  );
}

/** 一行里全部 `<Link>` 共用的目的地（typed router 只认字面量 `to`，故 `as const` 后整包传递）。 */
type GameRowLink = {
  readonly to: "/$locale/prediction/markets/$eventSlug";
  readonly params: { readonly locale: string; readonly eventSlug: string };
};

/** 全部赔率格共用的格子外壳（稿 `OddsBtn`：定高 34/30 + 圆角 8 + 两侧对齐）。 */
const ODDS_CELL_SHELL =
  "group relative flex h-[var(--odds-cell-h)] min-w-0 items-center gap-1.5 overflow-hidden rounded-container px-2.5 transition-colors";

/** 格上的标签与价（两处共用同一份排版：三档的格子只有底色不同，字号字重是一样的）。 */
function CellLabel({ children }: { readonly children: ReactNode }): ReactElement {
  return <span className="text-label min-w-0 flex-1 truncate font-semibold">{children}</span>;
}

function CellPrice({ children }: { readonly children: ReactNode }): ReactElement {
  // testid 是给测试用的取价锚点：让分格的标签以线值结尾（`NAVI -1.5`），与价连成一串后
  // 从 textContent 里正则取价会读成 `541¢`。
  return (
    <span data-testid="odds-cell-price" className="text-label shrink-0 font-bold tabular-nums">
      {children}
    </span>
  );
}

/**
 * 缺档的格子（PRD D4）：印 `—`、**列宽不变**、而且**不是链接**——点进去什么都没有的链接比没有链接
 * 更糟。`aria-hidden` 让读屏不去念一排孤零零的破折号。
 *
 * ⚠️ PRD D4 并列写着的「**缺价**格子也不是链接」，本票只做到了**结构性缺价**那一半（该侧没有 token /
 * 整档配不出两侧 ⇒ domain 直接给出 `null` 列）。「有 token 但上游没给价」表达不出来：ACL 的
 * `mapGammaMarket` 把缺失价归一成 `0`（`prices[i] ?? 0`），而 `0` 是**合法价**（已结算的输方就是 0）
 * ⇒ 在读模型这一层，「没有价」与「价是 0」已经分不开了。真要补，得把 `OutcomeToken.price` 改成可空并
 * 扫一遍全 context 的消费方（binary/multi/updown 卡、盘口、票据），那是另一票的体量；⛔ 别用「price
 * 为 0 就当没有价」凑，那会把结算完的盘整片打成不可点。
 */
function EmptyOddsCell(): ReactElement {
  return (
    <div
      aria-hidden
      className={cn(ODDS_CELL_SHELL, "bg-fill-2/60 text-muted-foreground justify-center")}
    >
      {EMPTY_CELL}
    </div>
  );
}

/**
 * SPREAD / TOTAL 两档的格子（稿里这两列是 `quiet` 档，只有 MONEYLINE 是实心带队色的那一列）。
 *
 * `aria-label` 由调用方给整串——六个纯数字链接不带它就会被读屏念成六个「链接」（PRD 用户故事 8）。
 */
function QuietOddsCell({
  label,
  price,
  ariaLabel,
  linkTo,
}: {
  readonly label: string;
  readonly price: string;
  readonly ariaLabel: string;
  readonly linkTo: GameRowLink;
}): ReactElement {
  return (
    <Link
      {...linkTo}
      aria-label={ariaLabel}
      className={cn(ODDS_CELL_SHELL, "bg-fill-2 hover:bg-fill-2/70 text-foreground")}
    >
      <CellLabel>{label}</CellLabel>
      <CellPrice>{price}</CellPrice>
    </Link>
  );
}

/**
 * 一个 moneyline 赔率格：队短名 + 价（美分口径，官网行式面就是这个口径）。
 *
 * 价吃 **WS 实时价**、未到价（冷启动）回落 REST 快照——与网格方卡同一个 hook（`useLiveProbability`）⇒
 * 共享同一条 socket。🔴 **两侧各订各的、不取补数**：两队虽是同一个 moneyline 盘的两侧，但各有各的
 * book，拿一侧取补数是在编造另一侧的读数（判据同 `GameCard.TeamRow`）。
 *
 * 队色处理与网格方卡的按钮同款（同色遮罩 10%/20%，队色缺失 / 撞色时整格回退中性面）——`accent` 已是
 * domain 撞色回退 + 明度钳制之后的结果，这里只把它塞进 CSS 变量。`dark:` 是有意的例外：队色是运行时
 * API 数据，没有 token 承载它。
 */
function MoneylineCell({
  outcome,
  linkTo,
}: {
  readonly outcome: GameOutcome;
  readonly linkTo: GameRowLink;
}): ReactElement {
  const { i18n } = useLingui();
  const liveChance = useLiveProbability(outcome.tokenId);
  const chance = liveChance ?? outcome.chance;
  const accent = outcome.accent;
  const selection = outcome.title;
  const price = formatChanceCents(chance);
  const ariaLabel = moneylineCellLabel(i18n, selection, price);
  if (accent === null) {
    return <QuietOddsCell label={selection} price={price} ariaLabel={ariaLabel} linkTo={linkTo} />;
  }
  return (
    <Link
      {...linkTo}
      aria-label={ariaLabel}
      style={
        {
          "--team-surface": accent.surface,
          "--team-text": accent.textLight,
          "--team-text-dark": accent.textDark,
        } as CSSProperties
      }
      className={cn(ODDS_CELL_SHELL, "text-[var(--team-text)] dark:text-[var(--team-text-dark)]")}
    >
      <span
        aria-hidden
        data-testid="team-accent-surface"
        className="absolute inset-0 bg-[var(--team-surface)] opacity-10 transition-opacity group-hover:opacity-20 dark:opacity-20 dark:group-hover:opacity-30"
      />
      <span className="relative flex min-w-0 flex-1 items-center gap-1.5">
        <CellLabel>{selection}</CellLabel>
        <CellPrice>{price}</CellPrice>
      </span>
    </Link>
  );
}

/**
 * 平局格的文案（组件外，理由同上面那组 `aria-label` 纯函数；格上与 `aria-label` 共用一条 msgid）。
 *
 * 🔴 **带 `context`**：`Draw` 在本仓是个歧义词——交易页的图表工具那一族说的是「画」（`Draw horizontal
 * line on {0}`）。不带 context 的裸 `Draw` 迟早会与画图那边并成同一条 msgid，中文当场变成「绘制」。
 * 同 `gameOddsColumns` 三条表头的判据。
 */
const DRAW_LABEL = msg({ message: "Draw", context: "sports moneyline outcome" });

/**
 * 三向盘的**平局格**（足球，票 04）：`Draw` + 价，**中性档、无队标**——平局不是一支队，没有队色可上。
 *
 * 价与两队那两格走同一条通路（`useLiveProbability` 逐 token 订），🔴 **不拿 `1 − 两队之和` 凑**：
 * 三支各有各的 book，凑出来的是编造的读数（判据同 `MoneylineCell`）。
 */
function DrawCell({
  draw,
  linkTo,
}: {
  readonly draw: GameDrawOutcome;
  readonly linkTo: GameRowLink;
}): ReactElement {
  const { i18n } = useLingui();
  const liveChance = useLiveProbability(draw.tokenId);
  const chance = liveChance ?? draw.chance;
  const selection = i18n._(DRAW_LABEL);
  const price = formatChanceCents(chance);
  return (
    <QuietOddsCell
      label={selection}
      price={price}
      ariaLabel={moneylineCellLabel(i18n, selection, price)}
      linkTo={linkTo}
    />
  );
}

/**
 * 一个让分格：**队短名 + 带符号线值**（`TOR +1.5`）。
 *
 * 🔴 标签必须自明（PRD C3/D8）：live 期间主线会换侧（官网自己 24 分钟换 13 次），只印数字的话
 * 换侧那一刻用户看不出赌的是哪一支队。线值的符号与队名的配对全在 domain 算完（`GameSpreadSide`）。
 *
 * 价与 ML 那两格同一条通路（`useLiveProbability` 逐 token 订，票 07）——**同档两侧也各订各的、
 * 不取补数**：让分两侧同属一条 market，但各有各的 book。
 */
function SpreadCell({
  side,
  linkTo,
}: {
  readonly side: GameSpreadSide;
  readonly linkTo: GameRowLink;
}): ReactElement {
  const { i18n } = useLingui();
  const liveChance = useLiveProbability(side.tokenId);
  const selection = `${side.title} ${formatSignedLine(side.line)}`;
  const price = formatChanceCents(liveChance ?? side.chance);
  return (
    <QuietOddsCell
      label={selection}
      price={price}
      ariaLabel={spreadCellLabel(i18n, selection, price)}
      linkTo={linkTo}
    />
  );
}

/**
 * 一个大小分格：`O 9.5` / `U 9.5`。
 *
 * 🔴 **整格一条 msgid**（PRD L3）——⛔ 不做单字母 `O` / `U` 的 msgid：孤立的一个字母翻译不了
 * （某些语言的「大」和「小」不是首字母），而 `aria-label` 那条另走拼全的 `Over` / `Under`。
 *
 * 价的通路同 `SpreadCell`（逐 token 实时 + 快照回落，两侧不取补数）。
 */
function TotalCell({
  side,
  linkTo,
}: {
  readonly side: GameTotalSide;
  readonly linkTo: GameRowLink;
}): ReactElement {
  const { i18n } = useLingui();
  const liveChance = useLiveProbability(side.tokenId);
  const line = side.line.toString();
  const price = formatChanceCents(liveChance ?? side.chance);
  return (
    <QuietOddsCell
      label={overUnderShort(i18n, side.side, line)}
      price={price}
      ariaLabel={totalCellLabel(i18n, overUnderSpoken(i18n, side.side, line), price)}
      linkTo={linkTo}
    />
  );
}

/**
 * 一列两格（三向盘的 ML 列三格）——**列宽比例由 `GAME_ODDS_COLUMNS` 定、与组头的表头共用**，否则
 * 列名对不上自己那列。
 *
 * `basis-0` + 比例 grow ⇒ **列宽与格里的内容无关**（PRD D4「缺档也列宽恒定」是结构性的，不是靠
 * 占位串恰好等宽）。这条只有真浏览器量得到，闸在 `prediction-journey.spec.ts`。
 *
 * `justify-between`：三向行里 ML 列比另外两列高一格，两格的那两列**上下分居**（=与队名两行齐平，
 * 稿 `OddsGrid` 同款）——⛔ 不给它们补第三个 `—` 凑数（「缺档」与「这一档只有两侧」是两件事）。
 *
 * 🔴 **整条名册项一起收**（不是把 `grow` / `drop` 拆成平行的两个 prop）：组头照同一份名册渲表头，
 * 列宽比例与窄屏丢列必须是**同一个来源**——拆开传就是给「表头与格子对不上」留的口子（票 10）。
 */
function OddsColumn({
  column,
  children,
}: {
  readonly column: GameOddsColumn;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <div
      data-testid={`odds-column-${column.key}`}
      className={cn(
        "flex min-w-0 basis-0 flex-col justify-between gap-2",
        column.grow,
        column.drop,
      )}
    >
      {children}
    </div>
  );
}

/**
 * 一列该渲哪两格——**按列名册的 key 分派**（缺档 ⇒ 两格都印 `—`，每行独立印、不看同组别的行，PRD D4）。
 *
 * 🔴 分派写成「按 key 查」而不是「按下标取第 n 列」：组头也是照同一份名册 `map` 出来的，一旦有人调了
 * 名册顺序，下标写法会让**表头与格子错位且没有任何红灯**——而共用这份常量的全部意义就是防这件事。
 */
function oddsColumnCells(
  column: GameOddsColumnKey,
  card: GamePredictionCardView,
  linkTo: GameRowLink,
): ReactNode {
  switch (column) {
    case "moneyline":
      // 三格写成三个具名位置而不是 `[...].map`：**`DRAW` 居中**是本档的结构要求（足球三向），
      // 从数组次序里读不出来这件事，而读得出来才防得住「哪天顺手排个序就把平局排到一端」。
      return (
        <>
          <MoneylineCell outcome={card.outcomes[0]} linkTo={linkTo} />
          {card.draw !== null && <DrawCell draw={card.draw} linkTo={linkTo} />}
          <MoneylineCell outcome={card.outcomes[1]} linkTo={linkTo} />
        </>
      );
    case "spread":
      return card.spread === null
        ? emptyColumnCells()
        : card.spread.map((side) => <SpreadCell key={side.tokenId} side={side} linkTo={linkTo} />);
    case "total":
      return card.total === null
        ? emptyColumnCells()
        : card.total.map((side) => <TotalCell key={side.tokenId} side={side} linkTo={linkTo} />);
  }
}

/** 缺档的一列：两格都印 `—`。 */
function emptyColumnCells(): ReactElement {
  return (
    <>
      <EmptyOddsCell />
      <EmptyOddsCell />
    </>
  );
}

/**
 * 进行中的标记。**与网格方卡各一份**：那张卡的这一格在 footer、这张在 meta 行首，形态注定分家
 * （`GAME n` 是拿得到赛程序号时的形态，`LIVE` 是回落）。
 */
export function GameRowOddsGrid({
  card,
  live,
  linkTo,
}: {
  readonly card: GamePredictionCardView;
  readonly live: boolean;
  readonly linkTo: GameRowLink;
}): ReactElement {
  return (
    <div
      className="flex items-stretch gap-3.5"
      style={
        {
          "--odds-cell-h": card.draw === null ? ODDS_CELL_HEIGHT.twoWay : ODDS_CELL_HEIGHT.threeWay,
        } as CSSProperties
      }
    >
      <Link {...linkTo} className={cn("flex flex-col justify-between gap-2", GAME_ROW_LEFT_COLUMN)}>
        <TeamLine outcome={card.outcomes[0]} live={live} />
        <TeamLine outcome={card.outcomes[1]} live={live} />
      </Link>
      <div className={GAME_ODDS_GRID_SHELL}>
        {GAME_ODDS_COLUMNS.map((column) => (
          <OddsColumn key={column.key} column={column}>
            {oddsColumnCells(column.key, card, linkTo)}
          </OddsColumn>
        ))}
      </div>
    </div>
  );
}
