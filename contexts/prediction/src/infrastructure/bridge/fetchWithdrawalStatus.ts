/**
 * fetchWithdrawalStatus — 提现中转地址上的桥进度（`GET /status/{withdrawalAddress}`）。
 *
 * 🔴 **提现侧 `/status` 是\*\*可信\*\*的完成判据——与充值侧正好相反。**
 * 充值侧刻意不信它：那边腿的终点是 **USDC.e**，包装成 pUSD 那步不在里头 ⇒ COMPLETED 时钱还没进账户
 * （`depositProgress` 文件头有实测证据）。**提现侧腿的终点就是用户填的目的地** ⇒ 它正是我们要的事实。
 * 下一个人读到这里请**不要**把充值那条结论搬过来（CONTEXT.md §提现 vs 充值 的第四行）。
 *
 * ⚠️ **不必按时刻过滤**（充值侧必须）：提现地址**每次都是新申请的**（决策 6 的副产品——地址与目的地
 * 绑定、不许预生成）⇒ 它上面**不可能有历史腿**，返回什么都属于本次。充值地址幂等、复用，才需要
 * `recentLegs` 那道闸。
 *
 * ⚠️ 线格式与 `/deposit` 侧**完全相同** ⇒ 复用 `mapDepositLeg`（同一段线格式解析两份实现，
 * 迟早在「未知 status 怎么办」这种细节上漂开）。
 *
 * React-free（infrastructure 层铁律）。
 */
import type { DepositLeg } from "../../domain/calculators/funding/depositProgress";
import type { WithdrawalAddress } from "../../domain/entities/WithdrawalAddress";
import { bridgeClient } from "./bridgeClient";
import type { DepositStatusDto } from "./bridgeDto";
import { mapDepositLeg } from "./mapDepositLeg";

/** 🔴 只收 `WithdrawalAddress`（brand 只在 ACL 铸造）——传账户地址会得到一个与「还没到」无法区分的空响应。 */
export async function fetchWithdrawalStatus(
  address: WithdrawalAddress,
  signal?: AbortSignal,
): Promise<readonly DepositLeg[]> {
  const dto = await bridgeClient
    .get(`status/${address}`, { ...(signal ? { signal } : {}) })
    .json<DepositStatusDto>();

  const legs: DepositLeg[] = [];
  for (const row of dto.transactions ?? []) {
    const mapped = mapDepositLeg(row);
    if (mapped) legs.push(mapped);
  }
  return legs;
}
