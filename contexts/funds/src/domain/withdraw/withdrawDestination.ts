/**
 * withdrawDestination —— USDC 提现目的地址校验（纯函数；ADR-0160，funds CONTEXT.md「提现目的地址」）。
 *
 * 只用于内嵌钱包在 Arbitrum route（CCTP / Legacy）上**用户填写**的目的地址；外部钱包固定为已连钱包、
 * HyperEVM route 只能到自身地址，都不经这里。两壳共用，同步返回。
 *
 * 校验顺序（任一命中即返回该 issue，不可提交）：
 *   1. `empty` / `invalid-format`：EVM 地址格式，大小写混排须与 EIP-55 校验和一致（全小写 / 全大写按规范放行）。
 *   2. 会丢币的协议地址，硬拦截：
 *      - `zero-address`：零地址；
 *      - `hypercore-system-address`：HyperCore system address（`0x20…` 派生族 + HYPE `0x2222…2222`）；
 *      - `bridge-contract`：Legacy bridge、CCTP extension、CCTP MessageTransmitterV2（当前网络）；
 *      - `usdc-contract`：Circle USDC、Legacy USDC（当前网络）。
 *   3. `own-master`：目的地 = 自身内嵌 master（调用方传入 `master` 即表示该口径适用）。内嵌钱包收到
 *      USDC 后会被自动桥原路桥回 HL，白付两笔 CCTP 手续费（SIGLA-1393 #6，修订 ADR-0160 决策 3）。
 *
 * **不按「是否合约」拦截**：智能合约钱包是合法收款方（ADR-0160）。制裁闸是异步的另一道，
 * 见 `withdrawDestinationScreening`。
 */
import { isAddress } from "viem";

import type { Address } from "@sigla/shared-kernel";

import { isHyperCoreSystemAddress } from "../hyperCoreSystemAddress";

export type WithdrawDestinationIssue =
  | "empty"
  | "invalid-format"
  | "zero-address"
  | "hypercore-system-address"
  | "bridge-contract"
  | "usdc-contract"
  | "own-master";

/** 当前网络的协议合约地址（结构上即 shared-kernel `NetworkConfig`）。 */
export interface WithdrawDestinationNetwork {
  getLegacyBridgeAddress(): Address;
  getCctpExtensionAddress(): Address;
  getCctpMessageTransmitterAddress(): Address;
  getCircleUsdcAddress(): Address;
  getLegacyUsdcAddress(): Address;
}

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/**
 * EIP-55：全小写 / 全大写不带校验和信息，放行；大小写混排必须与校验和一致。
 * viem `isAddress` 会把全大写判为非法，故只在混排时交给它验校验和。
 */
export function isWellFormedAddress(address: string): boolean {
  if (!ADDRESS_RE.test(address)) return false;
  const hex = address.slice(2);
  const mixedCase = hex !== hex.toLowerCase() && hex !== hex.toUpperCase();
  return !mixedCase || isAddress(address);
}

function sameAddress(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

export function validateWithdrawDestination({
  destination,
  network,
  master = null,
}: {
  readonly destination: string;
  readonly network: WithdrawDestinationNetwork;
  /** 内嵌钱包的自身 master；传入则目的地 = master 判 `own-master`。外部钱包不传。 */
  readonly master?: string | null;
}): WithdrawDestinationIssue | null {
  const trimmed = destination.trim();
  if (trimmed.length === 0) return "empty";
  if (!isWellFormedAddress(trimmed)) return "invalid-format";
  if (sameAddress(trimmed, ZERO_ADDRESS)) return "zero-address";
  if (isHyperCoreSystemAddress(trimmed)) return "hypercore-system-address";
  const bridges = [
    network.getLegacyBridgeAddress(),
    network.getCctpExtensionAddress(),
    network.getCctpMessageTransmitterAddress(),
  ];
  if (bridges.some((bridge) => sameAddress(trimmed, bridge))) return "bridge-contract";
  const usdcTokens = [network.getCircleUsdcAddress(), network.getLegacyUsdcAddress()];
  if (usdcTokens.some((token) => sameAddress(trimmed, token))) return "usdc-contract";
  if (master !== null && sameAddress(trimmed, master)) return "own-master";
  return null;
}
