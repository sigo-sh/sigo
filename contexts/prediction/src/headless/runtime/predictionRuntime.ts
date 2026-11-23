/**
 * predictionRuntime — prediction 实时层的纯装配（对照 perps `perpsRuntime`）。
 *
 * 把 context 私有 `PolymarketTransport`（注入生产 socket 工厂）接上中立 `CoinFeed`（shared-kernel
 * ②层：per-token zustand store + refcount + reset-on-idle）：`open` = 订 transport → 观测经 domain
 * calculator `observedProbability` 折成实时概率写 store。壳只经 `useLiveProbability` 消费，不碰 transport。
 *
 * React-free（headless 装配，非渲染器）。生产 adapter 与生命周期由 `PredictionRuntimeProvider`
 * 持有；`WebSocket` 只在 feed 首次 retain 时经工厂创建（模块 import 不触网，SSR/测试安全）。
 */
import type BigNumber from "bignumber.js";

import { CoinFeed, createRafLatest, safeBN, type RafLatest } from "@sigla/shared-kernel";

import type { PolymarketChainReader } from "../../application/PolymarketChainReader";
import { observedProbability } from "../../domain/calculators";
import {
  appendCurvePoint,
  isWithinWindow,
  parseUnderlyingFeedKey,
} from "../../domain/calculators/market/underlyingSeries";
import {
  applyPriceChanges,
  EMPTY_LADDER,
  type PredictionBookLadder,
  type TradeObservation,
} from "../../domain/entities/PredictionOrderBook";
import {
  projectUnderlyingPricePoint,
  type UnderlyingPricePoint,
} from "../../domain/entities/UnderlyingPricePoint";
import { BookNotFoundError } from "../../infrastructure/clob/fetchBook";
import type { MappedBook } from "../../infrastructure/clob/mapBook";
import type { CommentTransport } from "../../infrastructure/realtime/CommentTransport";
import type { CryptoPriceTransport } from "../../infrastructure/realtime/CryptoPriceTransport";
import type { EventTradeTransport } from "../../infrastructure/realtime/EventTradeTransport";
import type { PolymarketPriceObservation } from "../../infrastructure/realtime/marketFrame";
import type { PolymarketTransport } from "../../infrastructure/realtime/PolymarketTransport";

/** 一个 token 的实时概率 store 状态；`null` = 冷启动未到价（壳回退 REST 快照）。 */
export interface LiveProbabilityState {
  readonly probability: BigNumber | null;
}

/**
 * 盘口取数四态：**空盘口 ≠ 加载中 ≠ 取数失败 ≠ 已终结**，壳据此分辨
 * （别把「空」误读成「没有流动性」，也别把「已终结」误读成「取数失败」）。
 *
 * - `ready` + 零档 = 该侧**真的没人挂单**（冷清）。
 * - `error` = 取数**失败**，可重试。
 * - `ended` = 该 token 的盘口**已不存在**（服务端 404）——重试一万次也还是 404，故不给 Retry。
 *   ⚠️ 判据只有 `/book` 的 404，**不是**客户端倒计时、**也不是** Gamma 的 `closed`
 *   （实测存在 `closed=false` 而 `/book` 已 404 的组合，FINDINGS §I-6）。
 *   注意「已到期**未**结算」这一段 `/book` 仍 200 且有内容（结算前堆在 0.99 的清算墙）⇒ 照常渲染，
 *   不属本态。
 */
export type BookStatus = "loading" | "ready" | "error" | "ended";

/** 一个 token 的实时盘口 store 状态。 */
export interface LiveBookState {
  readonly ladder: PredictionBookLadder;
  /** 本 market 的 tick（`/book` 顺带白拿）；null = 未到 / 缺省——壳按不合法处理，绝不回退硬编码。 */
  readonly tickSize: string | null;
  readonly status: BookStatus;
  /**
   * 重试 REST 首帧（`error` 态下给用户的出路——否则只能收起面板再展开）。
   *
   * 由 `open` 装上：这样它天然继承那个闭包的 `released` 守卫（卸载后重试是 no-op），
   * 也天然随 CoinFeed 的 reset-on-idle 归位。未接线时是 no-op，故壳可以无条件调用。
   */
  readonly retry: () => void;
}

