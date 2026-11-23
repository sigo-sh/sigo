// apps/server 自有路由的契约（无 context 归属：探针；ADR-0319 §1）。`/version` 是 ADR-0319 §3 的唯一无版本例外，不在此列。
export { pingEndpoint } from "./ping";
