/**
 * stripViewport —— **Strip viewport（视口）该不该移、移到哪**（PRD D3，ADR-0065）。
 *
 * 这一条规则的全部存在理由：从前 Instance strip 四段切片**全部相对 Anchor instance** 算
 * ⇒ 点一格 = 路由导航 = 换锚 = 整行重切。用户点左数第 2 格，那一格在他手指底下变成了别的窗口，
 * 而选中态跑到第 3 格去——「点哪激活哪」在旧模型里**结构上就做不到**。
 *
 * 拆法：**Anchor instance 只决定哪一格高亮，Viewport origin 决定排哪些格**。切片改认原点
 * （`seriesWindows` 那四个 `sliceInstance*`），原点什么时候换由本模块一处答完。
 *
 * 纯函数、React-free（domain 铁律）。
 */
import {
  orderAroundOrigin,
  sliceInstanceChips,
  sliceInstancePills,
  type WindowInstance,
} from "../../value-objects/seriesWindows";

/** `resolveStripViewportOrigin` 的入参（两个 slug 相邻，具名传避免调用点写反）。 */
export interface StripViewportOriginInput {
  /** 端点回的兄弟窗全集。 */
  readonly instances: readonly WindowInstance[];
  /** 上一次的 Viewport origin；`null` = 还没有（首次落地）。 */
  readonly previousOriginSlug: string | null;
  /** Anchor instance —— 本页正在展示的那个窗。 */
  readonly anchorSlug: string;
}

/** 这次判断落在哪个分支——**按位移量**命名（`hold` = 一格都没动）。 */
export type StripViewportMovement = "hold" | "advance" | "reset";

/** `resolveStripViewportOrigin` 的结果：新原点 + 这次为什么动。 */
export interface StripViewportOrigin {
  /** 新的 Viewport origin（没动时 = 上一次那个）。 */
  readonly slug: string;
  /**
   * 位移理由。壳按它把窄屏横滚带分两档（PRD D9）：`reset` ⇒ 选中项**居中**，
   * 其余两档 ⇒ 只在选中项不可见时做**最小滚动**。
   *
   * 🔴 `movement` 描述的是**位移**不是分支名：原点没真换（落地那一帧 / 到尽头推不动）恒 `hold`
   * ⇒ 壳可以一条 `movement !== "hold"` 同时决定「写不写 state」和「要不要居中」，
   * 不必再拿新旧 slug 比一次（那就是把规则抄第二份）。
   */
  readonly movement: StripViewportMovement;
}

/**
 * Instance strip 唯一的那条位移规则，三个分支：
 *
 * | 锚落在哪 | 原点 | movement | 用户看到 |
 * |---|---|---|---|
 * | 行上可见 8 格内、非最外侧 | **不变** | `hold` | 只有高亮移动，行零位移（这就是「点哪激活哪」） |
 * | 行上**最外侧**那一格 | 朝该方向**推 1 格** | `advance` | 行走 1 格、锚退到外数第 2 格 ⇒ 一格一格无限走 |
 * | 可见 8 格之外 | **= 锚** | `reset` | 视口重算（下拉里选 / 深链 / `Go to live` 越界） |
 *
 * 🔴 **三个分支必须同居一处**：它们是同一个判断的三面，散进壳就成了三处各自的记性，
 * 而它们错位的表现是「行有时动有时不动」——最难复现的那类。
 *
 * 🔴 **「行上可见哪 8 格」直接问那两个切片函数**，不在这里重写一遍 `-6..+1`：渲染与判定一旦
 * 各算各的，改 chip 格数时必有一边先漂，而漂的表现是边缘推进在某些位置**多走一格或不走**。
 *
 * 🔴 **到了返回集尽头就不再推**：外面已经没有窗可以露出来，再推只是白挪一格（行动了、内容没多）。
 */
export function resolveStripViewportOrigin(input: StripViewportOriginInput): StripViewportOrigin {
  const { instances, previousOriginSlug, anchorSlug } = input;
  /** 原点没真换就没位移可言 ⇒ 一律降级成 `hold`（见 `StripViewportOrigin.movement`）。 */
  const moved = (slug: string, movement: StripViewportMovement): StripViewportOrigin => ({
    slug,
    movement: slug === previousOriginSlug ? "hold" : movement,
  });
  if (previousOriginSlug === null) return moved(anchorSlug, "reset");

  const visible = [
    ...sliceInstancePills(instances, previousOriginSlug),
    ...sliceInstanceChips(instances, previousOriginSlug),
  ];
  const position = visible.findIndex((w) => w.slug === anchorSlug);
  // 锚不在行上 ⇒ 谈不上「第几格」，交给锚重新起一个视口。
  //（原点或锚不在返回集里也走这条：那时切片为空、`position` 恒 −1。）
  if (position === -1) return moved(anchorSlug, "reset");

  // 定序**借四段切片那一份**：判定与渲染各排各的序，乱序输入下会算出不同的名次。
  const { ordered, originIndex } = orderAroundOrigin(instances, previousOriginSlug);
  const anchorIsOldestInSet = ordered[0]?.slug === anchorSlug;
  const anchorIsNewestInSet = ordered[ordered.length - 1]?.slug === anchorSlug;

  // 推不动就原地不动（`?? previousOriginSlug`）：上面两个 `Is…InSet` 已经排除了这种情形，
  // 但越界的代价是崩在用户脸上，兜底比断言便宜。
  if (position === 0 && !anchorIsOldestInSet) {
    return moved(ordered[originIndex - 1]?.slug ?? previousOriginSlug, "advance");
  }
  if (position === visible.length - 1 && !anchorIsNewestInSet) {
    return moved(ordered[originIndex + 1]?.slug ?? previousOriginSlug, "advance");
  }
  return moved(previousOriginSlug, "hold");
}
