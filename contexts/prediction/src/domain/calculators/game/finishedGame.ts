/**
 * finishedGame — sports/esports「这场已经打完了」谓词（PRD #54 · 票 09，与 `liveGame` 并列）。
 *
 * 判据 = **`ended === true` 或 全部 moneyline 腿 `closed === true`**。两条缺一不可，实测理由：
 * - 传统体育多数 event 上**根本没有 `ended` 键**（ITF 53/53 行缺席、mlb 带键率 7/52），已裁决只体现在
 *   market 的 `closed` 上 ⇒ 只看 `ended` 等于对这批联赛永远不成立；
 * - 电竞的 `closed` **永不翻**（CS2 的 `closed=false` 池里 81% 的 game 行是打完的，中位 87 天）⇒ 只看
 *   `closed` 又漏掉整个电竞池，那批只有 `ended` 认得出来。
 *
 * 🔴 **名字与 `fetchTrendingSurface` 里那个私有 `isEndedGame` 刻意不同**：那条是 Trending 面的口径
 * （ADR-0087 D2，判据**只有** `dto.ended === true`，在传统体育大盘池上量的），本条是 facet 赛事面的口径
 * （R6 实测那套「零误伤」在这个池子上两个方向都破）。**两条不许合并**——同名会让下一个人 grep 出两个答案，
 * 故这一支跟着卡上的字段叫 `finished`。
 *
 * 🔴 **「全部」不是「任一」**：足球三向盘的每支各是一条 Yes/No 腿、**每条都满足 `isMoneyline`**
 * （`sportsMarketType==="moneyline"` 且恰 2 token）⇒ 写成「任一腿 closed」会在某一支先行结算（或上游
 * 逐条翻转的中途）时把还在进行的比赛抹掉。
 *
 * ⚠️ **显式接受两类误伤**（⛔ 不加第三条判据）：`ended=true` 但已取消 / 未开赛 / 还在收单的场
 * （`period=CAN`，语义是「feed 认为这场不会再打了」而非「盘死了」）、以及从未结算的僵尸。救回来的形态是
 * 「印 `CAN`、比分空、开赛在未来」摆在赛事区 = 比抹掉更难解释，官网同样不渲。
 *
 * ⛔ **不引 `period` 的终局标记做第二分支**：MLB 的终局是两段 `FT → VFT`（`FT` 只是中间态），标记是
 * **开放集**，写死会静默失效；电竞的 `period` 与进行中同形。
 *
 * 纯函数、React-free（domain 铁律）——**不收 `now`**：本判据与时钟无关（同一份输入任何时刻同解）。
 */

/** 判据要读的一条 market：是不是决胜腿 + 该腿是否已结算（market 层 `closed`）。 */
export interface FinishedGameMarketFields {
  readonly isMoneyline: boolean;
  readonly isResolved: boolean;
}

/**
 * `isFinishedGame` 的两个分量——**结构化入参而非 `PredictionEvent`**（同 `LiveGameFields`）：判据只读
 * 这两位，收窄到它们，实体换形态时这条谓词不跟着漂。
 *
 * 🔴 `ended` 是 event 层的**布尔**：上游那个「键缺席」的形态在 ACL 就已经归一化成 `false`
 * （`mapGammaEvent`），谓词这一层看不到、也不该看到 `undefined`。
 */
export interface FinishedGameFields {
  readonly ended: boolean;
  /** 该 event 的全部 market（决胜腿由谓词自己挑——「哪些腿算数」是判据的一部分，不该外包给调用方）。 */
  readonly markets: readonly FinishedGameMarketFields[];
}

/** 该赛事是否已完赛（打完 / 已裁决）。判据 = `ended === true || 全部 moneyline 腿 closed === true`。 */
export function isFinishedGame(game: FinishedGameFields): boolean {
  if (game.ended) return true;
  const moneylines = game.markets.filter((market) => market.isMoneyline);
  // 一条决胜腿都没有 ⇒ 判不出来，保守留下。⚠️ 今天唯一的调用点（`projectGameCard`）保证至少一条腿
  // 配得上，这条守卫在那条路径上到不了；留着是因为 `[].every()` **恒真**——空集合走默认分支会把
  // 「不是赛盘」判成「已完赛」，而那是下一个调用点最容易踩的形态。
  if (moneylines.length === 0) return false;
  return moneylines.every((market) => market.isResolved);
}
