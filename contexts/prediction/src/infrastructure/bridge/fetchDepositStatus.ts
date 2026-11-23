/**
 * fetchDepositStatus — 拉取一个 bridge 地址上的转账进度（`GET /status/{bridgeAddress}`）。
 *
 * 🔴 **传的是 bridge 地址、不是账户地址** —— 类型上就写死（只收 `BridgeAddress` branded 类型）。
 * 传账户地址过去会得到一个「什么都没发生」的空响应，而那与「真的还没到账」**在数据上无法区分**
 * ⇒ 又一个静默的错。
 *
 * ⚠️ **响应含该地址的\*\*全部历史\*\*转账，不只是在途那笔**（实测：几天前那笔至今仍在里头）
 * ⇒ 调用方必须按 `createdTimeMs` 过滤（`recentLegs`）。
 *
 * ⚠️ **它的腿终点是 USDC.e、不是 pUSD** ⇒ **不得用作到账判据**，只作过程展示。见 `depositProgress`。
 *
 * React-free（infrastructure 层铁律）。
 */
import type {
  DepositLeg,
  DepositLegStatus,
} from "../../domain/calculators/funding/depositProgress";
import type { BridgeAddress } from "../../domain/entities/BridgeAddress";
import { bridgeClient } from "./bridgeClient";
import type { DepositStatusDto } from "./bridgeDto";
import { mapDepositLeg } from "./mapDepositLeg";

/**
 * 该 bridge 地址上的全部转账腿（未过滤时刻）。
 *
 * 无法映射的腿**丢弃**（不炸整面）：进度展示少一条不影响正确性——**到账判据根本不看它**（看余额）。
 */
export async function fetchDepositStatus(
  bridgeAddress: BridgeAddress,
  signal?: AbortSignal,
): Promise<readonly DepositLeg[]> {
  const dto = await bridgeClient
    .get(`status/${bridgeAddress}`, { ...(signal ? { signal } : {}) })
    .json<DepositStatusDto>();

  const legs: DepositLeg[] = [];
  for (const row of dto.transactions ?? []) {
    const mapped = mapDepositLeg(row);
    if (mapped) legs.push(mapped);
  }
  return legs;
}

export type { DepositLeg, DepositLegStatus };
