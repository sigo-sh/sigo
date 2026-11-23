/**
 * withdrawTransfer — 提现的**第二步**：把 pUSD 从用户的 Polymarket 账户合约转到 bridge 提现地址。
 *
 * 🔴 **这一步必须签名，且只签一次**（提现与充值最根本的非对称）：钱在**合约钱包**里，转出去要一个
 * EOA 出的 EIP-712、经 relayer 执行。**「充值全程零签名」那条不变量在提现侧不成立**，别搬过来。
 *
 * 🔴 **不手搓 EIP-712**（同 ADR-0067 决策 3 的理由）：DepositWallet 是 **beacon 可升级合约**，
 * 官方明写实现可以「upgraded once without changing any user's deposit wallet address」
 * ⇒ Batch 的 struct 会随实现变、而地址不变、我们收不到任何信号；且该 struct 官方从未公布。
 * 走 SDK 的 `transferErc20`（内部按合约钱包走 gasless relayer workflow）。
 *
 * ⚠️ **`amount` 是 `bigint` 基础单位**（6 位定点），换算唯一入口是 `domain/value-objects/pusd.ts` 的
 * `toPusdBaseUnits`——**不在这里做任何单位换算**，那是把精度常量复制成两份的老路。
 *
 * beta 包的关押规则见同目录 `secureClient.ts` 文件头（ADR-0067 决策 3 风险分层）。
 *
 * React-free（infrastructure 层铁律）。
 */
import type { SecureClient } from "@polymarket/client";

import { PUSD_ADDRESS } from "../chain/PolygonChainReader";

/** 一次 pUSD 转账的结果——**只暴露我们真的能用的两样**，SDK 类型不外泄。 */
export interface WithdrawalTransfer {
  /** Polygon 上那笔转账的哈希（用户可拿去区块浏览器核对）。 */
  readonly txHash: string;
}

export interface TransferPusdRequest {
  readonly recipient: string;
  readonly amountBaseUnits: bigint;
  /** 已提交上链（拿到 txHash、未回执）时回调——进度从「等签名」推进到「等上链」的信号。 */
  readonly onSubmitted?: (txHash: string) => void;
}

/**
 * 转 pUSD 到 `recipient`（= bridge 刚分配的提现地址）。**等到回执才返回**
 * （`TransactionHandle.wait()`）——上链完成的权威事实是回执，不是余额变化。
 *
 * `tokenAddress` 显式传 `PUSD_ADDRESS` 而**不用** SDK 的 `client.environment.contracts.collateralToken`：
 * 那是一个我们没有探针盯着的 SDK 内部常量，而本仓对 pUSD 合约地址已有单一真源 + 出处注释。
 */
export async function transferPusd(
  client: SecureClient,
  { recipient, amountBaseUnits, onSubmitted }: TransferPusdRequest,
): Promise<WithdrawalTransfer> {
  const handle = await client.transferErc20({
    amount: amountBaseUnits,
    recipientAddress: recipient,
    tokenAddress: PUSD_ADDRESS,
  });
  // handle 一到手，签名就已经发生过了（SDK 在 transferErc20 内部完成签 + 提交）
  // ⇒ 立刻把进度推到「等上链」，别让用户在签完之后还盯着「请在钱包里确认」。
  if (handle.transactionHash !== null) onSubmitted?.(handle.transactionHash);
  const outcome = await handle.wait();
  return { txHash: outcome.transactionHash };
}
