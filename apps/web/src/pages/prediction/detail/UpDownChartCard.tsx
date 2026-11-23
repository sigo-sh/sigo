import type { ReactElement, ReactNode } from "react";
import { Trans } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import type {
  BeatDirection,
  CryptoWindow,
  CryptoWindowPhase,
  ProbabilitySeries,
  UnderlyingPricePoint,
} from "@sigla/prediction";
import {
  beatDelta,
  beatDirection,
  formatBeatDelta,
  formatUnderlyingPrice,
  windowOutcome,
} from "@sigla/prediction/shell";
import { cn } from "@sigla/uikit";
import { ToggleGroup, ToggleGroupItem } from "@sigla/uikit/ui/toggle-group";

import { PredThumb } from "../PredThumb";
import { directionToneClass } from "./beatTone";
import { ChartBox, ChartEmpty, ChartPending } from "./chart/ChartBox";
import { ProbabilityChart } from "./chart/ProbabilityChart";
import { UnderlyingPriceChart } from "./chart/UnderlyingPriceChart";
import { countdownParts, type CountdownParts } from "./countdownParts";
import { GoToLiveMarketLink } from "./GoToLiveMarketLink";
import { stalePanelClass } from "./predictionDetailViewModel";
import type { UpDownChartView } from "./updownChartView";
import { UpDownOutcomeCard } from "./UpDownOutcomeCard";

interface UpDownChartCardProps {
  /** 卡内标题行（A-18 D1）：标题 / 缩略图 / 副标题的两个零件。 */
  readonly title: string;
  readonly imageUrl: string | null;
  /** 窗口区间读数（本地时区无缀）；`null` = 两端缺一 ⇒ 副标题只留结算源那半截，不渲半截区间。 */
  readonly windowRange: string | null;
  /** 结算源资产符号；`null`（认不出 ticker）⇒ 副标题只出区间，不编造数据流名。 */
  readonly ticker: string | null;
  readonly upChance: BigNumber;
  /**
   * 这一盘的服务端事实（Price to Beat + 终局价 + 四态）。取不到 → `null` = **未知态**，
   * 读数显 `—`、不渲错误态（US 27）。
   *
   * 🔴 收成一个对象而不是摊平成 `phase`/`beatPrice`/`closePrice`/`outcome` 四个 props：
   * 它们同出一个 `CryptoWindow`，摊平后调用方要替卡做 `windowOutcome()` 派生
   * （票 02 评审记的那处 Data Clump，约定到本票一起收）。
   */
  readonly cryptoWindow: CryptoWindow | null;
  readonly countdown: string | null;
  /**
   * 同一份倒计时的**数值**版（A-18 D3）——大时钟要逐段布局，拿不了上面那个烘焙好的字符串。
   * 两者同源于 `useRemainingMs`，故同页两处读数不可能差一次 tick。
   */
  readonly countdownMs: number | null;
  /** 窗口区间两端（ms）——已结算冷加载的 Outcome 卡拿它出区间读数。 */
  readonly windowStartMs: number | null;
  readonly windowEndMs: number | null;
  /** `null` = ticker 认不出 / 该资产无行情 ⇒ 占位换成「无行情」而不是「等首帧」。 */
  readonly underlyingSymbol: string | null;
  readonly underlyingPoint: UnderlyingPricePoint | null;
  readonly underlyingPoints: readonly UnderlyingPricePoint[];
  readonly probSeries: readonly ProbabilitySeries[];
  /**
   * Prob 档的首份历史还没到。**空 `probSeries` 分辨不出它**（那既可能是「还没取」也可能是
   * 「取回来就是没有」）⇒ 不给这个信号的话，加载中会被渲成「无概率历史」空态（A-17）。
   */
  readonly probPending: boolean;
  readonly view: UpDownChartView;
  readonly onViewChange: (view: UpDownChartView) => void;
  /**
   * `Go to live market` 的目标 slug；`null` = **本页就是 live 窗**（或 slug 解不开）⇒ 按钮不出现。
   * 由域层 `liveInstanceTargetSlug` 一次答完「出不出 + 去哪」（B8：零请求、零第二份编码逻辑）。
   */
  readonly liveTargetSlug: string | null;
  /**
   * 图**下方**那条窗口切换条（票 03）。传节点而非数据：取数留在 `UpDownDetailBody`，
   * 而它自带每秒一跳的时钟（红点前移）——渲染在这里、状态在它自己身上，本卡不跟着每秒重渲。
   * 无兄弟窗 / 端点挂了时它自己渲成 `null` ⇒ 整行不出现，图与读数照常（US 32/33）。
   */
  readonly instanceStrip: ReactNode;
  /**
   * 屏上这些读数属于**上一个窗**（切窗后的 placeholder 半拍，Addendum 12）。
   *
   * 🔴 **切换条不吃这一态**：它是用户此刻正在用的控件，锚跟 URL 走、已经是新的了。灰掉它等于
   * 把「点了没反应」重新做一遍。灰的只有读数 + 图 + 等待提示那一片。
   */
  readonly stale: boolean;
}

