/**
 * mapWithdrawalAddress — `POST /withdraw` DTO → domain `WithdrawalAddress` 的防腐边界 mapper（ACL）。
 *
 * 🔴 **这是 `WithdrawalAddress` 唯一的铸造点。** brand 只在此处授予 ⇒ 下游拿不到把任意 string
 * （尤其是一个**充值**地址）变成提现目标的手段。两个 brand 各铸各的，类型上互不可换。
 *
 * **只认 `evm`**：用户账户在 Polygon 上，钱从那里出发（文档原文：For withdrawals, only use the `evm`
 * address）。其余三族在提现语境下没有用途，缺了也**不算错**——与充值那边「缺任一族即整面报错」
 * 的分级兜底刻意不同，因为那边四个地址都要展示给用户，这边只有一个会被用到。
 *
 * 🔴 **拿不到 evm 地址 → `null`（调用方响亮报错），绝不兜底**：这一步的产物是一条**转账指令**，
 * 兜一个「大概是这个」的地址等于把用户的钱转进虚空。
 *
 * React-free（infrastructure 层铁律）。
 */
import type { WithdrawalAddress } from "../../domain/entities/WithdrawalAddress";
import type { BridgeWithdrawDto } from "./bridgeDto";

export function mapWithdrawalAddress(dto: BridgeWithdrawDto): WithdrawalAddress | null {
  const raw = dto.address?.evm;
  if (typeof raw !== "string" || raw.trim() === "") return null;
  // brand 在此授予——全仓唯一一处。
  return raw.trim() as WithdrawalAddress;
}
