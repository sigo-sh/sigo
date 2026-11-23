import type { z } from "zod";

import { ContractDefinitionError } from "./schema";

/**
 * WebSocket 描述符（ADR-0319 §1）：握手路径 + 双向帧。客户端发的帧是客户端输入（服务端严格解析）；服务端推的帧宽进
 *（不许 strict，客户端剥掉不认识的字段）。凭据走子协议、版本走 `sigla_app` 查询参数，都是传输关注点，不进描述符。
 */

export interface SocketExample<C extends z.ZodType, S extends z.ZodType> {
  readonly name: string;
  readonly clientMessages: readonly z.input<C>[];
  readonly serverMessages: readonly z.input<S>[];
}

export interface SocketDescriptor<
  P extends string = string,
  C extends z.ZodType = z.ZodType,
  S extends z.ZodType = z.ZodType,
> {
  readonly kind: "socket";
  /** 完整握手路径（含 `/api/<ctx>/v1` 前缀）。 */
  readonly path: P;
  /** 客户端 → 服务端的帧（只推不收的通道写 `z.never()`）。 */
  readonly clientMessage: C;
  /** 服务端 → 客户端的帧。 */
  readonly serverMessage: S;
  readonly examples: readonly [SocketExample<C, S>, ...SocketExample<C, S>[]];
}

export interface AnySocket {
  readonly kind: "socket";
  readonly path: string;
  readonly clientMessage: z.ZodType;
  readonly serverMessage: z.ZodType;
  readonly examples: readonly {
    readonly name: string;
    readonly clientMessages: readonly unknown[];
    readonly serverMessages: readonly unknown[];
  }[];
}

export function socketId(socket: Pick<AnySocket, "path">): string {
  return `WS ${socket.path}`;
}

export function defineSocket<const P extends string, C extends z.ZodType, S extends z.ZodType>(
  spec: Omit<SocketDescriptor<P, C, S>, "kind">,
): SocketDescriptor<P, C, S> {
  const id = socketId(spec);
  if (!spec.path.startsWith("/")) throw new ContractDefinitionError(`${id}：path 必须以 / 开头`);
  if (spec.examples.length === 0) throw new ContractDefinitionError(`${id}：至少一份 examples`);
  return Object.freeze({ ...spec, kind: "socket" });
}