/**
 * UpDownChartCard — updown 详情的图表卡（ADR-0065 A-18 照稿重排）：
 *
 * ```
 * [缩略图 44] BTC Up or Down 5m  ● LIVE          ← 原先在卡外的标题行，收进卡内
 *             9:55 – 10:00 PM · resolves on Chainlink BTC/USD
 * ─────────────────────── hairline ───────────────────────
 * Price to Beat   Current Price                   02 : 17
 * $65,869.35      $65,900.45 ↗ +31.10           MINS  SECS
 * [图 / 占位 / Outcome 卡（恒高盒）]
 * [窗口切换条 ................................ Price | Prob]
 * ```
 *
 * 取数留在 `UpDownDetailBody`，本组件只按显式 props 渲染——尤其 `useUnderlyingPrice`
 * **不能**下沉进 Price 图组件：切到 Prob 即 unmount ⇒ 已累积的曲线丢失（US 23，见调用方注释）。
 */
export function UpDownChartCard({
  title,
  imageUrl,
  windowRange,
  ticker,
  upChance,
  cryptoWindow,
  countdown,
  countdownMs,
  windowStartMs,
  windowEndMs,
  underlyingSymbol,
  underlyingPoint,
  underlyingPoints,
  probSeries,
  probPending,
  view,
  onViewChange,
  liveTargetSlug,
  instanceStrip,
  stale,
}: UpDownChartCardProps): ReactElement {
  const phase = cryptoWindow?.phase ?? null;
  const beatPrice = cryptoWindow?.openPrice ?? null;
  const closePrice = cryptoWindow?.closePrice ?? null;
  const outcome = cryptoWindow === null ? null : windowOutcome(cryptoWindow);
  const isLive = countdown !== null;
  const positive = upChance.gte(0.5);
  const delta = beatDelta(underlyingPoint?.price ?? null, beatPrice);
  const direction = beatDirection(delta);
  /**
   * 大时钟只在**直播中**出（稿：`phase === "live"`）。phase 取不到（代理挂）时按倒计时降级——
   * 与 `WindowBadge` 逐字同一套降级，同页两处状态判断不该有两套规则。
   *
   * 🔴 时钟与回归入口的互斥**由下面的 JSX 结构保证，不靠这个条件**：`liveTargetSlug !== null`
   * 一律优先给回归入口。曾经写成「clock 有就渲 clock」，于是**未来窗 + 代理挂**（`phase === null`
   * 而倒计时非空）时大时钟会顶掉回归入口——恰好在降级态里抽掉了唯一一条回到直播盘的路。
   */
  const clock = phase === "live" || phase === null ? countdownParts(countdownMs) : null;

  return (
    <section className="bg-card rounded-container flex flex-col gap-3.5 px-5 py-[18px]">
      {/* 标题行 —— 兄弟窗标题逐字相同（`BTC Up or Down 5m` 不含窗口）⇒ **不跟着 stale 变灰**：
          它没在说谎，灰掉只是无谓的闪动。窗口由副标题与下面的读数表达，那些才是要标的。 */}
      <div className="flex items-start gap-3.5">
        <PredThumb imageUrl={imageUrl} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-foreground text-headline m-0 leading-[1.25] font-extrabold tracking-[-0.02em]">
              {title}
            </h2>
            {/* 🔴 四态徽标住这个槽（A-18 D4）：稿只画了 `● LIVE`，同位同形态、零新槽。 */}
            <WindowBadge phase={phase} countdown={countdown} isLive={isLive} />
          </div>
          {/* 🔴 两截**各自可缺**：窗口两端缺一 → 只出结算源，ticker 认不出 → 只出区间。
              早先整条 `<p>` 只由 `windowRange` 把门，于是窗口边界缺失会把与它无关的结算源
              一起吞掉——降级要按项退，不是整块退（US 24/25）。 */}
          {(windowRange !== null || ticker !== null) && (
            <p
              className="text-muted-foreground text-label m-0 mt-[3px] font-medium"
              data-testid="updown-window-subtitle"
            >
              {/* ⚠️ **本地时区、无 `ET` 缀**（偏离稿，A-18 记账表）：同页 chip / 倒计时 / 区间
                  已全是本地时区，混两种时区才是真实误读源（PRD D9a）。 */}
              {windowRange === null ? (
                <Trans>Resolves on Chainlink {ticker}/USD</Trans>
              ) : ticker === null ? (
                windowRange
              ) : (
                <Trans>
                  {windowRange} · resolves on Chainlink {ticker}/USD
                </Trans>
              )}
            </p>
          )}
        </div>
      </div>
      <div className="bg-border h-px" aria-hidden="true" />
      {/* 读数 + 图 + 等待提示 = 「这一窗的事实」那一片，切窗半拍里整片标成在刷新（Addendum 12）。 */}
      <div
        className={cn("flex flex-col gap-3.5", stalePanelClass(stale))}
        aria-busy={stale || undefined}
      >
        <div className="flex flex-wrap items-start justify-between gap-x-5 gap-y-3">
          {/* 🔴 `%Up` 大字已删（A-18 D2）：那份读数在票据的 `Up 32¢ / Down 68¢` 与盘口 `Last` 已各有一份，
              卡上再放一次是同一个数的第三份拷贝。稿与官方都不给它。 */}
          <div className="flex flex-wrap items-start gap-x-[34px] gap-y-3">
            {/* Price to Beat = 整页的锚：这一盘赌的就是终点有没有越过它。取不到显 `—`，不显 0（US 25）。 */}
            <div className="flex flex-col gap-1.5">
              <span className="text-muted-foreground text-caption font-bold">
                <Trans>Price to Beat</Trans>
              </span>
              <span
                className="text-foreground text-headline font-mono font-bold tabular-nums"
                data-testid="price-to-beat"
              >
                {beatPrice === null ? "—" : formatUnderlyingPrice(beatPrice)}
              </span>
            </div>
            {/* 🔴 已到期未结算 / 已结算时**撤下 Current Price**：价已定，再显一个还在跳的数
              就是在骗用户这一盘还有变数（US 17/19）。已结算改显最终价，占同一个主角位。 */}
            {phase === "settled" ? (
              <SettledReadout closePrice={closePrice} beatPrice={beatPrice} />
            ) : phase === "awaiting" ? null : underlyingPoint !== null ? (
              <HeroPrice
                label={<Trans>Current Price</Trans>}
                price={underlyingPoint.price}
                delta={delta}
                direction={direction}
                valueTestId="underlying-current-price"
                deltaTestId="beat-delta"
              />
            ) : null}
          </div>
          {/* 稿的 header 行尾：直播中给大时钟，否则给回归入口——两者**天然互斥**（live 窗算不出
            `liveTargetSlug`，恒 null）。🔴 回归入口是显式按钮**不是**自动跳转（D5）：窗口在眼前
            结算 / 从 pill 点进历史窗时，用户可能正在看结算结果或正要下单，抽走页面既打断他，
            又往 history 里塞垃圾。 */}
          {liveTargetSlug !== null ? (
            <GoToLiveMarketLink targetSlug={liveTargetSlug} variant="pill" testId="go-to-live" />
          ) : clock !== null ? (
            <WindowClock parts={clock} />
          ) : null}
        </div>
        {/* 已到期未结算：明确的等待提示，别让用户把「价已定、等链上结算」误读成页面卡住（US 18）。 */}
        {phase === "awaiting" && (
          <div
            className="border-border text-muted-foreground rounded-container text-label flex items-center gap-2 border border-dashed px-3 py-2"
            data-testid="window-awaiting-notice"
          >
            <span className="bg-muted-foreground size-1.5 animate-pulse rounded-full" />
            <Trans>
              Price is final — waiting for on-chain settlement. The result will appear here
              automatically.
            </Trans>
          </div>
        )}
        {/*
          🔴 两个档 + 五个分支**共用同一个恒高盒**（A-17）：Prob 档比 Price 档多一条图例、
          已结算冷加载又换成 Outcome 卡——高度跟着内容走的话，切档和数据落地都会跳。
          盒高钉死后这些差异全被 `flex-1` 吸收。
        */}
        <ChartBox>
          {view === "prob" ? (
            probPending ? (
              <ChartPending />
            ) : probSeries.length > 0 ? (
              <ProbabilityChart series={probSeries} positive={positive} />
            ) : (
              <ChartEmpty>
                <Trans>No probability history available.</Trans>
              </ChartEmpty>
            )
          ) : /* 标的价格曲线（Chainlink 实时行情累积）。无行情资产 / 尚未到首帧 → 显式占位，非静默空白。 */
          underlyingPoints.length > 0 ? (
            <UnderlyingPriceChart
              points={underlyingPoints}
              // 参考线取不到就不画，图照常——降级是一等公民（US 24）。
              beatPrice={beatPrice === null ? null : beatPrice.toNumber()}
              // 🔴 线上那个读数从 **BigNumber** 走同一个格式化器（与上面 `Price to Beat` 逐字相同），
              // 不让图内部拿已经 `toNumber()` 过的值重新 format——那是同一个数的第二条精度路径。
              beatLabel={beatPrice === null ? null : formatUnderlyingPrice(beatPrice)}
              positive={positive}
            />
          ) : phase === "settled" ? (
            /* 🔴 已结算**冷加载不补画曲线**，代之以 Outcome 卡（票 06 / PRD D3）。不画的理由不是
           「拿不到」，是「拿得到但不能用」——唯一可得的历史是异源（与 Chainlink 背离 $50–85），
           画了就复制官网那个「整条曲线不与参考线相交」的 bug。见 ADR-0065 A-9.2。
           （热停留时 buffer 还在内存里 ⇒ 走上面的分支，**冻结曲线照常保留**。）

           这一档排在 `underlyingSymbol === null` **之前**：卡的四项读数全来自 `crypto-price` 代理，
           与 RTDS 行情无关 ⇒ 认不出 ticker 的资产照样能给出诚实的结算结论。 */
            <UpDownOutcomeCard
              outcome={outcome}
              beatPrice={beatPrice}
              closePrice={closePrice}
              windowStartMs={windowStartMs}
              windowEndMs={windowEndMs}
            />
          ) : (
            <ChartEmpty>
              {underlyingSymbol === null ? (
                <Trans>Price chart unavailable for this asset</Trans>
              ) : (
                <Trans>Waiting for price data…</Trans>
              )}
            </ChartEmpty>
          )}
        </ChartBox>
      </div>
      {/*
        窗口切换条紧贴图下方（US 38：它读起来是图的时间轴，不是一个孤立控件），
        `Price | Prob` 与它同排收在行尾（设计稿 `UDWindowRow` 即此形态）。

        **窄屏开关自己另起一行**（D9b）：切换条自带 `w-full sm:flex-1` ⇒ 窄屏独占整行把开关挤下去，
        宽屏吃掉余量把开关顶到行尾。`flex-wrap` 是这两种形态的唯一开关，没有第二套布局。
        切换条渲成 `null`（无兄弟窗 / 端点挂）时开关自然回到行首——图与读数照常（US 32/33）。
      */}
      <div className="flex flex-wrap items-center gap-2">
        {instanceStrip}
        <ToggleGroup
          type="single"
          value={view}
          onValueChange={(v) => v && onViewChange(v as UpDownChartView)}
          size="sm"
          className="shrink-0"
        >
          <ToggleGroupItem value="price" data-testid="view-toggle-price">
            <Trans>Price</Trans>
          </ToggleGroupItem>
          <ToggleGroupItem value="prob" data-testid="view-toggle-prob">
            <Trans>Prob</Trans>
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
    </section>
  );
}

