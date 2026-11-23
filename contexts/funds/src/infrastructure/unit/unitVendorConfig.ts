/**
 * unitVendorConfig — Unit vendor 的网络级配置（SIGLA-294）。
 *
 * 不含 guardian roster：地址信任对齐 HL 官方，不验签（ADR-0146）。
 */
import type { Network } from "@sigla/shared-kernel";

import { getHyperUnitConfiguration } from "../core-token-send/HyperUnitProtocolReader";

export interface UnitVendorConfig {
  readonly apiUrl: string;
}

export function getUnitVendorConfig(network: Network): UnitVendorConfig {
  return {
    apiUrl: getHyperUnitConfiguration(network).apiUrl,
  };
}
