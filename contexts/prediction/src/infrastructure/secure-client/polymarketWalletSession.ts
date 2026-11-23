/**
 * polymarketWalletSession — 「与用户 Polymarket 钱包的**可写会话**」，全仓**唯一**的注入 seam。
 *
 * 一个 `SecureClient` 构造点、一个注入工厂、**两种能力**：
 * - `runStep` — Enable Trading 的 deploy / approve（`polymarketSetup.ts`）；
 * - `withdraw` — 把 pUSD 从账户合约转到 bridge 提现地址（`withdrawTransfer.ts`，票 02 起）。
 *
 * **为什么合成一个 seam 而不是两个**：两者都需要「用户账户合约的一次 gasless 写」这同一个东西
 * （同一个 client、同一把 relayer 密钥、同一条失败模式）。拆两个注入点意味着壳要接线两次、
 * 测试要造两种 fake，而它们迟早会在「谁负责建 client」这件事上漂开。
 *
 * ⚠️ **`withdraw` 不需要 Enable Trading**：trading approvals 是给 CTF Exchange 的授权，与「从自己的
 * 钱包转自己的 ERC-20」无关。提现的唯一前置是「账户已部署」，而 `buildSecureClient` 建会话时就内联
 * 做掉了（零签名、Polymarket 出 gas）⇒ **会话建立即就绪**。见 ADR-0082 决策 5。
 *
 * React-free（infrastructure 层铁律）。
 */
import type { SecureClient } from "@polymarket/client";
import type { WalletClient } from "viem";

import type { Address, ApiConfig } from "@sigla/shared-kernel";

import type { PredictionSetupStep } from "../../application/tradingGate";
import type { WithdrawalAddress } from "../../domain/entities/WithdrawalAddress";
import { runSetupStep } from "./polymarketSetup";
import { buildSecureClient, type GetAccessToken } from "./secureClient";
import { transferPusd, type WithdrawalTransfer } from "./withdrawTransfer";

/**
 * 与用户 Polymarket 钱包的一次可写会话。
 *
 * 生命周期 = **一次弹窗**（Enable Trading 的一次开窗 / 提现的一次提交）：失败即重置缓存 ⇒ 重试重建，
 * 而 `buildSecureClient` 幂等（先查 `isWalletDeployed`，不重复部署）。
 */
export interface PolymarketWalletSession {
  /** 跑一步 Enable Trading setup（deploy / approve）。 */
  runStep(step: PredictionSetupStep): Promise<void>;
  /**
   * 把 pUSD 转到 bridge 提现地址（**一次签名**）。等回执才 resolve。
   *
   * ⚠️ `recipient` 是 domain `WithdrawalAddress`（brand 只在 ACL 铸造）——签名类型上就杜绝了
   * 「把充值地址 / 账户地址当提现目标」这类同形错值。
   */
  withdraw(request: WithdrawalRequest): Promise<WithdrawalTransfer>;
}

export interface WithdrawalRequest {
  /** bridge 刚刚为这一次目的地分配的中转地址（**不是**充值地址、**不是**账户地址）。 */
  readonly recipient: WithdrawalAddress;
  /** 转账额，**链上基础单位**（6 位定点）——换算唯一入口是 `domain/value-objects/pusd.ts`。 */
  readonly amountBaseUnits: bigint;
  /** 拿到 txHash（已提交、未回执）时回调——「等签名 → 等上链」这一步的推进信号。 */
  readonly onSubmitted?: (txHash: string) => void;
}

/**
 * 从 walletClient getter（ADR-0013 写能力，壳给的 owner EOA WalletClient——**async**，
 * 壳侧取 provider 可能是异步）+ active 账户地址造一个钱包会话。
 *
 * SecureClient 惰性建、成功后缓存（跨能力/跨步复用）；失败即清缓存 ⇒ 重试重新建。
 */
export function createPolymarketWalletSession(
  api: ApiConfig,
  getWalletClient: () => Promise<WalletClient>,
  activeWallet: Address,
  getAccessToken: GetAccessToken,
): PolymarketWalletSession {
  let clientPromise: Promise<SecureClient> | null = null;

  const ensureClient = (): Promise<SecureClient> => {
    if (!clientPromise) {
      clientPromise = buildSecureClient(api, getWalletClient, activeWallet, getAccessToken).catch(
        (error: unknown) => {
          clientPromise = null; // 失败不缓存 ⇒ 重试重建（幂等，不重复部署）。
          throw error;
        },
      );
    }
    return clientPromise;
  };

  return {
    async runStep(step: PredictionSetupStep): Promise<void> {
      await runSetupStep(await ensureClient(), step);
    },
    async withdraw({
      recipient,
      amountBaseUnits,
      onSubmitted,
    }: WithdrawalRequest): Promise<WithdrawalTransfer> {
      return transferPusd(await ensureClient(), {
        recipient,
        amountBaseUnits,
        ...(onSubmitted ? { onSubmitted } : {}),
      });
    },
  };
}
