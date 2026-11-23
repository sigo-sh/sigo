/**
 * useMyOpenOrders — Orders tab 的**壳侧接线**：把 master 写能力 + active deposit wallet 喂给
 * context 的 `usePredictionOpenOrders`。
 *
 * 🔴 **走连接的钱包、不吃 `VITE_POLYMARKET_DEBUG_ADDRESS`**：挂单是认证数据，只能是**我们签得了**
 * 的账户——debug 覆盖的 whale 我们签不了（与下单票据同一决断）。故 active 取
 * `usePredictionAccount({ owner: masterEOA }).active`，而非 `usePredictionIdentity`（那含 DEV 覆盖）。
 *
 * 钱包 seam **镜像下单票据**（ADR-0013 写能力）：`masterWallet.getEthereumProvider()` →
 * `@sigla/account` 中性 `createViemWalletClient`（Polygon 137）→ 有活动链的签名器先 `ensureViemChain` 切链。
 * 这是本仓第三处同款 adapter（`useTradingSigner` / 下单票据在先）——刻意不抽共享 hook：
 * 抽它要重构票据页的 gate（本任务未涉），违「不改无关工作代码」。
 */
import type { WalletClient } from "viem";
import { polygon } from "viem/chains";

import { createViemWalletClient, ensureViemChain, needsChainSwitch } from "@sigla/account/shell";
import {
  usePredictionAccount,
  usePredictionOpenOrders,
  type UsePredictionOpenOrders,
} from "@sigla/prediction";

import { useHyperliquidAuth } from "@/platform/auth";
import { useLocaleLang } from "@/platform/i18n/localeStore";

export function useMyOpenOrders(): UsePredictionOpenOrders {
  const { masterWallet } = useHyperliquidAuth();
  const locale = useLocaleLang();
  const owner = masterWallet?.address;

  // 同 key 命中 MyPredictionsPage 已发的 `usePredictionAccount` 缓存——不多打一发请求。
  const { data: accountSet } = usePredictionAccount({ owner });
  const active = accountSet?.active?.wallet ?? null;

  // owner EOA 的 viem WalletClient（Polygon 137）——认证/撤单的写能力；未连接则抛（未解锁不会被调）。
  const getWalletClient = async (): Promise<WalletClient> => {
    if (!masterWallet) throw new Error("Prediction orders require a connected wallet.");
    const client = createViemWalletClient(
      await masterWallet.getEthereumProvider(),
      masterWallet.address,
      { chain: polygon },
    );
    // 外部钱包停别的链 → 签 Polymarket EIP-712 会被硬拒；先切 Polygon。app 托管钱包跳过。
    if (needsChainSwitch(masterWallet)) {
      await ensureViemChain(client, polygon);
    }
    return client;
  };

  return usePredictionOpenOrders({ active, getWalletClient, locale });
}
