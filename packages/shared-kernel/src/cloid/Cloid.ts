/**
 * Cloid — HL client order id（128-bit hex），协议 Value Object（ADR-0009 / ADR-0031）。
 *
 * HL 下单可附带 client-supplied order id（`cloid`），用于乐观本地态索引与断线 reconcile。
 * 形态由 HL 协议固定（`0x` + 32 hex chars），perps/spot/outcome 共用同一 VO——
 * 各 context 的 OrderSession 聚合引用它，不再各自重定义。
 */
export type Cloid = `0x${string}`;

/** 是不是 HL cloid 的形态（`0x` + 32 位 hex，16 字节）；外部给的 cloid 发给 HL 之前先过这一道。 */
export function isCloid(value: string): value is Cloid {
  return /^0x[0-9a-f]{32}$/i.test(value);
}

/** cloid 生成端口（实现见 {@link createCryptoCloidGenerator}，测试可注入 fake）。 */
export interface CloidGenerator {
  next(): Cloid;
}