/** 一个 token 的最近成交（以该 token 计价——帧的 assetId 自证方向）。null = 未见成交帧。 */
export interface LastTradeState {
  readonly lastTrade: TradeObservation | null;
}

/**
 * 一个 **symbol**（`btc/usd`）的实时**标的价格** store 状态（ADR-0065 Addendum 9）。
 *
 * 🔴 **与 `LiveProbabilityState` 是两个量，绝不互换**：那个是隐含概率 ∈ 0..1（Polymarket 盘口），
 * 这个是标的资产价格（Chainlink 预言机，无上界）。既不同单位也不同数据源，混用会静默画错线。
 *
 * `null` = 冷启动未到价 / 该 symbol 无行情（如 MSTR）——壳据此不显现价、页面其余部分照常（US 31）。
 */
export interface UnderlyingPriceState {
  /** 现价 = 曲线末点；`null` = 冷启动未到价 / 该 symbol 无行情。 */
  readonly point: UnderlyingPricePoint | null;
  /**
   * 本窗口累积的曲线点（订阅首帧的 ~59 秒回填播种 + 增量持续追加，300 点封顶）。
   *
   * **停留越久越完整**——这一点我们优于官网：官网实测永远截断在 60 秒，载入 2 分钟后 X 轴仍只有 51 秒。
   * 窗口到期后停止追加（冻结），**不清空**（US 17）。
   */
  readonly points: readonly UnderlyingPricePoint[];
}

export interface PredictionRuntime {
  /** 按 clobTokenId keyed 的实时概率 feed。 */
  readonly priceFeed: CoinFeed<LiveProbabilityState>;
  /** 按 clobTokenId keyed 的实时**盘口** feed（REST 播种 + WS 增量维护）。 */
  readonly bookFeed: CoinFeed<LiveBookState>;
  /** 按 clobTokenId keyed 的**最近成交** feed（纯 WS，无 REST——见 createTradeFeed）。 */
  readonly tradeFeed: CoinFeed<LastTradeState>;
  /**
   * 按 **RTDS symbol**（`btc/usd`）keyed 的实时**标的价格** feed（第二条 WS，ADR-0065 Addendum 9）。
   * ⚠️ 主键与上面三个 feed **不同名空间**（symbol vs clobTokenId）——别把 token id 喂进来。
   */
  readonly underlyingPriceFeed: CoinFeed<UnderlyingPriceState>;
  /**
   * Polygon 链上只读（账户解析 / pUSD 余额）。**不是 feed**——它是请求式的，由 React Query hook
   * 消费；挂在这里只为复用既有注入点（PRD 决策 5：新 seam 数 = 0）。
   */
  readonly chainReader: PolymarketChainReader;
  /**
   * 第三条 WS：评论增量（ADR-0088 D6）。**刻意不包成 feed**——评论的缓冲区是**每个消费者自己的**
   * （顶插与否取决于该消费者当前的排序/受众档），塞进 per-key store 会让两个档共享一份错的合并结果。
   * 由 `useComments` 直接订阅。
   */
  readonly commentTransport: CommentTransport;
  /** 第四条 WS：event-scoped all-participant Activity 增量。 */
  readonly eventTradeTransport: EventTradeTransport;
}

export interface PredictionRuntimeDeps {
  readonly transport: PolymarketTransport;
  /** 第二条 WS：RTDS 行情（Chainlink 标的价）。形状照 `transport`，注入以便集成测塞 fake socket。 */
  readonly cryptoPriceTransport: CryptoPriceTransport;
  /** 第三条 WS：评论增量。同样注入以便集成测塞 fake socket。 */
  readonly commentTransport: CommentTransport;
  readonly eventTradeTransport: EventTradeTransport;
  /** REST 首帧取数（注入以便集成测 stub；生产 = `fetchBook`）。 */
  readonly fetchBook: (clobTokenId: string) => Promise<MappedBook>;
  /** 链上只读（注入以便集成测脱链；生产 = `createPolygonChainReader()`）。 */
  readonly chainReader: PolymarketChainReader;
}

