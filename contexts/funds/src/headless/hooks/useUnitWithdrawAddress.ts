/**
 * useUnitWithdrawAddress — Unit 提现 protocol address 解析入口（SIGLA-876 AC2，ADR-0146）。
 *
 * 反向调用同一个 Unit `/gen` endpoint：`sourceChain="hyperliquid"`、`destinationChain=` 目的链、
 * `destinationAddress=` 用户填的外链地址，取回 HL 侧 protocol address。地址信任严格对齐 HL 官方：
 * 直接采用 Unit API 返回值，不做 guardian 验签（与充值同一套 `usableUnitAddress` 判据）。
 * **只有 `ready` 带地址**——前置条件不满足、网络读不到、响应自报失败一律 `unavailable`。
 *
 * 与充值版的关键差异：目的地地址是用户在表单里现填的（不是固定的 master 地址），换一个字符
 * 就该重新解析一遍——调用方应只在**格式已通过本地校验**（`validateUnitWithdrawDestination`）后
 * 才把 `destinationAddress` 传入并置 `enabled: true`，否则会对着明显错误的地址反复打 Unit API。
 * 与官方一致只在内存缓存，不落盘。
 */
import { useQuery } from "@tanstack/react-query";

import { useCurrentNetwork } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";

import type { FundingCapability } from "../../domain/funding-capability/FundingCapability";
import {
  UNIT_HYPERLIQUID_DESTINATION_CHAIN,
  usableUnitAddress,
} from "../../domain/unit/UnitGeneratedAddress";
import { getUnitVendorConfig } from "../../infrastructure/unit/unitVendorConfig";
import { useFundsIo } from "../providers/fundsIo";

export interface UseUnitWithdrawAddressOptions {
  /** `kind: "unit-withdraw"` 的 capability；其余 kind 或 null 恒 `idle`。 */
  readonly capability: FundingCapability | null;
  /** 用户填的外链目的地址；调用方应先过本地格式校验再传入。 */
  readonly destinationAddress: string | null;
  /** 由调用方决定何时真的发请求（如「用户已按 Continue」），而不是随打字逐键触发。 */
  readonly enabled: boolean;
}

export type UnitWithdrawAddressState =
  | { readonly status: "idle" }
  | { readonly status: "unavailable" }
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly protocolAddress: string };

export function useUnitWithdrawAddress(
  options: UseUnitWithdrawAddressOptions,
): UnitWithdrawAddressState {
  const { capability, destinationAddress, enabled } = options;
  const vendorAssetSymbol = capability?.vendorAssetSymbol ?? null;
  const network = useCurrentNetwork();
  const io = useFundsIo();

  const isRequestable =
    enabled &&
    capability !== null &&
    capability.kind === "unit-withdraw" &&
    vendorAssetSymbol !== null &&
    destinationAddress !== null &&
    destinationAddress.trim() !== "";

  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- io 是 FundsRuntime 注入的页面常量（同 network），不参与缓存身份
  const query = useQuery<string | null, Error>({
    queryKey: [
      "funds",
      "unit-withdraw-address",
      network,
      capability?.id ?? null,
      capability?.chain.id ?? null,
      vendorAssetSymbol,
      destinationAddress,
    ],
    enabled: isRequestable,
    staleTime: 0,
    queryFn: async () => {
      const generated = await io.readUnitGeneratedAddress(getUnitVendorConfig(network).apiUrl, {
        // 提现方向反过来：源链恒为 hyperliquid，目的链是用户要提去的那条外链。
        sourceChain: UNIT_HYPERLIQUID_DESTINATION_CHAIN,
        destinationChain: capability!.chain.id,
        asset: vendorAssetSymbol!,
        destinationAddress: destinationAddress! as Address,
      });
      return usableUnitAddress(generated);
    },
  });

  if (!enabled) return { status: "idle" };
  if (!isRequestable) return { status: "unavailable" };
  if (query.isPending) return { status: "loading" };
  if (query.isError || !query.data) return { status: "unavailable" };
  return { status: "ready", protocolAddress: query.data };
}
