/**
 * fetchHolders — 一个 market 的持仓榜（Data API `GET /holders`）。
 *
 * **浏览器直连**（ADR-0065 A-20.1）：`apps/server` 零改动。与 comments 进 BFF 不矛盾——那条的理由是
 * 体积（142.6 KB 换 6 条），本面单 market 3.4 KB gzip，且上游自带 `cache-control: max-age=120`
 * 边缘缓存 ⇒ 进 BFF 只多一跳 RTT。**别把 comments 那条先例当通例引。**
 *
 * 复用 `dataApiClient`（ky：2 次重试 + 10s 超时）——不自建实例、不手写重试/超时。
 *
 * 三条参数纪律：
 * - **`limit` 显式必传**：省略是已知的 Cloudflare WAF 403 唯一触发面（实测同 URL 加 `&limit=20` 即 200）。
 *   `limit` 是**每组**条数（`limit=20` ⇒ 两组各 20），值吃 `HOLDER_FETCH_LIMIT`（= 50，官网客户端硬上限）。
 * - **`minBalance=1` 显式传**，理由是**钉死默认值防上游改**。⚠️ 官网请求实测**没传**这个参数，
 *   「与官网同档」是推定不是实测（实测同 market `limit=50` 传与不传逐行相同 ⇒ 上游默认就是 ≥1）。
 * - **不传 `offset`**：本端点**无 `offset` 语义**（传了不分页）⇒ 只能一发拉全，壳侧的 `Show more`
 *   是**纯渲染揭示**、不是翻页（ADR-0065 A-20.6）。
 *
 * 🔴 **两个上游静默坑**（本轮不建批量能力，写在这里防日后有人扩）：
 * 1. **重复 `market=` 参数只认最后一个**，前面的被静默丢弃且不报错 ⇒ 多 market 必须**逗号拼串**，
 *    不能 `URLSearchParams.append()` 循环追加。
 * 2. **单请求 market 数静默截断在 25**（= 50 组），超出部分无任何错误/警告地消失 ⇒ 要批量必须自行分片。
 *
 * 🔴 **错误一律落 React Query 的 `isError`，不建自定义错误类**。因果记清楚（票面曾把它写反）：
 * ky `throwHttpErrors` 默认 true ⇒ CF 403 **先抛 `HTTPError`**，`.json()` 根本跑不到；`SyntaxError`
 * 只在「200 + 非 JSON 体」才发生。且 403 **不在** ky 默认重试码表内 ⇒ 不会白重试两次。
 *
 * React-free（infrastructure 层铁律）。
 */
import {
  HOLDER_FETCH_LIMIT,
  type PredictionHolderGroup,
} from "../../domain/entities/PredictionHolder";
import { dataApiClient } from "./dataApiClient";
import type { DataApiHolderGroupDto } from "./dataApiDto";
import { mapHolderGroups } from "./mapHolder";

export interface FetchHoldersOptions {
  /** CTF `conditionId`（`0x` + 64 hex）。⚠️ **不是 tokenId**——传 tokenId 上游直接 400。 */
  readonly conditionId: string;
  readonly signal?: AbortSignal;
}

/** 返回该 market 的全部组（**组数不恒为 2**；顶层 `null` 已在 ACL 归一成 `[]`）。 */
export async function fetchHolders(options: FetchHoldersOptions): Promise<PredictionHolderGroup[]> {
  const { conditionId, signal } = options;
  const dtos = await dataApiClient
    .get("holders", {
      searchParams: {
        market: conditionId,
        limit: HOLDER_FETCH_LIMIT,
        minBalance: 1,
      },
      ...(signal ? { signal } : {}),
    })
    .json<readonly DataApiHolderGroupDto[] | null>();

  return mapHolderGroups(dtos);
}