/**
 * 「账」本身——即 `LiveBookState` 去掉 `retry`（那是接线，不是数据）。
 *
 * feed 内部持一份**未发布**的最新版本（working），发布经合帧器节流后才进 store。
 */
type BookWorkingState = Omit<LiveBookState, "retry">;

const emptyWorkingBook = (): BookWorkingState => ({
  ladder: EMPTY_LADDER,
  tickSize: null,
  status: "loading",
});

const emptyBookState = (): LiveBookState => ({ ...emptyWorkingBook(), retry: () => undefined });

/**
 * 发布节流窗口（ms）：盘口 / 概率 / 成交三个 feed 共用。
 *
 * 官网盘口实测 **6.2 批 DOM 提交/s ≈ 160ms**（FINDINGS §J-4）——这是本轮唯一有外部参照的常量，
 * 取 150 与之同量级。上游 WS 是 472 帧/s、帧间隔中位数 1.2ms 的 firehose（§J-1）且**服务端没有降频
 * 旋钮**（`level` 实测 no-op，§J-5）⇒ 合并只能在客户端做。rAF 合帧只坍缩到 ~52/s，仍晃眼，故再压一道。
 *
 * 导出仅为让集成测按同一个窗口驱动虚拟帧——**不是给壳调的旋钮**。
 */
export const PUBLISH_INTERVAL_MS = 150;

/**
 * 本 context 三个 feed 唯一的发布口——**新增 feed 一律走这里**，别再各自决定间隔。
 *
 * ⚠️ 每个 feed 只能有这一条写 store 的通道。旁路一个「立刻 setState」（比如想让 retry 的 loading
 * 态不等窗口）会引入第二条通道：挂起的那次发布携带的是**更旧**的状态，它随后落地就把旁路写的值
 * 冲掉了 —— 与本轮修的「delta 叠在陈旧 base 上」是同一个 bug 的另一张脸。
 */
function createPublisher<T>(flush: (latest: T) => void): RafLatest<T> {
  return createRafLatest<T>(flush, { minIntervalMs: PUBLISH_INTERVAL_MS });
}

/**
 * 快照落地（REST 首帧 / WS `book` 全量帧共用）：**整本替换**，但**迟到的快照不得覆盖更新的 ladder**。
 *
 * 这是内核留的缺口、由 feed 层补齐的那一半竞态守卫——`applyPriceChanges` 自带 delta 侧的丢弃纪律，
 * 但快照侧的整本替换在 domain 里是无条件的（它不知道自己迟到了）。REST 与 WS 时间戳同一时钟同一单位
 * （13 位 ms 串，实测坐实）⇒ 可直接比大小。
 *
 * ⚠️ 比的是 **working**（未发布的最新账）而非屏上那份：发布被节流后两者会差一整个窗口，
 * 拿屏上那份当基准会把窗口内已收下的更新快照误判成「更新」而重复整本替换。
 * ⚠️ 迟到 ≠ 失败：ladder 不动，但 `status` 仍要落 `ready`——否则一个迟到的快照会把面板永远钉在加载态。
 */
function applySnapshot(
  current: BookWorkingState,
  ladder: PredictionBookLadder,
  tickSize: string | null,
): BookWorkingState {
  const stale = safeBN(ladder.timestampMs).isLessThan(safeBN(current.ladder.timestampMs));
  return {
    ladder: stale ? current.ladder : ladder,
    // tick 是 per-market 的慢变量，与 ladder 时刻无关 ⇒ 迟到的快照也照收（有值才覆盖）。
    tickSize: tickSize ?? current.tickSize,
    status: "ready",
  };
}

/**
 * 盘口 feed：`open` = REST 播种 + 订 WS 增量，`close` 释放（per-token store + refcount 由 CoinFeed 内化）。
 *
 * **REST 首帧不是可选项**：`book` 帧只在「订阅时 initial_dump / 成交后」触发，而详情页各行两侧 token 早被
 * `useLiveProbability` 订上 ⇒ 挂盘口 handler 时命中既有 channel、transport 一个字节都不发、拿不到
 * initial_dump。冷启动只能由 REST 给。见 fetchBook / subscribeBook 注释。
 */
