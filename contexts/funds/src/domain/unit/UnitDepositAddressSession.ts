/**
 * UnitDepositAddressSession — Unit 充值地址的**会话内漂移检测**（SIGLA-1398 包 G，补 ADR-0146 修订）。
 *
 * ADR-0146 维持「信任 Unit API 返回的地址、不做 guardian 验签」。这里是它的最低防线之一：同一会话内
 * `(network, chain, asset, master)` 维度记下**第一次**拿到的地址，之后重取结果不一样就判漂移，调用方
 * 停止展示地址与二维码。漂移**粘滞**到会话结束（刷新页面 / 重启 App 才复位）——一旦被换过一次，
 * 之后即使又变回原值也不再可信。不持久化（ADR-0146 本身不假设跨会话复用）。
 *
 * EVM 地址大小写只是 checksum 呈现，按小写比较；BTC bech32 / Solana / Zcash base58 大小写有语义，逐字比较。
 */
import { unitWithdrawChainFamily } from "./unitWithdrawDestination";

export type UnitDepositAddressObservation = "first" | "same" | "drifted";

export interface UnitDepositAddressSession {
  /** 记录一次观察并返回结论；已漂移的 key 恒返回 `drifted`。 */
  observe(key: string, chainId: string, address: string): UnitDepositAddressObservation;
  clear(): void;
}

function comparable(chainId: string, address: string): string {
  return unitWithdrawChainFamily(chainId) === "evm" ? address.toLowerCase() : address;
}

export function createUnitDepositAddressSession(): UnitDepositAddressSession {
  const first = new Map<string, string>();
  const drifted = new Set<string>();
  return {
    observe(key, chainId, address) {
      if (drifted.has(key)) return "drifted";
      const current = comparable(chainId, address);
      const seen = first.get(key);
      if (seen === undefined) {
        first.set(key, current);
        return "first";
      }
      if (seen === current) return "same";
      drifted.add(key);
      return "drifted";
    },
    clear() {
      first.clear();
      drifted.clear();
    },
  };
}
