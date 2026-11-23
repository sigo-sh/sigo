/**
 * usePredictionOpenOrders — My Predictions 的 **Orders tab** headless 内核：解锁 → 列挂单 → 撤单/全撤。
 *
 * 🔴 **打破本页零签名性质**（ADR-0071 / CONTEXT.md §Open Order）：挂单是私有 CLOB 数据、**无公开
 * endpoint**，光列表就要 L2 creds ⇒ 一次 L1 签名（`createOrDeriveApiKey`）。故 UX 是**显式解锁**：
 * 用户点一次「View open orders」→ `unlock()` → 派生 creds（唯一一次签名）→ 拉表。之后 list/cancel/
 * cancelAll **全程零签名**（CLOB cancel 走 L2 HMAC，非 EIP-712；源码坐实）。
 *
 * **换账户自动重锁**（`unlockedAddress` 记住是哪个地址解锁的，非裸 boolean）——防止切账户时对新地址
 * 静默弹签（无意外签名原则）。**零 `useEffect`**：解锁态由 `unlockedAddress === active.address` 派生。
 *
 * creds/client **只内存、按 active 地址缓存于 hook 内**（换账户换 client）；失败不缓存 ⇒ 重试重派生。
 * clob-client-v2 在 `createClobOrdersClient` 内 **lazy import**，不进 /mine 主 chunk。
 *
 * 富化：列表拿到后按 unique tokenId 反查 Gamma 补市场标题/缩略图（`fetchMarketsByTokenIds`，失败优雅
 * 降级），与挂单 join 成完整 `PredictionOrder`。
 *
 * 零 JSX、零 viem 构造（walletClient getter 壳注入）。
 */
import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { WalletClient } from "viem";

import type { PolymarketWallet } from "../../../domain/entities/PolymarketWallet";
import type { PredictionOrder } from "../../../domain/entities/PredictionOrder";
import {
  createClobOrdersClient,
  type ClobOrdersClient,
} from "../../../infrastructure/clob/createClobOrdersClient";
import { mapOpenOrder } from "../../../infrastructure/clob/mapOpenOrder";
import { fetchMarketsByTokenIds } from "../../../infrastructure/gamma/fetch/fetchMarketsByTokenIds";

export interface UsePredictionOpenOrdersInput {
  /** active 账户钱包（挂单归属 + 签名类型来源）；`null` = 未就绪 ⇒ 不启用。 */
  readonly active: PolymarketWallet | null;
  /** 写/签能力 getter（壳给的 owner EOA viem WalletClient）。 */
  readonly getWalletClient: () => Promise<WalletClient>;
  readonly locale?: string;
}

export interface UsePredictionOpenOrders {
  /** 当前 active 账户是否已解锁（= 已派生 creds、可见挂单）。 */
  readonly unlocked: boolean;
  /** 触发解锁：派生 creds（一次签名）并拉表。幂等——已解锁再调只重取。 */
  readonly unlock: () => void;
  /** 富化后的挂单；未解锁 / 未取到 → `[]`。 */
  readonly orders: readonly PredictionOrder[];
  /** 解锁中（派生 creds + 拉表 + 富化）。 */
  readonly isLoading: boolean;
  readonly isError: boolean;
  /** creds 派生失败（含用户拒签）/ 取数失败。 */
  readonly error: Error | null;
  readonly refetch: () => void;
  /** 撤单（乐观移除该行，失败回滚）。 */
  readonly cancel: (orderId: string) => Promise<void>;
  /** 全撤（乐观清空，失败回滚）。 */
  readonly cancelAll: () => Promise<void>;
  readonly isCancelling: boolean;
}

const OPEN_ORDERS_KEY = "open-orders";

