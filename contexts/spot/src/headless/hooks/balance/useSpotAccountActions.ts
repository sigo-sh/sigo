/**
 * 账户帧的命令面：写后回读。不订阅任何切片——调用方拿到的是稳定的函数，
 * 不会因为余额帧变化而重渲。
 */
import type { Address } from "@sigla/shared-kernel";

import { useSpotRuntime } from "../../providers/spotRuntimeSlot";

/**
 * 写后回读入口（取代旧的 `invalidateQueries(["spot","balances"])`）。
 *
 * 🔴 WS 在推帧时**不打 HTTP**：HTTP 响应可能比已到的 WS 帧更旧，落地即倒退、几秒后再被 WS
 * 纠正回来——用户看到一次假跳。WS ~5s 一帧，写落地后的新值本来就在路上。
 * WS 已死时照常立刻拉 HTTP `spotClearinghouseState`，失败原样抛给调用方。
 */
export function useRefreshSpotAccount(address: Address | undefined): () => Promise<void> {
  const feed = useSpotRuntime().accountFeed;
  return async () => {
    if (!address) return;
    await feed.refresh(address);
  };
}

/**
 * 同上，但射程是**当前在订的全部地址**——写动作发生在拿不到地址的地方（账户类型弹窗 / 提现面板）
 * 时用它。旧实现在这些位置按 query key 前缀 invalidate，本来就是这个射程。
 */
export function useRefreshSpotAccounts(): () => Promise<void> {
  const feed = useSpotRuntime().accountFeed;
  return () => feed.refreshAll();
}
