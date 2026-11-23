import { useState, type ReactElement, type ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Check } from "lucide-react";

import type {
  HolderColumn,
  HoldersSettlement,
  PredictionHolder,
  UseTopHoldersResult,
} from "@sigla/prediction";
import { HOLDER_ROWS_COLLAPSED } from "@sigla/prediction/shell";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

import {
  avatarColorClass,
  avatarInitial,
  formatHolderShares,
  profileDisplayText,
} from "./commentFormat";

export interface HoldersPanelProps {
  /** `useTopHolders` 的整份产物（纯件：取数事实全从这里进来，组件自己不发请求）。 */
  readonly holders: UseTopHoldersResult;
  /**
   * multi 面当前选中腿的名字；其余形态 `null`（PRD R-B7）。
   *
   * 只有 multi 有多条腿可选，而选中态长在**另一个组件**（`OutcomeList`）上 ⇒ 不印这一行就不知道
   * 看的是哪条盘的榜。官网靠面上方那颗市场下拉自带这个信息，我们不复刻那颗下拉（A-20.4）。
   */
  readonly legLabel: string | null;
  /**
   * 这条腿裁决了没（`projectHoldersSettlement`，PRD R-E5）。**只装饰列 / 面板，行级字段一个不动**。
   *
   * ⚠️ 判据只认 Gamma `closed`，比侧栏结束卡那条窗口判据**晚约 4 分钟**——那段时间差是**有意的**，
   * 见 `UpDownDetailBody` 调用点的注释。
   */
  readonly settlement: HoldersSettlement;
}

/**
 * HoldersPanel — Top Holders 面的**纯渲染面**（ADR-0065 A-20.6，稿 `pc/prediction-discuss.jsx`
 * 的 `PDHolders`）。
 *
 * 两列 × 折叠 `HOLDER_ROWS_COLLAPSED` 行，一行三格：头像色块 + 名字 + 份额。**无 rank 列、无第四格**
 * （稿已删 rank；官网只在赛事版有且是头像角标）。
 *
 * **一发拉全（`limit=50`）+ 面板级单颗 `Show more` 展到尽头、不可折回**（A-20.6，推翻原「照稿 8 行、
 * 无按钮」）——上游该端点**无 `offset` 语义** ⇒ 无限滚动在我们这儿只能是假的；按钮的视觉语汇复用同块
 * 兄弟 tab `CommentsPanel` 的 `Load more`（🔴 **稿在这块没有视觉权威**：`PDHolders` 是固定 8 行、
 * 没画这颗按钮）。
 * - 🔴 **按钮不印总数**（不写 `Show all 50`）：恰好 50 行时上游静默截断、无 `hasMore` 信号 ⇒ 分不清
 *   「真的只有 50」与「被 `limit` 截断」，印一个不可信的数不如不印。
 * - 🔴 **两列不等长不收**：展开后 `[Up 50, Down 18]` 是实测常态。不对齐到短列（丢真数据，且一侧只剩
 *   1 人时另一列也只能印 1 行）、不补空行占位（编造不存在的行，且与列级空态打架）——短列下方留白。
 * - 展开是**「这个榜」的视图态**：换盘 / 换腿归零靠调用点（`HoldersTab`）的 `key`，不是本组件里的 effect。
 *
 * 相对官网**主动不做**的（A-20.7）：名字/头像不可点、不外链 polymarket.com（同 comments 的既有
 * 口径，我们没有 profile 页）· hover 卡 · taker tier 勋章 · `verified` 蓝勾 · **不印 $ 金额**
 * （上游零金额字段）。
 *
 * 四态（PRD R-E1~R-E4）：两列各 `HOLDER_ROWS_COLLAPSED` 行骨架 / **列级**空 / **整面板级**失败
 * + `Retry` / 有数据。
 * - 🔴 空是**列级不是面板级**：结束几十分钟后的 updown 面就是「一列空一列有」，面板级空态会把
 *   有数据那列整个吞掉。空列**列头照渲**、栅格不塌。
 * - 🔴 失败是**整面板级**且判据是**裸 `isError`**：一发请求覆盖两列 ⇒ 没有「只有一列失败」这种态；
 *   `CommentsPanel` 那条 `&& 列表为空` 是它 120s 轮询 + 增量拼接才需要的复合判据，本面单发拉够、
 *   无拼接、无翻页 ⇒ 没有适用面。
 * - 🔴 失败态与空态**长得不一样**（多一行标题 + 一个真按钮）：上游 5xx 与「这个盘没人持仓」是两件事，
 *   长成一个样等于把故障渲成正常空页。
 *
 * 结束态（PRD R-E6~R-E9）：**tab 照在、榜照渲、列头不改、不淡化不禁用**——衰减快照是真数据，淡化
 * 等于宣称「这里数据有问题」。多做的只有三处**装饰**：面板级注解 + 赢家列头 ✓ + 空列换口径。
 * ⚠️ 稿永远造 8 行假数据、**没画结束态** ⇒ 这三处没有视觉权威，排版由我们定、图标语汇复用同页
 * `MarketClosedCard` 的 `Check`。
 */