export function usePredictionOpenOrders(
  input: UsePredictionOpenOrdersInput,
): UsePredictionOpenOrders {
  const { active, getWalletClient, locale } = input;
  const queryClient = useQueryClient();

  // 记住「哪个地址解锁了」——切账户天然重锁（不对新地址静默弹签）。
  const [unlockedAddress, setUnlockedAddress] = useState<string | null>(null);
  const unlocked = active !== null && unlockedAddress === active.address;

  // authed client 按 active 地址缓存（跨 list/cancel 复用 creds）；失败不缓存 ⇒ 重试重派生。
  const clientRef = useRef<{ key: string; promise: Promise<ClobOrdersClient> } | null>(null);
  const ensureClient = (wallet: PolymarketWallet): Promise<ClobOrdersClient> => {
    if (clientRef.current?.key !== wallet.address) {
      clientRef.current = {
        key: wallet.address,
        promise: createClobOrdersClient({
          getWalletClient,
          funderAddress: wallet.address,
          signatureType: wallet.signatureType,
        }).catch((error: unknown) => {
          clientRef.current = null; // 失败（含拒签）不缓存 ⇒ 重试重派生。
          throw error;
        }),
      };
    }
    return clientRef.current.promise;
  };

  const queryKey = ["prediction", OPEN_ORDERS_KEY, active?.address ?? null, locale ?? null];

  // active 的**身份 = 其 address**（已在 queryKey 里）；换地址即换 key、换 client。整对象入 key 会因
  // 引用变化空转，故显式豁免 exhaustive-deps（与 `usePredictionPositions` 同款判据）。
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- active 的身份是 address，已在 key 中
  const query = useQuery<PredictionOrder[]>({
    queryKey,
    queryFn: async ({ signal }) => {
      const client = await ensureClient(active!);
      const dtos = await client.listOpenOrders();
      // 富化：unique tokenId → Gamma 市场元数据（失败优雅降级为占位）。
      const tokenIds = [...new Set(dtos.map((d) => d.asset_id).filter(Boolean))];
      const metaByCondition = await fetchMarketsByTokenIds(tokenIds, locale, signal);
      return dtos.map((dto) => mapOpenOrder(dto, metaByCondition.get(dto.market)));
    },
    // 未解锁 / 无 active = 不发请求（不派生 creds、不弹签）。
    enabled: unlocked,
    // 拒签 / 取数失败不自动重试——重试会再弹一次签，得由用户显式再点。
    retry: false,
  });

  /**
   * 乐观更新 + 失败回滚 + 收尾重取的公共骨架。`nextList` 据 mutation 变量算出新列表
   * （撤单 = 按 id 过滤那一行；全撤 = 清空）。
   */
  const optimistic = <V>(nextList: (prev: PredictionOrder[], vars: V) => PredictionOrder[]) => ({
    onMutate: async (vars: V): Promise<{ prev: PredictionOrder[] | undefined }> => {
      await queryClient.cancelQueries({ queryKey });
      const prev = queryClient.getQueryData<PredictionOrder[]>(queryKey);
      queryClient.setQueryData<PredictionOrder[]>(queryKey, (old) => nextList(old ?? [], vars));
      return { prev };
    },
    onError: (
      _error: unknown,
      _vars: V,
      ctx: { prev: PredictionOrder[] | undefined } | undefined,
    ) => {
      if (ctx?.prev) queryClient.setQueryData(queryKey, ctx.prev);
    },
    // 无论成败都以服务端真相收尾（部分失败 / 竞态由重取矫正）。
    onSettled: () => void queryClient.invalidateQueries({ queryKey }),
  });

  const cancelMutation = useMutation({
    mutationFn: async (orderId: string) => {
      const client = await ensureClient(active!);
      await client.cancel(orderId);
    },
    ...optimistic<string>((prev, orderId) => prev.filter((o) => o.id !== orderId)),
  });

  const cancelAllMutation = useMutation({
    mutationFn: async () => {
      const client = await ensureClient(active!);
      await client.cancelAll();
    },
    ...optimistic<void>(() => []),
  });

  return {
    unlocked,
    unlock: () => {
      if (active) {
        setUnlockedAddress(active.address);
        // 🔴 refetch() 非冗余：首解锁靠 `enabled` 翻真自动拉，但**错误后再点「Try again」**时
        // `unlockedAddress` 已是同值、不触发重渲 ⇒ 无自动重拉，全靠这一发显式 refetch（别当冗余删掉）。
        void query.refetch();
      }
    },
    orders: query.data ?? [],
    isLoading: query.isLoading && unlocked,
    isError: query.isError,
    error: query.error,
    refetch: () => void query.refetch(),
    cancel: (orderId) => cancelMutation.mutateAsync(orderId),
    cancelAll: () => cancelAllMutation.mutateAsync(),
    isCancelling: cancelMutation.isPending || cancelAllMutation.isPending,
  };
}
