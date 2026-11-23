/**
 * holdersColumns — Top Holders 面的**锚**：给定一种详情视图 + 当前选中腿，产出「看哪个 market 的哪两侧」
 * （ADR-0065 A-20.4 · PRD R-B1~R-B4）。
 *
 * 🔴 **零投影字段改动**——两列要的原料 domain 里早就有：`DetailOutcomeRow` 行上自带 `conditionId` +
 * 两侧 `tokenId`，`OutcomeTokenIndex`（为 comments 徽章造的那张表）给 `label` / `sideIndex`，两者都
 * **已透传到两个详情视图**。本文件只是把它们拼成榜单的锚。
 *
 * 🔴 **`label` / `sideIndex` 一律查 `outcomeTokenIndex`，一张表管到底**：`DetailOutcomeRow.yes.label`
 * 是同一事实的第二个副本，两处口径必漂；updown 视图更是压根没有行 label（两侧只有裸 tokenId）。
 *
 * 🔴 **tone 走 `sideIndex`、不按 label 猜色**（与 `holderBadges` 逐字同款的教条）：侧名是外部串
 * （`Yes` / `Down` / 队名），按名字猜色在非-Yes/No 盘上必然标反——本域已复发四次。
 *
 * 榜单锚 = `activeRow`（`pickedRow ?? headline`），**不复刻官网的市场下拉**：既有的 `OutcomeList`
 * 点哪条腿换哪条，是同一语义的另一种控件，零新控件零新状态。
 */
import type {
  DetailOutcomeRow,
  EventDetailView,
  PredictionDetailView,
  UpDownDetailView,
} from "./eventDetail";
import type { OutcomeTokenIndex } from "./outcomeTokenIndex";

/** 一列的锚：**哪个 token 的榜**，以及列头怎么渲（label 原样不译 / tone 走 sideIndex）。 */
export interface HoldersColumnRef {
  /** clobTokenId —— 与 `/holders` 响应里的 `group.token` join 的**唯一**键。 */
  readonly tokenId: string;
  /** 侧名，**原样不译**（`Yes` / `Down` / 队全称 / `<盘名> - Yes`）。 */
  readonly label: string;
  /** 该 token 在它自己那条腿内的位次（0 = 首侧）。**只服务取色**，不参与任何算术、不当 side 用。 */
  readonly sideIndex: number;
  /**
   * 该 token 所属 market 是否 `isYesNo`。ADR-0139 §10：壳据此在固定色（Yes/No）与跟随
   * 冷暖轴（Up/Down）之间选族，不看 `sideIndex`、不猜 `label`。
   */
  readonly isYesNo: boolean;
}

/** 榜单的锚：一个 market（`conditionId`，取数键）+ **恒 2 列**。 */
export interface HoldersColumnsRef {
  /**
   * CTF `conditionId` —— `/holders` 的**唯一**过滤键。缺失 → `""`，调用方按「不取数」处理
   * （`useTopHolders` 的 `enabled` 就吃这一条）。
   */
  readonly conditionId: string;
  /** 恒 2 列、tuple 类型：**列缺失表达为 `holders: []`，而不是少一个元素**（PRD R-B4）。 */
  readonly columns: readonly [HoldersColumnRef, HoldersColumnRef];
}

/**
 * view kind → 该 kind 的具体视图类型。存在的唯一理由是让下面那张表的每个 entry **拿到已窄化的入参**，
 * 而不必在函数体里把联合再判一遍。
 */
type DetailViewByKind = {
  readonly binary: EventDetailView;
  readonly multi: EventDetailView;
  readonly game: EventDetailView;
  readonly updown: UpDownDetailView;
};

