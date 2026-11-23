import {
  useEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";
import { Trans } from "@lingui/react/macro";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { Link, useParams, useSearch } from "@tanstack/react-router";
import { ArrowDown, ArrowUp, ChevronDown, Minus } from "lucide-react";

import { useSeriesWindows, type CryptoCadence, type WindowInstance } from "@sigla/prediction";
import {
  eventBySlugQueryOptions,
  liveInstanceSlug,
  resolveStripViewportOrigin,
  sliceInstanceChips,
  sliceInstanceMoreMenu,
  sliceInstancePastMenu,
  sliceInstancePills,
} from "@sigla/prediction/shell";
import { cn } from "@sigla/uikit";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";
import { Separator } from "@sigla/uikit/ui/separator";

import { useLocaleLang } from "@/platform/i18n/localeStore";

import { useNowMs } from "../useNowMs";
import type { UpDownMarketSearch } from "./updownChartView";
import { formatWindowChipLabel } from "./windowChipLabel";

interface InstanceStripProps {
  /** 本页那个窗口（Anchor instance）的 slug——**只决定哪一格高亮**，不决定排哪些格。 */
  readonly anchorSlug: string;
  /** cadence facet，决定标签形态（daily 出日期、其余出时刻）。 */
  readonly cadence: CryptoCadence | null;
}

/**
 * InstanceStrip — 图表下方的**窗口切换条**（票 03/04/05 + strip-viewport 票 02，PRD D1/B10/D9b）：
 * `Past▾` + 左段 `-6..-3` 四个胜负 pill + 右段 `-2 · -1 · 原点 · +1` 四个时间 chip + `More▾`。
 * 四段全部相对 **Viewport origin（视口原点）** 切，原点恒居 chip 段第 3 格 ⇒ 上一窗与下一窗
 * 永远同时可见（US 9/16），而 pill 段把「最近几盘怎么走的」一眼交代完（US 1/2）。
 *
 * 🔴 **原点 ≠ 锚**（strip-viewport PRD D2/D6/D7，supersedes 旧 D8a/D8c）：从前四段相对 Anchor 切
 * ⇒ 点一格 = 路由导航 = 换锚 = 整行重切，用户点的那一格在他手指底下变成了别的窗口、选中态跑回第 3 格。
 * 拆开之后 **锚只决定哪一格高亮（逐格比 slug，pill 段同样比）、原点决定排哪些格**；原点什么时候换
 * 由域层 `resolveStripViewportOrigin` 一处答完（三分支散进壳就是三处各自的记性）。
 *
 * 🔴 **四段不相交且方向同为 oldest→newest**——这是主动订正官网的两个 bug（它的 pill 是 `-3..-6` 且
 * newest→oldest ⇒ 第 `-3` 格被渲染两次）。不相交**与不遗漏**都由域层切片保证并被单测钉死：
 * `Past▾ ∪ pill ∪ chip ∪ More▾` 恰好等于端点返回集本身。
 *
 * - **点一格 = 路由导航到兄弟 slug**（D1）：每个窗口本来就是独立 event ⇒ 整页（标题 / Price to Beat /
 *   图 / 盘口 / 票据）由既有 `useEventBySlug → projectDetailView` 管线自动跟着变，**新增状态机 = 0**。
 * - **预取由本行自己发**（Addendum 12）：相邻 ±1 挂载即预取 + 每一格 hover/focus 预取
 *   ⇒ 点下去命中缓存、**零请求零等待**。🔴 以前这里写的是 `preload="intent"`，而**详情路由没有
 *   loader** ⇒ 那个 prop 从上线起对 event 数据就是空操作（只预热早已加载的 lazy chunk）。
 *   预取与读取共用 `eventBySlugQueryOptions`，不许在这里手拼 queryKey。
 * - **只排真实返回的格子**（D8b，切片在域层）：gamma 没返的窗根本不占位——绝不出现点了落到
 *   "Market not found" 的格子（本仓刚栽过这个跟头）。**下拉为空就不渲染那个按钮**，不给一个
 *   点开是空的 `More▾`（daily 档它恒空，是正确行为不是缺陷）。
 * - **红点由客户端逐秒派生**（B7）：服务端只给 `endMs`；`live: boolean` 一旦烘进缓存快照就会馊。
 * - **只有相邻两格挂 `preload="intent"`**（B9）：全预取 = 25 份 event 白拉。路由全局默认是 intent，
 *   故其余格子要**显式关掉**。
 * - **窄屏 pill + chip 合成一条可横滚的带**（D9b）：时间轴本来就是线性带，横滚是它的自然形态
 *   ⇒ 不做第二套折叠布局。两个下拉**留在带外**，横滚到哪都够得着。
 *
 * 取不到 / 锚不在返回集里 → 域层给空切片 ⇒ **整行安静地不出现**，图 / 盘口 / 下单照常（US 32/33）。
 */
export function InstanceStrip({ anchorSlug, cadence }: InstanceStripProps): ReactElement | null {
  const { locale } = useParams({ from: "/$locale" });
  /**
   * 当前视图档，**原样转发进每一格的 `search`**（票 07 / D9c，US 23）：切窗是真路由导航，
   * 不带上它的话每点一格视图就被打回默认 `price`——而回看历史窗时 Price 档是一张结算卡。
   * 这里不做归一（`undefined` 即默认档，TanStack 序列化时丢弃）：路由的 `validateSearch` 已经是
   * 唯一那道闸，壳再判一次就是第二份真相。
   */
  const search = useSearch({ from: "/$locale/prediction_/markets/$eventSlug" });
  const nowMs = useNowMs();
  const bandRef = useRef<HTMLDivElement | null>(null);
  const anchorRef = useRef<HTMLAnchorElement | null>(null);

  /**
   * **Viewport origin 存在这里**（PRD D6）：它是「从 props（锚）推出来的状态」⇒ 用**渲染期调整 state**
   * 那个模式配同值 guard（本仓已知渲染期 `setState` 没有同值 bailout），不写成 effect——effect 会让
   * 行先按旧原点渲一帧再跳。
   *
   * 已核前提：详情页无 Suspense、`useEventBySlug` 走 `keepPreviousData` ⇒ 切窗时组件树不卸载，
   * 这份组件态活得过路由导航。真被卸载时原点丢失、行回到锚的邻域——**后果是「行复位」不是「行错乱」**。
   */
  const [viewport, setViewport] = useState({ originSlug: anchorSlug, epoch: 0 });
  /**
   * 取数与预取的基准同样是**原点**（PRD D10）：服务端按它算 ±12 个兄弟窗。深度不变，不新增缓存机制；
   * 边缘推进换 queryKey 那一下由 hook 自带的 `keepPreviousData` 兜着，行不会塌。
   */
  const instances = useSeriesWindows({ slug: viewport.originSlug, cadence });
  const origin = resolveStripViewportOrigin({
    instances,
    previousOriginSlug: viewport.originSlug,
    anchorSlug,
  });
  /**
   * 🔴 **视口世代（epoch）只在 `reset` 那一档 +1**（票 03 / PRD D9）：窄屏那条带据此分两档——
   * 换了一批格子（首次 / 深链 / 下拉里选 / `Go to live` 越界）才值得把选中项**居中**，
   * 普通点击与边缘推进只做最小滚动。**位移理由是域层算出来的**，壳不拿新旧 slug 反推
   * （那就是把 D3 那条规则抄第二份）。
   */
  if (origin.movement !== "hold") {
    setViewport({
      originSlug: origin.slug,
      epoch: viewport.epoch + (origin.movement === "reset" ? 1 : 0),
    });
  }

  const chips = sliceInstanceChips(instances, origin.slug);
  // 原点前第 6~3 个窗（返回集缺格时同样只排真实存在的）。
  const pills = sliceInstancePills(instances, origin.slug);
  // 行上放不下的全进两个下拉（各自为空就不渲染那个按钮）。
  const pastMenu = sliceInstancePastMenu(instances, origin.slug);
  const moreMenu = sliceInstanceMoreMenu(instances, origin.slug);
  // Live instance 在**全集**上判（`endMs > now` 中最早的那个），不是在四格切片上——
  // 锚在很久以前时，live 窗根本不在这一行里，那时四格都不该亮红点。
  const liveSlug = liveInstanceSlug(instances, nowMs);
  const prefetchEvent = useEventPrefetch();
  /** 行上真实排着的 8 格（pill 段 + chip 段，oldest→newest）——预取与测量都以它为准。 */
  const row = [...pills, ...chips];
  useAdjacentPrefetch(row, anchorSlug);
  /**
   * 🔴 带的测量信号 = **行上真实排了哪几格**，不是 `anchorSlug`：取数回来之前整行渲成 `null`
   * ⇒ 那时 ref 全空、测量什么都做不了，而锚从头到尾没变过 ⇒ 只认锚的话居中与渐隐**一次都不会跑**
   * （e2e 抓到的正是这一条：挂载后 `scrollLeft` 恒为 0）。
   */
  const bandKey = row.map((w) => w.slug).join("|");
  const bandMaskClass = useScrollBand(bandRef, anchorRef, bandKey, anchorSlug, viewport.epoch);

  if (chips.length === 0) return null;

  return (
    /* 无 aria-label：每个 chip 自己就是带可读文本的链接，且 landmark 要新增一条 catalog 文案
       ——而 `lingui extract` 会连带重写全仓 9 个 locale 的 `#:` 引用（本仓有前科），不为一个
       可省的 label 付那笔 diff。
       `w-full sm:flex-1`：窄屏独占一行（`Price | Prob` 被挤到下一行），宽屏与它同排并吃掉余量。 */
    <div
      className="flex w-full min-w-0 items-center gap-1.5 sm:flex-1"
      data-testid="instance-strip"
    >
      {pastMenu.length > 0 && (
        <WindowMenu
          label={<Trans>Past</Trans>}
          items={pastMenu}
          locale={locale}
          cadence={cadence}
          search={search}
          onPrefetch={prefetchEvent}
          testId="instance-past-menu"
        />
      )}
      <div
        ref={bandRef}
        className={cn(
          // `min-w-0` 是横滚的开关：flex 项默认 `min-width:auto` ⇒ 撑到内容宽而不是缩到可用宽，
          // 那样就永远不会溢出、也就永远滚不起来。**不给 `flex-1`**：带只占内容宽，
          // `More▾` 才紧跟在 chip 后面（余量留给行尾的 `Price | Prob`，设计稿即此形态）。
          // 🔴 `py-1 -my-1` 不是留白是**给选中环留地方**：`overflow-x-auto` 会让 `overflow-y`
          // 从 `visible` 计算成 `auto` ⇒ 带的内容盒恰好 30px = 一格高，选中 pill 的 `ring-2`
          // （向外 2px）上下各被裁掉。负外边距把这 4px 还回去，行高与邻居对齐一律不变。
          "scrollbar-hide relative -my-1 flex min-w-0 items-center gap-1.5 overflow-x-auto py-1",
          bandMaskClass,
        )}
        data-testid="instance-strip-band"
      >
        {pills.map((pill) => (
          <OutcomePill
            key={pill.slug}
            instance={pill}
            // 锚可以落在 pill 段（点了一个胜负 pill 时）⇒ 选中态与测量把手都要认得它。
            isAnchor={pill.slug === anchorSlug}
            anchorRef={anchorRef}
            locale={locale}
            cadence={cadence}
            search={search}
            onPrefetch={prefetchEvent}
          />
        ))}
        {/* 两段之间的视觉分隔：pill 是「已判完的过去」，chip 是「可去的时间轴」——读者要一眼分清。 */}
        {pills.length > 0 && <Separator orientation="vertical" className="h-4 shrink-0" />}
        {chips.map((chip) => {
          const isAnchor = chip.slug === anchorSlug;
          const isLive = chip.slug === liveSlug;
          return (
            <Link
              key={chip.slug}
              // 选中项要在挂载与切窗后自动滚到可视区中央（US 37）⇒ 测量用的把手挂在它身上。
              ref={isAnchor ? anchorRef : undefined}
              to="/$locale/prediction/markets/$eventSlug"
              params={{ locale, eventSlug: chip.slug }}
              search={search}
              // 🔴 换锚不是「去过别的地方」⇒ 不把页面弹回顶部（图在页面中段，判据同 `?view` 那条）。
              resetScroll={false}
              // hover / 键盘聚焦即预取（锚自己已在缓存里且 staleTime 内 ⇒ 那一发是空操作，不特判）。
              onMouseEnter={() => prefetchEvent(chip.slug)}
              onFocus={() => prefetchEvent(chip.slug)}
              className={cn(
                STRIP_CHIP_CLASS,
                "gap-1.5 tabular-nums",
                isAnchor
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:bg-fill-2 hover:text-foreground",
              )}
              data-testid="instance-chip"
              data-slug={chip.slug}
              data-anchor={isAnchor ? "true" : undefined}
              {...(isAnchor ? { "aria-current": "page" as const } : {})}
            >
              {isLive && (
                <>
                  <span
                    className="bg-short size-1.5 animate-pulse rounded-full"
                    data-testid="instance-chip-live-dot"
                  />
                  <span className="sr-only">
                    <Trans>LIVE</Trans>
                  </span>
                </>
              )}
              {formatWindowChipLabel(chip.endMs, cadence)}
            </Link>
          );
        })}
      </div>
      {moreMenu.length > 0 && (
        <WindowMenu
          label={<Trans>More</Trans>}
          items={moreMenu}
          locale={locale}
          cadence={cadence}
          search={search}
          onPrefetch={prefetchEvent}
          testId="instance-more-menu"
        />
      )}
    </div>
  );
}

/**
 * 把一个兄弟窗的 event 提前拉进 React Query 缓存。
 *
 * 🔴 **必须走包导出的 `eventBySlugQueryOptions`**：预取方自拼 queryKey / staleTime，与 `useEventBySlug`
 * 一漂就变成「预取了 A、页面读 B」——预取静默失效，**屏上没有任何红灯**，只是又慢回去了。
 *
 * `prefetchQuery` 自带「缓存里还新鲜就不发」的语义 ⇒ 重复 hover 同一格不会重复打 gamma。
 */
function prefetchEventInto(queryClient: QueryClient, slug: string, locale: string): void {
  void queryClient.prefetchQuery(eventBySlugQueryOptions(slug, locale));
}

/** hover / focus 用的预取回调（每一格都挂）。 */
function useEventPrefetch(): (slug: string) => void {
  const queryClient = useQueryClient();
  const locale = useLocaleLang();
  return (slug: string) => prefetchEventInto(queryClient, slug, locale);
}

/**
 * **锚在行上的左右邻居**两格挂载即预取——不等 hover。
 *
 * 判据同 B9 当年那条的另一半：B9 否掉的是「25 格全预取」（白拉 ~165 KB），不是「预取」本身。
 * 左右邻居是时间轴上唯一有把握的下一步（上一窗 / 下一窗），2 发 × 6.6 KB 换来的是点下去 **0 ms**。
 * 其余格子与两个下拉一律靠 hover——用户的手指本来就会先经过它们。
 *
 * 🔴 **"相邻"按 `row`（pill 段 + chip 段）算，不是按 chip 段算**（PRD D11）：锚现在可能落在 pill 上
 * （点了一个胜负 pill），只认 chip 段的话 `anchorIndex` 恒 −1 ⇒ 那一发**静默失效**，线上无红灯、
 * 只是又慢回去了。
 *
 * 暖缓存是副作用不是渲染 ⇒ effect 是这类的正解。两条依赖都必须是**稳定值**，因为本行随
 * `useNowMs` 每秒重渲：`queryClient` 由 RQ 保证同一实例，邻居取拼好的字符串（数组每次都是新对象）
 * ⇒ 窗口滚动换了邻居（15s 轮询）才重跑，同一组邻居不重复发。
 */
function useAdjacentPrefetch(row: readonly WindowInstance[], anchorSlug: string): void {
  const queryClient = useQueryClient();
  const locale = useLocaleLang();
  const anchorIndex = row.findIndex((cell) => cell.slug === anchorSlug);
  const adjacentKey = (anchorIndex === -1 ? [] : [row[anchorIndex - 1], row[anchorIndex + 1]])
    .filter((cell): cell is WindowInstance => cell !== undefined)
    .map((cell) => cell.slug)
    .join("|");
  useEffect(() => {
    if (adjacentKey === "") return;
    adjacentKey.split("|").forEach((slug) => prefetchEventInto(queryClient, slug, locale));
  }, [queryClient, adjacentKey, locale]);
}

/**
 * 一格「胶囊」的几何——chip 与两个下拉触发器**同一条**（它们在视觉上就是一行里等高的格子；
 * 分开写等于把行高交给三处各自的记性）。颜色/选中态各自叠加，不进这条。
 */
const STRIP_CHIP_CLASS =
  "inline-flex h-[30px] shrink-0 items-center rounded-full px-3 text-label font-bold whitespace-nowrap transition-colors";

/**
 * 两端渐隐的四态掩码（渐隐宽 24px ≈ 半个 pill：够表达「还有内容」又不吃掉一整格）。
 *
 * 🔴 **必须是字面量类名**：Tailwind 是扫源码文本生成 CSS 的，把 `24px` 拼进模板字符串
 * 会让这四条类**一条都不生成**（页面上没有红灯，只是渐隐悄悄失效）。
 */
const FADE_MASK = {
  none: "",
  start: "[mask-image:linear-gradient(to_right,transparent,black_24px)]",
  end: "[mask-image:linear-gradient(to_right,black_calc(100%-24px),transparent)]",
  both: "[mask-image:linear-gradient(to_right,transparent,black_24px,black_calc(100%-24px),transparent)]",
} as const;

/**
 * 横滚带的两件事：**自动滚动**（分两档）+ **两端按真实滚动位置渐隐**（D9b / US 20~22 / 37）。
 *
 * 🔴 **自动滚动按「位移理由」分两档**（票 03 / PRD D9）——从前只有「每次锚变就居中」一档，
 * 那是大佬报的那个 bug 在小屏上的同一个病：点一格 ⇒ 锚变 ⇒ 带重新居中 ⇒ 内容在手指底下滑走。
 *
 * | 触发 | 做什么 |
 * |---|---|
 * | **视口重算**（首次渲出 / 深链 / 下拉里选 / `Go to live` 越界，`viewportEpoch` 变） | 选中项**居中** |
 * | **普通点击 / 边缘推进** | 只在选中项**不可见**时做**最小滚动**把它露出来，**不居中** |
 * | **带宽变化**（转屏 / 侧栏收放） | 重新居中 + 重算渐隐（维持现状） |
 *
 * 判据是**位移量要与位移理由匹配**：换了一批格子才值得居中；点一格最多滚出必要的那几十像素。
 *
 * - 滚动直接写 `scrollLeft` 而不是 `scrollIntoView`：后者会连**祖先**一起滚（整页可能跟着跳），
 *   而我们只想动这一条带。
 * - 渐隐**不常开**：常开会把没滚动时的第一个 pill 也淡掉，那是在骗用户「左边还有」。
 *   滚动位置只能测不能在 render 期算 ⇒ 测量结果进 state 是这类的正解（不是「派生进 state」）。
 *
 * 🔴 **两个 ref 由调用方 `useRef` 造好传进来、本 hook 不返回 ref**：hook 返回一个「装着 ref 的对象」
 * 会让 React Compiler 把 `band.ref` 判成「render 期访问 ref」而**整个组件掉出自动记忆化**——
 * 而这一行随 `useNowMs` 每秒重渲，那是实打实的代价（react-doctor 当场抓到过）。
 */
function useScrollBand(
  bandRef: RefObject<HTMLDivElement | null>,
  anchorRef: RefObject<HTMLAnchorElement | null>,
  bandKey: string,
  anchorSlug: string,
  viewportEpoch: number,
): string {
  const [edges, setEdges] = useState<keyof typeof FADE_MASK>("none");
  /**
   * 已经为哪一代视口居过中。`null` = 一次都没有（行还没渲出来时 effect 只能空跑）。
   *
   * 🔴 **不能只把 `viewportEpoch` 列进依赖了事**：取数回来之前整行渲成 `null`、带根本不存在
   * ⇒ 那一跑什么都测不了，而世代号从头到尾没变过 ⇒ 首次居中一次都不会发生（本仓栽过一次，
   * 当时的表现是挂载后 `scrollLeft` 恒为 0）。所以依赖仍认 `bandKey`，靠这个 ref 分辨
   * 「这一代还没居过中」与「居过了，这次只是换了个高亮格」。
   */
  const centeredEpochRef = useRef<number | null>(null);

  useEffect(() => {
    const band = bandRef.current;
    if (band === null) return;
    const syncEdges = (): void => {
      const overflow = band.scrollWidth - band.clientWidth;
      const left = band.scrollLeft;
      // 1px 容差：亚像素布局下 `scrollLeft` 到不了整数端点。
      setEdges(
        overflow <= 1 ? "none" : left <= 1 ? "end" : left >= overflow - 1 ? "start" : "both",
      );
    };
    const center = (): void => {
      const anchor = anchorRef.current;
      if (anchor === null) return;
      // 带是 `relative` ⇒ 它就是 chip 的 `offsetParent`，`offsetLeft` 直接是带内坐标。
      band.scrollLeft = anchor.offsetLeft - (band.clientWidth - anchor.offsetWidth) / 2;
    };
    /**
     * 最小滚动：选中项已经整个在可视区里就**一个像素都不动**，否则只滚到它刚好贴边为止。
     * 渐隐那 24px 刻意不补——那是「还有更多」的提示，不是遮挡；补进来就等于点一格照样滚，
     * 而「点了不动」正是本票的判据本身。
     */
    const reveal = (): void => {
      const anchor = anchorRef.current;
      if (anchor === null) return;
      const start = anchor.offsetLeft;
      const end = start + anchor.offsetWidth;
      if (start < band.scrollLeft) band.scrollLeft = start;
      else if (end > band.scrollLeft + band.clientWidth) band.scrollLeft = end - band.clientWidth;
    };
    if (centeredEpochRef.current === viewportEpoch) reveal();
    else {
      center();
      centeredEpochRef.current = viewportEpoch;
    }
    syncEdges();
    band.addEventListener("scroll", syncEdges, { passive: true });
    // 🔴 带宽变了（转屏 / 侧栏收放）要**重新居中再重算渐隐**：旧的 `scrollLeft` 在新宽度下既不居中、
    //    端点判断也可能翻面。只重算渐隐是不够的——实机把窗口从宽拖窄，选中项会漂出可视区。
    // 🔴 **必须自己比宽度**：`observe()` 本身就会立刻回调一次，而 effect 每次换锚都重挂
    //    ⇒ 不比就等于「每次点击都居中」，两档白拆（这条没有红灯，只是 bug 悄悄回来）。
    let observedWidth = band.clientWidth;
    const observer = new ResizeObserver(() => {
      if (band.clientWidth === observedWidth) return;
      observedWidth = band.clientWidth;
      center();
      syncEdges();
    });
    observer.observe(band);
    return () => {
      band.removeEventListener("scroll", syncEdges);
      observer.disconnect();
    };
    // 两个 ref 都是 `useRef` 的稳定对象，列进来只为让 exhaustive-deps 闭嘴，不会造成重挂；
    // `anchorSlug` 单独列一条：格子集合不变而选中格变了（点一格、相邻窗到期）也要重新判一次可见性。
  }, [bandRef, anchorRef, bandKey, anchorSlug, viewportEpoch]);

  return FADE_MASK[edges];
}

/**
 * 胜负 → 图标 / 语义色 / 可读词，**一张表定死**（否则同一个 cascade 要在图标、色、可访问名、
 * `data-outcome` 四处各写一遍，改一处漏三处）。色走 token（`long`/`short`），不写死 hex。
 *
 * 🔴 `none` = 未结算（`outcomePrices` 不满足 D6 双条件）⇒ 中性横杠 + **不给胜负词**：
 * 不拿最后成交价瞎猜方向（US 8）。未来窗在下拉里同样是这一档——它还没有结果，说「没有」是诚实的。
 */
const PILL_VIEW = {
  up: {
    Icon: ArrowUp,
    ink: "text-long",
    tone: "bg-long/15 text-long hover:bg-long/25",
    label: <Trans>Up</Trans>,
  },
  down: {
    Icon: ArrowDown,
    ink: "text-short",
    tone: "bg-short/15 text-short hover:bg-short/25",
    label: <Trans>Down</Trans>,
  },
  none: {
    Icon: Minus,
    ink: "text-muted-foreground",
    tone: "bg-fill-2 text-muted-foreground hover:bg-fill-2/70",
    label: null,
  },
} as const;

interface OutcomePillProps {
  readonly instance: WindowInstance;
  /** 本页正在展示的就是这一盘（锚落在 pill 段）。 */
  readonly isAnchor: boolean;
  /** 选中项居中用的测量把手（只有选中那一格挂）。 */
  readonly anchorRef: RefObject<HTMLAnchorElement | null>;
  readonly locale: string;
  readonly cadence: CryptoCadence | null;
  /** 本页的 search 态，原样转发给兄弟窗（`?view=` / `?side=` 跟着用户走，US 23）。 */
  readonly search: UpDownMarketSearch;
  readonly onPrefetch: (slug: string) => void;
}

/**
 * 一个胜负 pill：圆形、**图标即方向**（绿 ↑ / 红 ↓），点了与 chip 一样导航到那个窗口（票 04）。
 *
 * **不挂载即预取**（那只给相邻两格），但 hover 预取——手指经过它就已经暖上了。
 *
 * 🔴 **选中态是描边环、不是反色实心**（strip-viewport PRD D8）：底色 / 箭头 / 语义色全不动。
 * 反色会把**恰好是你正在看的那一盘**的涨跌色抹掉——「我在看哪盘」与「那盘赢没赢」必须同时读得到。
 */
function OutcomePill({
  instance,
  isAnchor,
  anchorRef,
  locale,
  cadence,
  search,
  onPrefetch,
}: OutcomePillProps): ReactElement {
  const key = instance.outcome ?? "none";
  const { Icon, tone, label } = PILL_VIEW[key];
  return (
    <Link
      ref={isAnchor ? anchorRef : undefined}
      to="/$locale/prediction/markets/$eventSlug"
      params={{ locale, eventSlug: instance.slug }}
      search={search}
      resetScroll={false}
      onMouseEnter={() => onPrefetch(instance.slug)}
      onFocus={() => onPrefetch(instance.slug)}
      className={cn(
        "inline-flex size-[30px] shrink-0 items-center justify-center rounded-full transition-colors",
        tone,
        isAnchor && "ring-foreground ring-2",
      )}
      data-testid="instance-pill"
      data-slug={instance.slug}
      data-outcome={key}
      data-anchor={isAnchor ? "true" : undefined}
      {...(isAnchor ? { "aria-current": "page" as const } : {})}
    >
      <Icon size={14} strokeWidth={3} aria-hidden="true" />
      {/* 可访问名：时间 + 胜负（图标本身对读屏是哑的）。时间走 `Intl` 不进 catalog（时间不是文案）。 */}
      <span className="sr-only">
        {formatWindowChipLabel(instance.endMs, cadence)}
        {label && <> {label}</>}
      </span>
    </Link>
  );
}

interface WindowMenuProps {
  readonly label: ReactNode;
  /** 该下拉吃下的全部窗口，oldest→newest。**调用方保证非空**（空就不渲染这个按钮）。 */
  readonly items: readonly WindowInstance[];
  readonly locale: string;
  readonly cadence: CryptoCadence | null;
  /** 本页的 search 态，原样转发给兄弟窗（同 `OutcomePill`）。 */
  readonly search: UpDownMarketSearch;
  readonly onPrefetch: (slug: string) => void;
  readonly testId: string;
}

/**
 * `Past▾` / `More▾` —— 行上放不下的窗口收进这里（B10，**不分页**：分页会把一个导航控件变成一个数据面）。
 *
 * 条目复用 pill 那张 `PILL_VIEW` 表出图标 + 语义色，再跟上时间标签；点一条与 chip 同义（导航到那个窗口）。
 * 走 uikit `DropdownMenu`（Radix）**不手写浮层**——定位 / 焦点陷阱 / Esc / 外点关闭 / 键盘导航全在里面，
 * 内容超高时它自带 `overflow-y-auto`。
 *
 * 🔴 **别以为「不在弹窗里就不吃 `react-remove-scroll` 掐滚轮那个坑」**：Radix `DropdownMenu` 默认
 * `modal` ⇒ **它自己就挂了一份 `RemoveScroll`**，与有没有 Dialog 祖先无关。这里能滚是因为锁的节点
 * 就是浮层本身（滚在锁内被放行），不是因为没上锁——判据只有那条红绿环
 * （`updown-instance-strip.spec.ts`「`More▾` 长列表能用滚轮滚」，用 `page.mouse.wheel`；
 * 键盘 ↓ 与拖滚动条在 bug 存在时照样绿）。本仓已在 `PopoverContent` 上栽过一次。
 */
function WindowMenu({
  label,
  items,
  locale,
  cadence,
  search,
  onPrefetch,
  testId,
}: WindowMenuProps): ReactElement {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          STRIP_CHIP_CLASS,
          "text-muted-foreground hover:bg-fill-2 hover:text-foreground data-[state=open]:bg-fill-2 data-[state=open]:text-foreground cursor-pointer gap-1",
        )}
        data-testid={testId}
      >
        {label}
        <ChevronDown size={13} strokeWidth={2.5} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-[9rem]">
        <DropdownMenuGroup>
          {items.map((item) => {
            const key = item.outcome ?? "none";
            const { Icon, ink, label: outcomeLabel } = PILL_VIEW[key];
            return (
              <DropdownMenuItem
                key={item.slug}
                asChild
                data-testid="instance-menu-item"
                data-slug={item.slug}
                data-outcome={key}
              >
                {/* 下拉里的条目同样 hover 预取——下拉里点得到的条目**必然先被 hover 过**
                    （键盘导航走 `onFocus`），命中率反而是全行最高的那一档。 */}
                <Link
                  to="/$locale/prediction/markets/$eventSlug"
                  params={{ locale, eventSlug: item.slug }}
                  search={search}
                  resetScroll={false}
                  onMouseEnter={() => onPrefetch(item.slug)}
                  onFocus={() => onPrefetch(item.slug)}
                  className="text-label cursor-pointer font-mono font-semibold tabular-nums"
                >
                  <Icon className={cn("size-3.5", ink)} strokeWidth={3} aria-hidden="true" />
                  {formatWindowChipLabel(item.endMs, cadence)}
                  {outcomeLabel && <span className="sr-only"> {outcomeLabel}</span>}
                </Link>
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
