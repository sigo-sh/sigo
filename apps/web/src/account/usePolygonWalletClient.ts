/**
 * usePolygonWalletClient — 「登录用户的 EOA 在 **Polygon(137)** 上的写能力」这条接线的唯一落点。
 *
 * seam 形状镜像 `useTradingSigner`（ADR-0013 写能力）：master wallet →
 * `getEthereumProvider()`（**async**）→ `@sigla/account` 的中性 `createViemWalletClient` → viem
 * `WalletClient`。返回的是 **getter 而非 client**：provider 取用是异步的，且调用方（prediction 的
 * 钱包会话 / 提交路径）本就要一个 `() => Promise<WalletClient>` 工厂。
 *
 * 📌 **住 `account/` 桶而非某个页面面**（ADR-0053）：跨页身份 / signer 接线本就是这个桶的职责，
 * 而它现在有**两个**消费者（下单票据的门 + My Predictions 的提现弹窗）。留在其中一个面里就意味着
 * 另一个面要么横切引用（兄弟面禁互引，lint error），要么复制一份——而复制出来的第二份迟早会在
 * 「外部钱包要不要先切链」这种一句话的细节上漂开，**漂开的表现是签名被拒或签错域**。
 *
 * 🔴 **`ensureViemChain` 那一步不是可选的**：外部钱包签 Polymarket 的 EIP-712（域链 137）前必须
 * 处在 Polygon，否则被直接拒（「Provided chainId 137 must match active chainId …」，首单实测踩到）。
 * app 托管钱包无「活动网络」概念 ⇒ 跳过（判据走 `needsChainSwitch`）。
 */
import type { WalletClient } from "viem";
import { polygon } from "viem/chains";

import { createViemWalletClient, ensureViemChain, needsChainSwitch } from "@sigla/account/shell";

import { useHyperliquidAuth } from "@/platform/auth";
import { deviceAccess } from "@/platform/auth/paired-phone/pairedPhoneRuntime";

export interface PolygonWalletAccess {
  /**
   * 取 owner EOA 的 Polygon WalletClient。**未连接钱包时抛**——调用方都在门后（门非 Ready
   * 时不会走到这里），把它做成可空返回只会把同一个判断在每个调用点重写一遍。
   */
  readonly getWalletClient: () => Promise<WalletClient>;
  /**
   * 取当前 users 会话 Bearer（builder 签名端点的会话门凭它放行，ADR-0207 §8）；未登录 → null。
   * 与 walletClient 同源同一次登录 ⇒ 一起给，免得调用方各自去设备会话里再捞一次。
   */
  readonly getAccessToken: () => Promise<string | null>;
}

export function usePolygonWalletClient(): PolygonWalletAccess {
  const { masterWallet } = useHyperliquidAuth();

  return {
    getWalletClient: async (): Promise<WalletClient> => {
      if (!masterWallet) throw new Error("Polygon write access requires a connected wallet.");
      const client = createViemWalletClient(
        await masterWallet.getEthereumProvider(),
        masterWallet.address,
        { chain: polygon },
      );
      if (needsChainSwitch(masterWallet)) {
        await ensureViemChain(client, polygon);
      }
      return client;
    },
    // users 会话 access 只在 controller 内存（ADR-0249）：现取，过期则静默刷新；没有会话 ⇒ null。
    getAccessToken: () => deviceAccess.token().catch(() => null),
  };
}
