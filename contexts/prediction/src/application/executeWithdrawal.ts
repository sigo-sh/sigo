/**
 * executeWithdrawal — 一次提现的**编排**：申请地址 → 立即转账 → 出一条在途记录。
 *
 * 🔴 **这个函数存在的第一理由是「地址不进状态」这条不变量的\*\*落点\*\***（ADR-0082 决策 6）：
 * 申请与转账被关在**同一个函数作用域**里，`WithdrawalAddress` 从产生到被用掉不经过任何组件状态、
 * 任何 store、任何 query 缓存 ⇒ 「用户改了链、钱按上一次的地址走」这一整类 bug 在**构造上**不存在，
 * 不需要任何守卫去防它。官方那条「不许预生成」的明令是同一件事的另一半理由。
 *
 * ⚠️ **失败重试 = 重新走一遍这个函数**（重新申请地址）。绝不缓存、绝不复用上一次的地址——
 * 上一次失败时用户很可能正是改了目的地才重试的。
 *
 * ⚠️ **提现不过 Enable Trading 门**：trading approvals 是给 CTF Exchange 的授权，与「从自己的钱包
 * 转自己的 ERC-20」无关（ADR-0082 决策 5）。唯一前置「账户已部署」由会话建立时内联完成。
 *
 * React-free（application 层铁律）。
 */
import type { NumericInput } from "@sigla/shared-kernel";

import type { PolymarketWallet } from "../domain/entities/PolymarketWallet";
import type { WithdrawalDestination } from "../domain/entities/WithdrawalAddress";
import { toPusdBaseUnits } from "../domain/value-objects/pusd";
import { fetchWithdrawalAddress } from "../infrastructure/bridge/fetchWithdrawalAddress";
import type { PolymarketWalletSession } from "../infrastructure/secure-client/polymarketWalletSession";

export interface ExecuteWithdrawalInput {
  /** 出金账户（active）。 */
  readonly wallet: PolymarketWallet;
  /** 钱去哪（链 + 币 + 收款地址）——地址就是绑定到它上面的。 */
  readonly destination: WithdrawalDestination;
  /** 提现额，**human 单位**（屏幕上那个数）；换算成基础单位在本函数内一次做掉。 */
  readonly amountPusd: NumericInput;
  /** 可写会话（壳注入的同一个工厂，与 Enable Trading 共用）。 */
  readonly session: PolymarketWalletSession;
  /**
   * 转账**已提交上链**（拿到 txHash、还没等到回执）时的回调——进度从「等签名」推进到「等上链」
   * 全靠它。刻意做成回调而不是返回值：`wait()` 之后才返回的话，用户会在整个等待期间看到
   * 「等签名」，而他明明已经签完了。
   *
   * ⚠️ **同时把本次用掉的提现地址交出去**：它此刻已是既成事实的**追踪凭据**（`/status` 的查询主体），
   * 不再是「下次要用的目标」。绝不回填进任何选择器状态——下一笔必须重新申请（决策 6）。
   */
  readonly onSubmitted?: (submitted: WithdrawalReceipt) => void;
}

export interface WithdrawalReceipt {
  /** Polygon 上那笔 pUSD 转账的哈希。 */
  readonly txHash: string;
  /** 本次用掉的提现地址——**出口在此仅供追踪 `/status`**，绝不回填进任何选择器状态。 */
  readonly address: string;
}

export async function executeWithdrawal(input: ExecuteWithdrawalInput): Promise<WithdrawalReceipt> {
  const { wallet, destination, amountPusd, session, onSubmitted } = input;

  // 换算先于申请：金额不合法（NaN / 负数）时**一个网络请求都不发**，也就不会留下一个
  // 指向某个目的地、却永远不会被用掉的地址。
  const amountBaseUnits = toPusdBaseUnits(amountPusd);

  // 🔴 **点了 CTA 才走到这一步**——这就是「不许预生成」那条明令的兑现处。
  const address = await fetchWithdrawalAddress({ wallet, destination });

  const { txHash } = await session.withdraw({
    recipient: address,
    amountBaseUnits,
    ...(onSubmitted
      ? { onSubmitted: (hash: string) => onSubmitted({ txHash: hash, address }) }
      : {}),
  });

  return { txHash, address };
}