function createBookFeed(deps: PredictionRuntimeDeps): CoinFeed<LiveBookState> {
  const { transport, fetchBook } = deps;
  return new CoinFeed<LiveBookState>({
    initial: emptyBookState,
    open: (assetId, store) => {
      let released = false;
      /**
       * 🔴 **未发布的最新账**。所有读改都走它，`store` 只是它的节流镜像。
       *
       * 发布一旦被节流，一个窗口内会到几十条 delta；若照旧读 `store.getState().ladder`，这几十条会
       * **全叠在同一个陈旧 base 上**、后一条覆盖前一条 ⇒ 静默丢单（FINDINGS §J-7 难点 1）。
       */
      let working: BookWorkingState = emptyWorkingBook();
      const publisher = createPublisher<BookWorkingState>((next) => store.setState(next));
      /** 改账 = 更新 working + 排一次发布（latest-wins ⇒ 屏上落的永远是窗口内最新那本）。 */
      const commit = (next: BookWorkingState): void => {
        working = next;
        publisher.push(next);
      };
      const off = transport.subscribeBook(assetId, (event) => {
        switch (event.kind) {
          case "snapshot":
            // WS 全量帧 = 每笔成交后的自愈重同步点（tick 不随帧来 ⇒ 保持既有值）。
            commit(applySnapshot(working, event.ladder, null));
            break;
          case "delta": {
            // **没有 base 的 delta 无意义**：落在空 ladder 上会凭空造出一本只含零星几档的假账，且其时刻
            // 新于随后到达的 REST 首帧 ⇒ 迟到守卫会反过来把真首帧当陈旧丢弃，面板永久停在那本残缺账上
            // （现场实测过的真 bug）。播种前一律丢——早于快照的变更本就已含在快照里。
            // 判据是 `ready`（= 已有快照）而非 `!== "loading"`：REST 失败态同样没 base，一样不能落 delta。
            if (working.status !== "ready") break;
            commit({
              ...working,
              ladder: applyPriceChanges(working.ladder, event.changes, event.timestampMs),
            });
            break;
          }
          case "trade":
            // 成交帧归 tradeFeed（Last 要看两侧、ladder 只看所选侧——订阅面不同，见 createTradeFeed）。
            break;
        }
      });
      // REST 首帧：迟到时由 applySnapshot 的守卫兜住，不会把 WS 已建起的更新 ladder 打回去。
      const seed = (): void => {
        fetchBook(assetId)
          .then((book) => {
            if (!released) commit(applySnapshot(working, book.ladder, book.tickSize));
          })
          .catch((error: unknown) => {
            if (released) return;
            if (error instanceof BookNotFoundError) {
              // 盘口已终结 —— 是服务端事实，不是失败。**无条件落态**（不像 error 那样只在 loading 时落）：
              // 服务端说这本账不存在，那 WS 先塞进来的任何残帧都是过时的，不该继续挂在屏上。
              commit({ ...working, status: "ended" });
              // 摘掉本 feed 的盘口 handler：这本账已不存在，任何后续帧都只会把陈旧数据写回 ladder。
              // ⚠️ 这**不等于退掉 socket 订阅**——同一 token 通常还被成交 feed retain 着，
              // refcount 不归零、WS 字节省不下来。省下的是 REST 与 ladder 写入。
              // （也不能改成「先 seed 再订阅」：那会漏掉 REST 在途期间的 WS 快照，
              //   而绝大多数 market 是活的，为少数死盘惩罚多数是错的权衡。）
              off();
              return;
            }
            // 已有 ladder（WS 先到）→ 不把面板打成 error 态。
            if (working.status === "loading") commit({ ...working, status: "error" });
          });
      };
      // 重试 = 回到 loading 再播一次种（回 loading 才让上面那个 catch 的守卫重新放行）。
      // **判据是 `error`**：ready 态重播会把一本好端端的盘口打回加载态、白闪一下；loading 态重播是并发重复请求。
      // ⚠️ 判据读 working 而非屏上那份：节流窗口内屏上可能还没翻到 error，那不代表可以重播。
      // 副作用：点 Retry 后 loading 态最多晚 150ms 才上屏。**别为此加一条直写 store 的旁路**
      // ——理由见 createPublisher 的注释（挂起的旧发布会把旁路写的值冲掉）。
      store.setState({
        retry: () => {
          if (released || working.status !== "error") return;
          commit({ ...working, status: "loading" });
          seed();
        },
      });
      seed();
      return () => {
        released = true;
        // cancel 会丢掉最后那份未发布的状态（≤150ms）。无所谓：末个订阅者已离场，且 CoinFeed
        // 的 reset-on-idle 随后会把整个 store 归位——留着它反而是把陈旧数据带进下一次 retain。
        off();
        publisher.cancel();
      };
    },
  });
}