/**
 * 窗口状态徽标——**按服务端 phase 分派**，不按客户端倒计时（PRD D4）。
 *
 * ⚠️ 这里曾经的写法是 `countdown !== null → 显 LIVE`。那对**未开始的未来窗口**是错的：
 * 倒计时到 endDate 照样非空，于是一个还没开盘的窗口会被渲成「LIVE」。
 * phase 拿不到时（代理挂了）回退到倒计时——降级要保守，但绝不谎报状态。
 */
function WindowBadge({
  phase,
  countdown,
  isLive,
}: {
  readonly phase: CryptoWindowPhase | null;
  readonly countdown: string | null;
  readonly isLive: boolean;
}): ReactElement | null {
  if (phase === "settled") {
    return (
      <span
        className="text-muted-foreground text-label font-mono font-semibold"
        data-testid="window-phase-settled"
      >
        <Trans>Settled</Trans>
      </span>
    );
  }
  if (phase === "awaiting") {
    return (
      <span
        className="text-muted-foreground text-label inline-flex items-center gap-1.5 font-mono font-semibold"
        data-testid="window-phase-awaiting"
      >
        <span className="bg-muted-foreground size-1.5 animate-pulse rounded-full" />
        <Trans>Settling</Trans>
      </span>
    );
  }
  if (phase === "pending") {
    // 🔴 未开始**不是错误态**，且此时下注已开放（US 14/27）——只是个中性徽标，无 Retry、无报错。
    return (
      <span
        className="text-muted-foreground text-label font-mono font-semibold tabular-nums"
        data-testid="window-phase-pending"
      >
        <Trans>Upcoming</Trans>
        {countdown !== null && <span> · {countdown}</span>}
      </span>
    );
  }
  // live，或 phase 未知时按倒计时降级。
  if (!isLive) return null;
  return (
    <span
      className="text-short text-label inline-flex items-center gap-1.5 font-mono font-semibold"
      data-testid="window-phase-live"
    >
      <span className="bg-short size-1.5 animate-pulse rounded-full" />
      <Trans>LIVE</Trans>
      {/* 🔴 这里**不再拼倒计时**（A-18 D3）：live 态的倒计时已经是行尾那个大时钟，
          两处同屏 = 同一个数的两份拷贝，且字号差 3 倍时更像两件事。
          `pending` 分支保留后缀——那一态没有大时钟。 */}
    </span>
  );
}