export function HoldersPanel({ holders, legLabel, settlement }: HoldersPanelProps): ReactElement {
  const [expanded, setExpanded] = useState(false);
  /**
   * 🔴 **截断只表达一次**：可见行在这里切完，按钮的出现条件直接问「切掉了没」——写成「某列 >
   * `HOLDER_ROWS_COLLAPSED`」就是把同一条规则用另一个算子再写一遍，改一处漏一处会得到「按钮点了
   * 不多出行」或「有行被藏却没按钮」，而两者都没有红灯。
   *
   * 骨架期两列恒空 ⇒ 一行都切不掉 ⇒ 按钮天然不出，不必再判 `isLoading`。
   */
  const visibleRows = holders.columns.map((column) =>
    expanded ? column.holders : column.holders.slice(0, HOLDER_ROWS_COLLAPSED),
  );
  const canExpand = holders.columns.some(
    (column, index) => visibleRows[index]!.length < column.holders.length,
  );
  return (
    <div className="flex flex-col gap-2.5" data-testid="prediction-holders">
      {legLabel !== null && (
        <p className="text-muted-foreground text-label m-0 truncate font-semibold">{legLabel}</p>
      )}
      {holders.isError ? (
        <HoldersFailure onRetry={holders.refetch} />
      ) : (
        <>
          {/* 🔴 注解放**面板级不放列头**：放列头两列各印一遍。骨架期也印——结算与「榜到没到」正交。 */}
          {settlement.kind === "settled" && <SettledNote />}
          <div className="grid grid-cols-2 gap-[22px]">
            {holders.columns.map((column, index) => (
              // key 走位置：这是**定长 2-tuple**，位置即身份；两侧 tokenId 反而可能同时退化成空串。
              <HoldersColumnView
                key={index}
                column={column}
                rows={visibleRows[index]!}
                loading={holders.isLoading}
                settlement={settlement}
              />
            ))}
          </div>
          {/* 展开后整颗**消失、不可折回**（同兄弟 tab 的 `Load more`）：没有「Show less」这一档。 */}
          {canExpand && (
            <Button variant="secondary" className="w-full" onClick={() => setExpanded(true)}>
              <Trans>Show more</Trans>
            </Button>
          )}
        </>
      )}
    </div>
  );
}

/**
 * 已裁决的面板级注解（PRD R-E7）。
 *
 * 🔴 **只讲机制、不声称衰减到什么程度**——我们没有赎回比例信号，「大部分赢家已离场」那种话是编的。
 */
function SettledNote(): ReactNode {
  return (
    <p
      className="text-muted-foreground text-label m-0 font-semibold"
      data-testid="prediction-holders-settled-note"
    >
      <Trans>Resolved — winners disappear from this list as they redeem.</Trans>
    </p>
  );
}

/**
 * 侧名 → 语义色类。**tone 走 `sideIndex`、不按 label 猜色**：侧名是外部串（`Yes` / `Down` / 队全称），
 * 按名字猜色在非-Yes/No 盘上必然标反——本域已复发四次（与 `CommentThreadItem` 徽章逐字同款的判据）。
 *
 * isYesNo 家族恒定不随冷暖轴翻转，updown 跟随（ADR-0139 §10）。
 */
function holderToneClass(column: Pick<HolderColumn, "sideIndex" | "isYesNo">): {
  readonly dot: string;
  readonly text: string;
} {
  const isSecondSide = column.sideIndex === 1;
  if (column.isYesNo) {
    return isSecondSide
      ? { dot: "bg-outcome-no", text: "text-outcome-no" }
      : { dot: "bg-outcome-yes", text: "text-outcome-yes" };
  }
  return isSecondSide
    ? { dot: "bg-short", text: "text-short" }
    : { dot: "bg-long", text: "text-long" };
}

/**
 * 一列 = 列头 + 折叠 `HOLDER_ROWS_COLLAPSED` 行 / 展开后该列全部行。
 */