/**
 * 成交 feed：一个 token 的最近成交，**纯 WS、不打 REST**。
 *
 * 与 bookFeed 分开而非塞进它，是因为**两者的订阅面不同**：Last 要看**两侧**的成交帧（取较新、对侧补数），
 * 而 ladder 只要**所选侧**那一本。若靠 retain 对侧的 bookFeed 去拿对侧成交，会白打一发对侧 REST
 * （对侧 ladder 根本没人看）。拆开后：对侧只订成交、零 REST。
 *
 * WS 侧也不额外开销——两侧 token 本就因实时概率订着，transport 的 refcount 已是**两类订阅者的并集**
 * （`3ade1a1f`）⇒ 同一 token 再挂一个 book handler 不会多发一个字节。
 *
 * ⚠️ **不消费 REST 的 `last_trade_price`**：它两侧恒同值且方向不可知（findings/04），ACL 刻意没映射它。
 */
function createTradeFeed(transport: PolymarketTransport): CoinFeed<LastTradeState> {
  return new CoinFeed<LastTradeState>({
    initial: () => ({ lastTrade: null }),
    open: (assetId, store) => {
      // 与 ladder 同款：时刻守卫必须比**未发布**的那笔。比屏上那份的话，节流窗口内先到新帧、
      // 后到旧帧时两条都会放行，latest-wins 让**旧的**赢 ⇒ Last 倒退。
      let working: TradeObservation | null = null;
      const publisher = createPublisher<LastTradeState>((next) => store.setState(next));
      const off = transport.subscribeBook(assetId, (event) => {
        if (event.kind !== "trade") return;
        // 乱序到达的旧帧不得顶掉更新的那笔（与 ladder 侧同款时刻纪律）。
        if (working !== null && safeBN(event.timestampMs).isLessThan(safeBN(working.timestampMs)))
          return;
        working = { price: safeBN(event.price), timestampMs: event.timestampMs };
        publisher.push({ lastTrade: working });
      });
      return () => {
        // cancel 会丢掉最后那份未发布的状态（≤150ms）。无所谓：末个订阅者已离场，且 CoinFeed
        // 的 reset-on-idle 随后会把整个 store 归位——留着它反而是把陈旧数据带进下一次 retain。
        off();
        publisher.cancel();
      };
    },
  });
}

/**
 * 标的价格 feed：`open` = 订 RTDS 行情 → 帧解码 → domain 折算 → 累积曲线 → 经**唯一 publisher 出口**写 store。
 * per-key store + refcount + reset-on-idle 全由 `CoinFeed` 内化（不手写 reset）。
 *
 * **主键是复合键**（`symbol@窗口起点@窗口终点`，见 `underlyingFeedKey`）⇒ 换窗口自动得到干净 buffer。
 *
 * 冷启动播种：订阅首帧自带 ~59 秒回填，**整段**灌进 buffer——这是「打开就有图」的唯一来源（US 11）。
 * 其后增量帧持续追加，停留越久曲线越完整（US 12）。窗口到期后停止追加（冻结），不清空不报错。
 *
 * ⚠️ 沿 Addendum 8 的单一写通道纪律：working 持在闭包、**所有读改走它**，store 只是它的节流镜像；
 * **绝不为任何理由加一条「立刻写 store」的旁路**（挂起的旧发布会把旁路写的值冲掉）。
 * 这里尤其要紧——曲线是累积量，若照 `store.getState().points` 追加，一个节流窗口内的几十点会
 * 全叠在同一个陈旧 base 上、后一条覆盖前一条 ⇒ 静默丢点（与票 08 修的「delta 叠陈旧 base」同一张脸）。
 */
