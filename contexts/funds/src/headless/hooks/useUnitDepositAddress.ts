/**
 * useUnitDepositAddress — Unit 充值收款地址读入口（SIGLA-873，ADR-0146）。
 *
 * 输入 Unit `unit-deposit` capability + 用户 HL master 地址；调 Unit `/gen/:src/hyperliquid/
 * :asset/:addr`，发布 `loading | ready(address) | unavailable`。地址信任严格对齐 HL 官方：
 * 直接采用 Unit API 返回值，不做 guardian 验签。前置条件不满足、网络读不到、响应自报失败
 * 一律 `unavailable`，不带地址。
 *
 * 同链系资产（EVM / Solana）复用同一地址属 Unit 行为，本 hook 不做假设——逐 capability 独立请求，
 * React Query 按 (network, sourceChain, vendorAssetSymbol, masterAddress) 天然去重/缓存。
 * 与官方一致只在内存缓存，不落盘。
 *
 * ADR-0146 修订（SIGLA-1398 包 G）：信任 Unit 地址不变，但加两道最低防线——① 按 `capability.chain.id` 做格式校验，
 * 不合规当作不可用；② 同一会话内 `(network, chain, asset, master)` 的地址一旦变化即判漂移，停止展示
 * （`unavailable` + `reason: "changed"`），壳显示「地址变更，请刷新或联系支持」。
 */
import { useQuery } from "@tanstack/react-query";

import { useCurrentNetwork } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";

import type { FundingCapability } from "../../domain/funding-capability/FundingCapability";
import { isValidUnitDepositAddress } from "../../domain/unit/unitDepositAddress";
import { createUnitDepositAddressSession } from "../../domain/unit/UnitDepositAddressSession";
import {
  UNIT_HYPERLIQUID_DESTINATION_CHAIN,
  usableUnitAddress,
} from "../../domain/unit/UnitGeneratedAddress";
import { getUnitVendorConfig } from "../../infrastructure/unit/unitVendorConfig";
import { useFundsIo } from "../providers/fundsIo";

type UnitDepositAddressRead =
  | { readonly kind: "address"; readonly address: string }
  | { readonly kind: "unusable" }
  | { readonly kind: "drifted" };

export interface UseUnitDepositAddressOptions {
  /** `kind: "unit-deposit"` 的 capability；其余 kind 或 null 恒 `unavailable`。 */
  readonly capability: FundingCapability | null;
  readonly masterAddress: Address | null;
  readonly enabled: boolean;
}

/** 会话内首个地址的记录；模块级，页面刷新 / App 重启即复位（不持久化）。 */
export const unitDepositAddressSession = createUnitDepositAddressSession();

/** `unavailable` 的原因：`changed` = 会话内地址漂移（壳给专门文案），缺省 = 暂不可用。 */
export type UnitDepositAddressUnavailableReason = "changed";

export type UnitDepositAddressState =
  | { readonly status: "unavailable"; readonly reason?: UnitDepositAddressUnavailableReason }
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly address: string };

export function useUnitDepositAddress(
  options: UseUnitDepositAddressOptions,
): UnitDepositAddressState {
  const { capability, masterAddress, enabled } = options;
  const vendorAssetSymbol = capability?.vendorAssetSymbol ?? null;
  const network = useCurrentNetwork();
  const io = useFundsIo();

  const isRequestable =
    enabled &&
    capability !== null &&
    capability.kind === "unit-deposit" &&
    vendorAssetSymbol !== null &&
    masterAddress !== null;

  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- io 是 FundsRuntime 注入的页面常量（同 network），不参与缓存身份
  const query = useQuery<UnitDepositAddressRead, Error>({
    queryKey: [
      "funds",
      "unit-deposit-address",
      network,
      capability?.id ?? null,
      capability?.chain.id ?? null,
      vendorAssetSymbol,
      masterAddress,
    ],
    enabled: isRequestable,
    staleTime: 0,
    queryFn: async () => {
      const generated = await io.readUnitGeneratedAddress(getUnitVendorConfig(network).apiUrl, {
        sourceChain: capability!.chain.id,
        destinationChain: UNIT_HYPERLIQUID_DESTINATION_CHAIN,
        asset: vendorAssetSymbol!,
        destinationAddress: masterAddress!,
      });
      const address = usableUnitAddress(generated);
      if (address === null) return { kind: "unusable" };
      // 格式不合规 = 不是这条链的地址：当作不可用，不进漂移记录（不让坏值占住「第一次」）。
      if (!isValidUnitDepositAddress(capability!.chain.id, address, network)) {
        return { kind: "unusable" };
      }
      const key = [network, capability!.chain.id, vendorAssetSymbol, masterAddress].join(":");
      const observation = unitDepositAddressSession.observe(key, capability!.chain.id, address);
      return observation === "drifted" ? { kind: "drifted" } : { kind: "address", address };
    },
  });

  if (!isRequestable) return { status: "unavailable" };
  if (query.isPending) return { status: "loading" };
  if (query.isError || query.data.kind === "unusable") return { status: "unavailable" };
  if (query.data.kind === "drifted") return { status: "unavailable", reason: "changed" };
  return { status: "ready", address: query.data.address };
}