/**
 * 主角读数（`Current Price` / `Final Price` 共用这一个槽，A-18 D2）——30px 大字 + **同行 baseline**
 * 的差值。
 *
 * 现价与差值**同色**表达方向（US 5）：余光扫一眼就知道局势。无 beat（未开始 / 代理挂）⇒ 方向未知
 * ⇒ 中性色，不瞎猜。
 */
function HeroPrice({
  label,
  price,
  delta,
  direction,
  valueTestId,
  deltaTestId,
}: {
  readonly label: ReactNode;
  readonly price: BigNumber | null;
  readonly delta: BigNumber | null;
  readonly direction: BeatDirection | null;
  readonly valueTestId?: string | undefined;
  readonly deltaTestId?: string | undefined;
}): ReactElement {
  const tone = directionToneClass(direction);
  return (
    <div className="flex flex-col gap-1.5">
      <span className={cn("text-caption font-bold", tone)}>{label}</span>
      <div className="flex items-baseline gap-2.5">
        <span
          className={cn("text-display font-mono leading-none font-extrabold tabular-nums", tone)}
          data-testid={valueTestId}
        >
          {price === null ? "—" : formatUnderlyingPrice(price)}
        </span>
        <BeatDelta delta={delta} direction={direction} testId={deltaTestId} />
      </div>
    </div>
  );
}