function createUnderlyingPriceFeed(
  cryptoPriceTransport: CryptoPriceTransport,
): CoinFeed<UnderlyingPriceState> {
  return new CoinFeed<UnderlyingPriceState>({
    initial: () => ({ point: null, points: [] }),
    open: (key, store) => {
      const parsed = parseUnderlyingFeedKey(key);
      if (parsed === null) return () => undefined; // 键形状不对 → 不接线（别拿 NaN 当窗口边界）
      const { symbol, windowStartMs: startMs, windowEndMs: endMs } = parsed;

      /** 🔴 未发布的最新曲线。所有读改都走它，`store` 只是它的节流镜像。 */
      let working: readonly UnderlyingPricePoint[] = [];
      const publisher = createPublisher<UnderlyingPriceState>((next) => store.setState(next));
      const commit = (points: readonly UnderlyingPricePoint[]): void => {
        working = points;
        publisher.push({ point: points[points.length - 1] ?? null, points });
      };

      const off = cryptoPriceTransport.subscribe(symbol, (frame) => {
        // 帧自证 symbol；一条 socket 只承载一个 symbol，但别的 symbol 的帧漏进来时也不该被采信。
        if (frame.symbol !== symbol) return;
        let next = working;
        // 回填帧整段播种、增量帧单点追加——**同一条路径**（appendCurvePoint 自带乱序与上限纪律）。
        for (const raw of frame.points) {
          const point = projectUnderlyingPricePoint(raw);
          if (point === null) continue;
          // 窗口外的点一律不收：早于起点的是上一窗口的尾巴（回填常跨窗口边界），
          // 晚于终点的是本窗口已结束后仍在流的行情 ⇒ 曲线就此冻结（US 17）。
          if (!isWithinWindow(point, startMs, endMs)) continue;
          next = appendCurvePoint(next, point);
        }
        if (next === working) return; // 一点都没收下 → 不白发一次
        commit(next);
      });
      return () => {
        off();
        publisher.cancel();
      };
    },
  });
}

export function createPredictionRuntime(deps: PredictionRuntimeDeps): PredictionRuntime {
  const { transport } = deps;
  const priceFeed = new CoinFeed<LiveProbabilityState>({
    initial: () => ({ probability: null }),
    open: (assetId, store) => {
      // 折算推到 flush 里（而非 push 里）：BigNumber 的那份开销也随发布频率一起降下来，
      // 被丢弃的中间帧一次都不算。形态同 shared-kernel `defineCoinFeed` 的 latest 模式。
      const publisher = createPublisher<PolymarketPriceObservation>((observation) =>
        store.setState({ probability: observedProbability(observation) }),
      );
      const off = transport.subscribe(assetId, (observation) => publisher.push(observation));
      return () => {
        // cancel 会丢掉最后那份未发布的状态（≤150ms）。无所谓：末个订阅者已离场，且 CoinFeed
        // 的 reset-on-idle 随后会把整个 store 归位——留着它反而是把陈旧数据带进下一次 retain。
        off();
        publisher.cancel();
      };
    },
  });
  return {
    priceFeed,
    bookFeed: createBookFeed(deps),
    tradeFeed: createTradeFeed(transport),
    underlyingPriceFeed: createUnderlyingPriceFeed(deps.cryptoPriceTransport),
    chainReader: deps.chainReader,
    commentTransport: deps.commentTransport,
    eventTradeTransport: deps.eventTradeTransport,
  };
}