function HoldersColumnView({
  column,
  rows,
  loading,
  settlement,
}: {
  readonly column: HolderColumn;
  /** 本列**已切好**的可见行（截断只在 `HoldersPanel` 表达一次）。 */
  readonly rows: readonly PredictionHolder[];
  readonly loading: boolean;
  readonly settlement: HoldersSettlement;
}): ReactNode {
  const tone = holderToneClass(column);
  /**
   * 赢家列头的 ✓（PRD R-E8）。
   *
   * 🔴 **比 `tokenId` 不看 label、也不看列的位置**：靠 index / 靠名字猜侧在非-Yes/No 盘上必然指错
   * 方向（本域已复发四次）。`winnerTokenId === null`（平局 / 50-50 裁决）⇒ 两列都不打，判不出就不猜。
   *
   * 空串同样**不算命中**：两侧 tokenId 一起退化成 `""` 是本文件（`key` 走位置那条）已经记着的形态，
   * 那时 `"" === ""` 会给**两列都打上 ✓**——正好是「不猜」要防的那个失败形态。
   */
  const won =
    settlement.kind === "settled" &&
    column.tokenId !== "" &&
    settlement.winnerTokenId === column.tokenId;
  /**
   * ⚠️ **这个中转变量是载重的，别内联回 `column.label`**：Lingui macro 拿表达式的**标识符名**当占位
   * 符名，内联后 msgid 会从 `{label} holders` 变成 `{0} holders` —— 换 msgid = catalog 里那条现有
   * 翻译整条失配。
   */
  const label = column.label;
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <div className="flex items-center gap-[7px] pb-2">
        <span className={cn("size-2 shrink-0 rounded-full", tone.dot)} />
        {/* 🔴 **只有模板进 catalog**（msgid `{label} holders`）——侧名是上游外部串，整串进 catalog
            等于让翻译去译队名。 */}
        <span className="text-foreground text-label truncate font-bold">
          <Trans>{label} holders</Trans>
        </span>
        {won && (
          <Check
            size={13}
            strokeWidth={3}
            className="text-foreground shrink-0"
            data-testid="prediction-holders-winner"
          />
        )}
        {/* 单位小字**恒显示**：官网是 `hidden lg:block` 窄屏隐藏，稿无响应式隐藏 ⇒ 取稿（A-20.7）。 */}
        <span className="text-muted-foreground text-caption ml-auto shrink-0 font-bold tracking-[0.05em]">
          <Trans>SHARES</Trans>
        </span>
      </div>
      <HoldersColumnBody
        column={column}
        rows={rows}
        loading={loading}
        textToneClass={tone.text}
        isSettled={settlement.kind === "settled"}
      />
    </div>
  );
}

/** 列表位的三态（骨架 / 列级空 / 行）。**拆成早返回**而不是三元链——react.md「条件渲染」那条。 */
function HoldersColumnBody({
  column,
  rows,
  loading,
  textToneClass,
  isSettled,
}: {
  readonly column: HolderColumn;
  readonly rows: readonly PredictionHolder[];
  readonly loading: boolean;
  readonly textToneClass: string;
  readonly isSettled: boolean;
}): ReactNode {
  if (loading) return <HoldersColumnSkeleton />;
  // 空态判**整列**不判可见行：可见行为空只可能是整列为空（折叠上限 ≥ 1）。
  if (column.holders.length === 0) return <HoldersColumnEmpty isSettled={isSettled} />;
  // 展开后印**这一列自己的全部行**（上游一发已拉全）：不对齐到短列、不补空行，两列各到各自尽头。
  return rows.map((holder) => (
    <HolderRow key={holder.proxyWallet} holder={holder} textToneClass={textToneClass} />
  ));
}

/**
 * 加载中 = 本列 `HOLDER_ROWS_COLLAPSED` 行骨架（**与折叠态初印行数同源**，不是第三个数——骨架行数
 * ≠ 初印行数会在落地瞬间跳一次高度）。
 *
 * ⚠️ 记账（ADR-0065 A-20.8 / PRD S3）：**骨架行数 ≠ 落地后恒是这个行数**——结束后赢家组会衰减到不足
 * 折叠上限，届时仍会缩一次。这是接受的代价，**不要补高度补偿**。
 *
 * 🔴 **不用整页 `LogoLoading`**：那是「这一页还没到」的语义，这里页到了、只差这一块（同 `CommentsPanel`）。
 */