/**
 * **view kind 的对称表**（ADR-0065 A-20.4）。
 *
 * 🔴 存在的唯一理由是编译期闸：**新增一种详情视图而忘了接持仓榜 ⇒ 这里少一个 key ⇒ TS2741**。本域
 * 「列表面加了形态、详情面没跟」的 `Market not found` 已复发四次，这道闸是为第五次准备的。
 *
 * 🔴 **不复用 `DETAIL_BY_CARD_KIND`**：那张键的是 card kind（event → view），这张键的是 **view kind**
 * （view → 面板），漏接的失败形态不同。
 */
const HOLDERS_COLUMNS_BY_VIEW_KIND: {
  readonly [K in PredictionDetailView["kind"]]: (
    view: DetailViewByKind[K],
    activeRow: DetailOutcomeRow | null,
  ) => HoldersColumnsRef;
} = {
  binary: eventColumns,
  multi: eventColumns,
  game: eventColumns,
  updown: upDownColumns,
};

/**
 * 详情视图 + 当前选中腿 → 榜单的锚。
 *
 * 🔴 **签名必须是 `(view, activeRow)`**：`binary` / `multi` / `game` 的锚是**壳态** `activeRow`
 * （`pickedRow ?? headline`）、不在 view 上；updown 分支忽略它（单腿面恒该腿）。**别为了签名干净把
 * 入参归一成 `{conditionId, sides}`**——那样 kind 这根轴就消失了，上面那道编译期闸跟着整个删掉。
 *
 * @param activeRow 壳里选中的那条腿；`null` ⇒ 回落 `headline`（= 默认锚，与票据默认选中同一条）。
 */
export function projectHoldersColumns(
  view: PredictionDetailView,
  activeRow: DetailOutcomeRow | null,
): HoldersColumnsRef {
  // 窄化只在这里做一次，表只负责「四个 key 必须齐」那道闸。
  return view.kind === "updown"
    ? HOLDERS_COLUMNS_BY_VIEW_KIND.updown(view, activeRow)
    : HOLDERS_COLUMNS_BY_VIEW_KIND[view.kind](view, activeRow);
}

/** `binary` / `multi` / `game`：锚 = 选中腿（缺省回落 headline），两列 = 该腿的两侧。 */
function eventColumns(
  view: EventDetailView,
  activeRow: DetailOutcomeRow | null,
): HoldersColumnsRef {
  const row = activeRow ?? view.headline;
  return {
    conditionId: row.conditionId,
    columns: columnPairOf(view.outcomeTokenIndex, row.yes.tokenId, row.no.tokenId),
  };
}

/** `updown`：单腿面恒该腿，`activeRow` 无从谈起（本视图没有 `DetailOutcomeRow`）。 */
function upDownColumns(view: UpDownDetailView): HoldersColumnsRef {
  return {
    conditionId: view.conditionId,
    columns: columnPairOf(view.outcomeTokenIndex, view.upTokenId, view.downTokenId),
  };
}

/**
 * 两个 tokenId → 两个列锚。
 *
 * 表由**同一个 event** 建（两个详情投影都是 `buildOutcomeTokenIndex(event)`），两侧 token 也出自那个
 * event ⇒ 查不到在结构上不可能。真查不到时两个字段**一起**退化（无名列 + 同色）：
 * - **不从行上另取一份 label**——那是同一事实的第二处口径；
 * - 🔴 **不拿列的位置当 `sideIndex` 顶上**——位置猜出来的 tone「看起来是对的」，而按位置定侧在非-Yes/No
 *   盘上必然标反（本域已复发四次）。宁可退化成**看得见的**同色，也不发布一个像对的答案。
 */
function columnPairOf(
  index: OutcomeTokenIndex,
  firstTokenId: string,
  secondTokenId: string,
): readonly [HoldersColumnRef, HoldersColumnRef] {
  const refOf = (tokenId: string): HoldersColumnRef => {
    const meta = index.get(tokenId);
    return {
      tokenId,
      label: meta?.label ?? "",
      sideIndex: meta?.sideIndex ?? 0,
      isYesNo: meta?.isYesNo ?? false,
    };
  };
  return [refOf(firstTokenId), refOf(secondTokenId)];
}
