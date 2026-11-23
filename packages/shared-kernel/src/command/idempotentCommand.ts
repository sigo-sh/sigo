/**
 * IdempotentCommand — 幂等命令的 kernel 契约（SIGLA-1931，SIGLA-1926 约定 9）。
 *
 * 客户端在**发起**时生成 ULID `operationId`，服务端按聚合建唯一索引拒重、重放返回首次回执。
 * 这里只定形状与盖戳动作；拒重 / 回执存储是各 Worker 聚合自己的事。
 */
import { newUlid, type Ulid } from "../id/ulid";

/** 带幂等键的命令：`operationId` 由发起方一次生成、重试原样重发。 */
export type IdempotentCommand = { readonly operationId: Ulid };

/**
 * 给命令盖幂等戳。只准对**尚未带** `operationId` 的命令调用（类型层拒掉二次盖戳）：
 * 重试要复用首次的 `operationId`，拿着已盖戳的命令原样重发，再盖一次就是另一个操作。
 */
export function withOperationId<T extends object & { operationId?: never }>(
  cmd: T,
): T & IdempotentCommand {
  return { ...cmd, operationId: newUlid() };
}
