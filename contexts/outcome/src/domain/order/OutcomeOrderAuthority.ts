/**
 * HL `orderStatus`（按 cloid 查）回的订单权威态（镜像 spot `SpotOrderAuthority`；ADR-0031 不共享）。
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-order-status-by-oid-or-cloid
 * `unknown` = `unknownOid`（HL 尚无此单，或查询本身不可用）。
 */
export type OutcomeOrderAuthority =
  | { readonly status: "unknown" }
  | { readonly status: "rejected"; readonly reason: string }
  | {
      readonly status: "existing";
      readonly orderStatus: string;
      readonly oid: number;
    };
