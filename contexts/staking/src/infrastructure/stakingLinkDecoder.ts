/**
 * `info { type: "userFees" }.stakingLink` → `StakingLinkState`(HL wire 解码,ACL)。
 *
 * 🔴 不信 SDK 类型:`@nktkas/hyperliquid` 0.33.1 把 `stakingLink` 声明为 `{ type; stakingUser }`,
 * 但以 staking 方查询时 wire 实际是 `{ type: "stakingUser", tradingUser }`(SIGLA-1011 mainnet
 * 8 对已链接账户实测)。故入参按 `unknown` 收,逐形状判别。
 *
 * 形状(FINDINGS §3):
 *  - `null` → 未链接;
 *  - `{ type: "requested", stakingUser }` → 待 staking 方确认(只在 trading 方视角出现;staking 方在
 *    确认前读到的仍是 `null`——SIGLA-1017 testnet 实测);
 *  - `{ type: "tradingUser", stakingUser }` → 我是 trading 方;
 *  - `{ type: "stakingUser", tradingUser }` → 我是 staking 方。
 * 认不出的形状抛错——不可逆写路径上宁可让弹窗报错,也不把未知状态当「未链接」放出表单。
 */
import { isValidAddress, normalizeAddress, type Address } from "@sigla/shared-kernel";

import type { StakingLinkState } from "../domain/stakingLink";

function readAddress(record: Record<string, unknown>, key: string): Address | undefined {
  const value = record[key];
  return isValidAddress(value) ? normalizeAddress(value) : undefined;
}

export function decodeStakingLink(raw: unknown, self: Address): StakingLinkState {
  if (raw === null || raw === undefined) return { kind: "unlinked" };
  if (typeof raw === "object") {
    const record = raw as Record<string, unknown>;
    const me = normalizeAddress(self);
    switch (record["type"]) {
      case "requested":
        return { kind: "requested" };
      case "tradingUser": {
        const stakingUser = readAddress(record, "stakingUser");
        if (stakingUser !== undefined) {
          return { kind: "linked", role: "trading", tradingUser: me, stakingUser };
        }
        break;
      }
      case "stakingUser": {
        const tradingUser = readAddress(record, "tradingUser");
        if (tradingUser !== undefined) {
          return { kind: "linked", role: "staking", tradingUser, stakingUser: me };
        }
        break;
      }
    }
  }
  throw new Error(`decodeStakingLink: unrecognized stakingLink shape ${JSON.stringify(raw)}`);
}
