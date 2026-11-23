/** Polymarket 读聚合面（公开、零身份、边缘缓存）的路径前缀（ADR-0319 §3：`/api/<ctx>/v1`）。 */
export const PREDICTION_API_BASE = "/api/prediction/v1";

/** Polymarket builder 签名面（密钥只在服务端，ADR-0068）的路径前缀。归属 prediction：只有 prediction 交易面消费它。 */
export const BUILDER_API_BASE = "/api/builder/v1";
