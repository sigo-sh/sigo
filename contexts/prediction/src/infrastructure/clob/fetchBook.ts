/**
 * fetchBook — CLOB `GET /book?token_id=…`（公共 GET，零鉴权）。
 *
 * **为什么读端不走官方 SDK**：`@polymarket/clob-client-v2` 只服务 authed 写路径；公共 GET 一律薄 `ky`
 * + React Query（ADR-0011 全仓非-HL HTTP 钦定 idiom；ADR-0065 Addendum 2 E-1 逐字点名 `book` 归 ky）。
 *
 * **为什么必须有这一发（不能纯靠 WS）**：`book` 帧只在「订阅时 initial_dump / 成交后」触发，而详情页各行的
 * 两侧 token 早被 `useLiveProbability` 订上 ⇒ 展开盘口时 channel 已存在，transport 一个字节都不会发，
 * 拿不到 initial_dump ⇒ 冷启动会空到下一笔成交。首帧只能由 REST 给。
 */
import { HTTPError } from "ky";

import { clobClient } from "./clobClient";
import { mapBook, type MappedBook } from "./mapBook";

/**
 * 该 token 的盘口**已不存在**——是一个服务端事实，不是取数失败。
 *
 * 与「取数失败」分开抛，是因为两者的出路完全相反：失败该给 Retry，终结重试一万次也还是 404。
 * 混在一起正是既有线上 bug 的根源（已结算市场显示「取数失败」+ 一个永远点不成功的 Retry）。
 */
export class BookNotFoundError extends Error {
  readonly clobTokenId: string;

  constructor(clobTokenId: string) {
    super(`No orderbook exists for token ${clobTokenId}`);
    this.name = "BookNotFoundError";
    this.clobTokenId = clobTokenId;
  }
}

/**
 * 取一个 token 的盘口快照。
 *
 * **404 ⇒ `BookNotFoundError`**（实测：已结算 token 返 `{"error":"No orderbook exists for the
 * requested token id"}`，FINDINGS §E）。⚠️ 别拿 Gamma 的 `closed` 预判——实测存在 `closed=false`
 * 而 `/book` 已 404 的组合（FINDINGS §I-6）：**盘口存续的唯一真相源是 `/book` 自己**，
 * 客户端倒计时与 Gamma 状态都不是判据。
 *
 * 其余失败（网络 / 5xx / 超时）原样抛出，由 feed 落错误态并给 Retry。
 * 注：404 不在 ky 的默认重试码内 ⇒ 终结判定不会白等两轮重试。
 */
export async function fetchBook(clobTokenId: string): Promise<MappedBook> {
  try {
    const dto = await clobClient
      .get("book", { searchParams: { token_id: clobTokenId } })
      .json<unknown>();
    return mapBook(dto);
  } catch (error) {
    if (error instanceof HTTPError && error.response.status === 404)
      throw new BookNotFoundError(clobTokenId);
    throw error;
  }
}
