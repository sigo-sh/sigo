/**
 * 账户读「写后回读」的唯一入口（形制照 spot 的 `useRefreshSpotAccount` / `useRefreshSpotAccounts`）。
 *
 * 为什么先有这道门，再换它背后的实现：写路径此前各自 `invalidateQueries(["perps","account"])` /
 * `(["perps","openOrders"])`，共 11 处（两壳 5 + 内核 6）。账户读按 ADR-0129 决策 3 换成 feed store
 * （SIG-64 已换）之后，那些 invalidate 会**静默变成 no-op**——tsc 照过、lint 照过、写照样成功、界面不更新、
 * 零报错。把「刷哪个读」收成具名接口后，实现只剩一个替换点。
 *
 * 🔴 调用方只说**刷哪个读**，不说刷哪个 query key。query key 是当前实现的细节，不是接口。
 *
 * 🔴 单数 / 复数两道门是刻意的，别合成一个「address 可选」的签名：那样 `address` 恰好未就绪时，
 *    「只刷这一个地址」会静默退化成「刷全部地址」。射程差异必须由调用点显式选定——
 *    单数在 address 未就绪时是 no-op（等价于旧实现里那条匹配不到任何查询的 key）。
 */
import type { Address } from "@sigla/shared-kernel";

import type { PerpsAccountFeeds } from "../../../infrastructure/account/perpsAccountFeeds";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";

/** 可被写路径要求回读的账户读。有限集合——取代过去那个任意 `QueryKey`。 */
export type PerpsAccountRead = "account" | "openOrders";

/** 读名 → feed（SIG-64 起账户读是按地址 feed，回读即 feed 的写后回读）。穷尽映射：加读名漏配即编译失败。 */
const FEED_OF_READ = {
  account: "summary",
  openOrders: "openOrders",
} as const satisfies Record<PerpsAccountRead, keyof PerpsAccountFeeds>;

function feedOf(feeds: PerpsAccountFeeds, read: PerpsAccountRead) {
  return feeds[FEED_OF_READ[read]];
}

/**
 * 回读**该地址**的账户读。address 未就绪 ⇒ no-op（同 spot 的 `useRefreshSpotAccount`）。
 *
 * WS 在推帧时 feed 原地跳过（HTTP 回读只会把权威值盖成旧数），断流时立刻拉一份。
 */
export function useRefreshPerpsAccount(
  address: Address | undefined,
): (reads: ReadonlyArray<PerpsAccountRead>) => Promise<void> {
  const feeds = usePerpsRuntime().account;
  return async (reads) => {
    if (!address) return;
    await Promise.all(reads.map((read) => feedOf(feeds, read).refresh(address)));
  };
}

/**
 * 回读**当前在订的全部地址**的账户读。
 *
 * 这不是偷懒：vault 详情页（`useOpenOrders(vaultAddress)`）、Portfolio 的跨账户活动各占一个地址；
 * 写动作发生在拿不到地址的地方（账户类型弹窗 / 提现面板 / 六个写 hook 的声明式回读）时，射程本来
 * 就是全部。
 */
export function useRefreshPerpsAccounts(): (
  reads: ReadonlyArray<PerpsAccountRead>,
) => Promise<void> {
  const feeds = usePerpsRuntime().account;
  return async (reads) => {
    await Promise.all(reads.map((read) => feedOf(feeds, read).refreshAll()));
  };
}
