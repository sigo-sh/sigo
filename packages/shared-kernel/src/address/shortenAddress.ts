/**
 * 地址缩写（`0x1234…abcd`），两壳共用的展示格式。短地址（<=13 字符）原样返回，避免截断出无意义的省略结果；
 * 空值给空串（可选字段直接传入）。
 */
export function shortenAddress(address?: string): string {
  if (!address) return "";
  if (address.length <= 13) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/** 交易 hash 缩写（同地址口径 `0x1234…abcd`）；hash 不是地址，单列以免把 `Address` 类型放宽。 */
export function shortenHash(hash: string): string {
  return `${hash.slice(0, 6)}…${hash.slice(-4)}`;
}