/** 已结算读数：最终价 + 相对 beat 的差值（US 19）。结论词在侧栏结束卡，见下方注释。 */
function SettledReadout({
  closePrice,
  beatPrice,
}: {
  readonly closePrice: BigNumber | null;
  readonly beatPrice: BigNumber | null;
}): ReactElement {
  const delta = beatDelta(closePrice, beatPrice);
  const direction = beatDirection(delta);
  return (
    <div data-testid="settled-readout">
      <HeroPrice
        label={<Trans>Final Price</Trans>}
        price={closePrice}
        delta={delta}
        direction={direction}
      />
      {/* 🔴 结论词（`Outcome: …`）**归侧栏那张结束卡**（Addendum 11），这里只留价格事实。
          本读数的结论来自 crypto-price 代理，侧栏的优先取链上裁决——同屏两处写同一个结论，
          两个真相源一旦背离就当场打架。 */}
    </div>
  );
}

/**
 * 大时钟 `02 : 17`（A-18 D3）——稿 `UDHeader` 的 header 行尾件。
 *
 * 🔴 `HRS` 段**按需出**：稿只有 5m 一个档，而本仓有 `1H / 4h / daily`，少一段会把「还剩 3 小时」
 * 渲成「还剩 7 分」。`countdownParts` 已把「出不出那一段」判完（`hours === null` 即不出），
 * 本层不再自己判一次。
 */
