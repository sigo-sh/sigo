/**
 * fetchWalletDeployed — relayer `GET /deployed?address=…&type=WALLET`：一个 deposit wallet
 * 在 relayer registry 里是否已部署。
 *
 * 🔴 **`type=WALLET` 必须显式带上**——relayer 的 `type` **缺省是 `SAFE` 不是「任意」**（实读 SDK
 * `isWalletDeployed`：DEPOSIT_WALLET → `type=WALLET`，其余不带）。漏传 = 在问**另一种钱包**存不存在，
 * 恒得到错误答案（ADR-0067 决策 5）。这是最容易静默错的一处，故集成测专门盯它。
 *
 * 🔴 **这是 relayer registry 的真相，不是链上 bytecode**：CLOB 接不接单看 registry，registry 更新
 * 滞后于 mined（ADR-0067 决策 5）⇒ 门的 deploy 判据用它，不用 `PolymarketChainReader.areDeployed`
 * （那读的是 bytecode，供账户解析/充值用，另一回事）。
 *
 * 免鉴权公共 GET（OpenAPI `security: []`）→ 裸 ky，不引 SDK。
 */
import type { Address } from "@sigla/shared-kernel";

import { relayerClient } from "./relayerClient";

interface RelayerDeployedDto {
  readonly deployed: boolean;
}

export interface FetchWalletDeployedOptions {
  readonly address: Address;
  readonly signal?: AbortSignal;
}

/** 返回该 deposit wallet 是否已在 relayer registry 部署。 */
export async function fetchWalletDeployed(options: FetchWalletDeployedOptions): Promise<boolean> {
  const { address, signal } = options;
  const dto = await relayerClient
    .get("deployed", {
      // 🔴 type=WALLET 不可省——见文件头。
      searchParams: { address, type: "WALLET" },
      ...(signal ? { signal } : {}),
    })
    .json<RelayerDeployedDto>();
  return dto.deployed === true;
}