function HoldersColumnSkeleton(): ReactNode {
  return (
    <div className="flex flex-col" data-testid="prediction-holders-skeleton">
      {Array.from({ length: HOLDER_ROWS_COLLAPSED }, (_, row) => (
        <div key={row} className="border-border flex items-center gap-[9px] border-t py-[7px]">
          <Skeleton className="rounded-control size-6 shrink-0" />
          <Skeleton className="h-3 min-w-0 flex-1" />
          <Skeleton className="h-3 w-10 shrink-0" />
        </div>
      ))}
    </div>
  );
}

/**
 * **列级**空态：只吃掉这一列的列表位，列头（圆点 + `<label> holders` + `SHARES`）照渲、栅格不塌
 * （7 天后必然只剩 1 组，缺的那列走这里）。
 *
 * 文案**分两档**（PRD R-E9）：`live` 是官网原文（**句点在串内**）；`settled` 换成「未赎回」口径
 * ——榜本就是未赎回者的榜。🔴 后者**只陈述口径、不猜原因**：该列空也可能本来就没人持仓。
 */
function HoldersColumnEmpty({ isSettled }: { readonly isSettled: boolean }): ReactNode {
  return (
    <p
      className="text-muted-foreground border-border text-label m-0 border-t py-[26px] text-center font-semibold"
      data-testid="prediction-holders-empty"
    >
      {isSettled ? <Trans>No unredeemed holders.</Trans> : <Trans>There are no holders.</Trans>}
    </p>
  );
}

/** 失败态：**真控件真 refetch**，形态对齐 `CommentsPanel` 的失败态（一行标题 + 一个按钮）。 */
function HoldersFailure({ onRetry }: { readonly onRetry: () => void }): ReactNode {
  return (
    <div
      className="flex flex-col items-center gap-2.5 py-[26px]"
      data-testid="prediction-holders-error"
    >
      <p className="text-foreground text-label m-0 font-semibold">
        <Trans>Couldn&apos;t load holders.</Trans>
      </p>
      <Button variant="outline" size="small" onClick={onRetry}>
        <Trans>Retry</Trans>
      </Button>
    </div>
  );
}

function HolderRow({
  holder,
  textToneClass,
}: {
  readonly holder: PredictionHolder;
  readonly textToneClass: string;
}): ReactNode {
  const { t } = useLingui();
  // 四档判别式 → 展示串（截地址是格式化、`Anon` 是文案，两者都归壳）。
  const display = profileDisplayText(holder.displayName, t`Anon`);
  return (
    <div className="border-border flex items-center gap-[9px] border-t py-[7px]">
      <HolderAvatar url={holder.avatarUrl} display={display} />
      {/* 🔴 单行 `truncate`，**不 `break-all`**：那条是 comments **多行气泡**的口径，本面是**定高
          表格行**——56 字符机器串（`0x92dE…-1777726296666` 那种）`break-all` 会长成 4~5 行、把同排
          两列的行高整个打乱。官网正是没截断才有「名字与数字挤在一起」的瑕疵。 */}
      <span className="text-muted-foreground text-label min-w-0 flex-1 truncate font-mono font-semibold">
        {display}
      </span>
      <span className={cn("text-label shrink-0 font-mono font-bold", textToneClass)}>
        {formatHolderShares(holder.shares)}
      </span>
    </div>
  );
}

/**
 * 头像：缺 URL **或加载失败**都落到首字母色块（复用 `commentFormat` 那两个 helper，稿也是色块）。
 *
 * 🔴 **手写 `<img onError>`、禁 Radix `Avatar`**（PRD R-D6）：Radix 的加载态在 jsdom 里永远停在
 * idle（图根本不加载）⇒ 它恒渲 fallback、恒不渲 `<img>`，「缺图出占位」这条闸会**恒绿**——本域
 * game 卡那票已经栽过一次，`CommentMediaImage` 也是同一条判据下手写的。
 */
function HolderAvatar({
  url,
  display,
}: {
  readonly url: string | null;
  readonly display: string;
}): ReactNode {
  const [failed, setFailed] = useState(false);
  if (url === null || failed) {
    return (
      <span
        className={cn(
          "text-foreground rounded-control text-caption flex size-6 shrink-0 items-center justify-center font-mono font-extrabold",
          avatarColorClass(display),
        )}
        data-testid="prediction-holder-avatar-fallback"
      >
        {avatarInitial(display)}
      </span>
    );
  }
  return (
    <img
      src={url}
      alt=""
      onError={() => setFailed(true)}
      className="rounded-control size-6 shrink-0 object-cover"
      data-testid="prediction-holder-avatar"
    />
  );
}
