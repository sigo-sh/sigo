/**
 * fetchPositions — 拉取一个 `PredictionAccount` 的**全部**持仓（Data API `GET /positions`）。
 *
 * 本文件的每一条规则都是**同一条判据的不同侧面：拒绝静默截断**（ADR-0065 Addendum 6 I-6）。
 * 一个「少了几行但自洽」的持仓表，是这页最坏的一类 bug——不报错、数字自洽、就是少了钱。
 *
 * - **`sizeThreshold=0` 必传**：官方默认 `1` 会**静默隐藏碎仓**（文档声明；本仓未找到 <1 share 样本证实，
 *   故标「文档声明、未实测」——但显式传 0 在两种可能下都正确）。
 * - **`limit=500` 续拉至不满为止**：实测恰好返 500 ⇒ **「满页」与「被截断」在响应里不可区分**，
 *   只能靠「拉到不满」来证明到底了。
 * - **撞 `offset` 顶（10000）抛 `PredictionPositionsTruncatedError`**：那时我们**确实不知道**还有多少行，
 *   于是**响亮地说不知道**，而不是把 10000 行假装成全部。
 * - **排序按 `currentValue` 降序**（**不用**官方默认 `sortBy=TOKENS`——那是按 share 数排，
 *   会把 1000 股 @1¢ 排在 10 股 @90¢ 前面，即「最不值钱的仓排最前」）。**在客户端排**：
 *   服务端 `sortBy=CURRENT` 只在单页内有效，而我们本就要握全集（04 的筛选也要全集）。
 */
import type { PredictionPosition } from "../../domain/entities/PredictionPosition";
import { dataApiClient } from "./dataApiClient";
import type { DataApiPositionDto } from "./dataApiDto";
import { mapPosition } from "./mapPosition";

/** 每页行数。实测该值恰好返满 ⇒ 满页不可自证到底，必须续拉。 */
const PAGE_LIMIT = 500;

/**
 * `offset` 上限（官方声明）。撞顶 = 我们**够不着**剩下的行，且**无法知道**还剩多少。
 * 见 `PredictionPositionsTruncatedError`。
 */
const MAX_OFFSET = 10_000;

/**
 * 撞 `offset` 顶（10000）——**持仓多到取不完**。
 *
 * 刻意抛错而非返回部分结果：返回部分结果会让 UI 把「取到的一半」渲成「全部」，
 * 统计卡的 `Σ` 会是个**看起来很正常的错数**。宁可整页响亮报错，也不发布一个自洽的谎。
 */
export class PredictionPositionsTruncatedError extends Error {
  /** 已取到的行数（= `MAX_OFFSET`，仅供文案，**不代表全部**）。 */
  readonly fetchedCount: number;

  constructor(fetchedCount: number) {
    super(
      `Positions exceed the Data API offset ceiling (${MAX_OFFSET}); fetched ${fetchedCount} rows and cannot reach the rest.`,
    );
    this.name = "PredictionPositionsTruncatedError";
    this.fetchedCount = fetchedCount;
  }
}

export interface FetchPositionsOptions {
  /** 要查的 `PredictionAccount` 地址（**任意地址皆可**——实测 EOA / 合约都返回该地址持有的 token）。 */
  readonly account: string;
  readonly signal?: AbortSignal;
}

/**
 * 返回该地址**全部**持仓，按 `currentValue` 降序。
 *
 * @throws {PredictionPositionsTruncatedError} 持仓行数撞到 `offset` 上限（10000）。
 */
export async function fetchPositions(
  options: FetchPositionsOptions,
): Promise<PredictionPosition[]> {
  const { account, signal } = options;
  const positions: PredictionPosition[] = [];

  for (let offset = 0; ; offset += PAGE_LIMIT) {
    // 撞顶：剩下的行够不着 ⇒ 响亮报出（见 class docblock）。
    if (offset >= MAX_OFFSET) throw new PredictionPositionsTruncatedError(positions.length);

    const dtos = await dataApiClient
      .get("positions", {
        searchParams: {
          user: account,
          // 🔴 默认 1 会静默隐藏碎仓——显式 0，让「有多少行」由数据说了算，不由默认值说了算。
          sizeThreshold: 0,
          limit: PAGE_LIMIT,
          offset,
        },
        ...(signal ? { signal } : {}),
      })
      .json<readonly DataApiPositionDto[]>();

    for (const dto of dtos) {
      const mapped = mapPosition(dto);
      if (mapped) positions.push(mapped);
    }

    // 不满页 = 到底了（**唯一**能自证取全的信号，见文件头）。
    if (dtos.length < PAGE_LIMIT) break;
  }

  // 按市值降序（非官方默认的 share 数序）。`comparedTo` 走 BigNumber，不 `.toNumber()` 后再比。
  return positions.sort((a, b) => b.currentValue.comparedTo(a.currentValue) ?? 0);
}
