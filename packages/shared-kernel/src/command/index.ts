// command — 幂等命令契约：`IdempotentCommand` 形状 + `withOperationId` 盖戳（SIGLA-1931）。
export { withOperationId } from "./idempotentCommand";
export type { IdempotentCommand } from "./idempotentCommand";
