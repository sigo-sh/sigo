const EIP_7702_DELEGATION_PREFIX = "0xef0100";

/** 钱包地址在目标链上的 code 是否代表普通合约账户。 */
export function isContractWalletCode(code: string | undefined): boolean {
  if (code === undefined) return false;
  const normalized = code.toLowerCase();
  return normalized !== "0x" && !normalized.startsWith(EIP_7702_DELEGATION_PREFIX);
}
