/**
 * UnitGeneratedAddress — Unit `/gen/...` 响应的领域形状与可用性判据（ADR-0146）。
 *
 * 地址信任严格对齐 HL 官方：直接采用 Unit API（HTTPS）返回的 `address`，**不做 guardian 验签**。
 * 这里只挡「响应本身说自己没成功」的情况（`status` 非 OK / 地址为空），不是信任判据。
 * https://docs.hyperunit.xyz/developers/api/generate-address
 */

/** Unit `destinationChain` 常量：HL 侧目的地在 Unit 协议里恒为这一个字面量。 */
export const UNIT_HYPERLIQUID_DESTINATION_CHAIN = "hyperliquid";

/** ACL 归一化后的 `/gen/...` 响应。 */
export interface UnitGeneratedAddress {
  readonly address: string;
  readonly status: string;
}

/** 响应可用 ⇒ 返回地址；否则 `null`。 */
export function usableUnitAddress(generated: UnitGeneratedAddress): string | null {
  if (generated.status.toUpperCase() !== "OK") return null;
  const address = generated.address.trim();
  return address === "" ? null : address;
}