function WindowClock({ parts }: { readonly parts: CountdownParts }): ReactElement {
  // ≤30s 转 down 色（稿的紧迫阈值），其余用常规前景色。
  const tone = parts.urgent ? "text-short" : "text-foreground";
  return (
    <div className="flex shrink-0 items-center gap-3" data-testid="window-countdown-clock">
      {parts.hours !== null && (
        <>
          <ClockUnit value={parts.hours} label={<Trans>HRS</Trans>} tone={tone} />
          <ClockColon tone={tone} />
        </>
      )}
      <ClockUnit value={parts.minutes} label={<Trans>MINS</Trans>} tone={tone} />
      <ClockColon tone={tone} />
      <ClockUnit value={parts.seconds} label={<Trans>SECS</Trans>} tone={tone} />
    </div>
  );
}

function ClockUnit({
  value,
  label,
  tone,
}: {
  readonly value: number;
  readonly label: ReactNode;
  readonly tone: string;
}): ReactElement {
  return (
    <div className="flex flex-col items-center">
      {/* `tabular-nums` + 补零：数字换位时整块时钟不左右抖。 */}
      <span
        className={cn(
          "text-display font-mono leading-none font-extrabold tracking-[-0.02em] tabular-nums",
          tone,
        )}
      >
        {String(value).padStart(2, "0")}
      </span>
      <span className="text-muted-foreground text-caption mt-1 font-bold tracking-[0.06em]">
        {label}
      </span>
    </div>
  );
}

function ClockColon({ tone }: { readonly tone: string }): ReactElement {
  return (
    <span className={cn("text-display-sm -mt-1.5 font-mono leading-none font-bold", tone)}>:</span>
  );
}

/** 相对 Price to Beat 的差值读数（带方向箭头与色）。缺任一侧 → 不渲（壳别处显 `—`）。 */
function BeatDelta({
  delta,
  direction,
  testId,
}: {
  readonly delta: BigNumber | null;
  readonly direction: BeatDirection | null;
  readonly testId?: string | undefined;
}): ReactElement | null {
  if (delta === null || direction === null) return null;
  return (
    <span
      className={cn(
        "text-label font-mono font-semibold tabular-nums",
        directionToneClass(direction),
      )}
      data-testid={testId}
    >
      {formatBeatDelta(delta, direction)}
    </span>
  );
}
