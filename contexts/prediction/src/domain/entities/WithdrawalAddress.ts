/**
 * WithdrawalAddress — bridge 为**一个特定目的地**分配的提现中转地址（`POST /withdraw` 的产物）。
 * 见 CONTEXT.md §Withdrawal Destination。
 *
 * 🔴 **与 `BridgeAddress`（充值地址）类型层面不可互换，尽管两者都是 42 字符 hex、都由同一个 bridge
 * 分配。** 把充值地址当提现目标 = 把钱转到「别人往你这儿打钱的入口」上——钱不会回到你的目的地。
 * 两个 brand 各自只在自己的 ACL mapper 铸造，下游拿不到互换的手段。
 *
 * 🔴 **它与目的地一一绑定，且官方明令不许预生成**：
 * > "Do not pre-generate withdrawal addresses. Only generate them when you are ready to execute."
 * > —— [trading/bridge/withdraw](https://docs.polymarket.com/trading/bridge/withdraw.md)
 *
 * ⇒ 本类型的值**只活在一次提交动作的作用域内**（点 CTA 才申请、拿到立即转账），永不进 UI 状态。
 * 这不是纪律要求而是**构造**：地址在状态里活一秒，就有「用户改了链、钱按旧地址走」的漂移窗口。
 *
 * ⚠️ 与充值的另一处非对称：`POST /withdraw` 同样返回四个地址族，但**提现恒用 `evm` 那个**
 * ——用户的账户在 Polygon 上，钱从那里出发（文档原文：For withdrawals, only use the `evm` address）。
 *
 * React-free（domain 层铁律）。
 */
import type { Address } from "@sigla/shared-kernel";

declare const withdrawalAddressBrand: unique symbol;

/**
 * 一个提现中转地址。**只能由 ACL 边界（`mapWithdrawalAddress`）铸造。**
 * brand 的底是 `string`（与 `BridgeAddress` 同构）——虽然实测恒为 EVM 地址，但它是 bridge 的产物，
 * 不该在类型上承诺一个我们不控制的格式。
 */
export type WithdrawalAddress = string & {
  readonly [withdrawalAddressBrand]: "WithdrawalAddress";
};

/**
 * 「钱要去哪」的三元组——**这就是提现地址被绑定到的那个东西**。三项任何一项变了，
 * 上一次申请来的地址就作废（必须重新申请），故它们必须作为**一个值**流通、不能散成三个 state。
 */
export interface WithdrawalDestination {
  /** 目标链 id（**字符串**，同 `SupportedAsset`）。 */
  readonly chainId: string;
  /** 目标代币合约地址（`/supported-assets` 原文）。 */
  readonly tokenAddress: string;
  /**
   * 🔴 **用户手填的收款地址**——填错不可逆。v1 只放 EVM 目的地，正因为只有 EVM 有
   * `isAddress` + EIP-55 这种能在提交前拦住手滑的校验（ADR-0082 决策 7）。
   */
  readonly recipient: Address;
}
