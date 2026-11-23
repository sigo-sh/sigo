import type { z } from "zod";

import type { TraceCarrier } from "@sigla/observability";

import { ContractInputError, ContractResponseError, summarizeIssues } from "./errors";
import { ContractDefinitionError, objectShapeKeys } from "./schema";
import { assertShapes } from "./shapes";
import type { DeepReadonly } from "./types";

/**
 * 跨 Worker RPC 描述符（ADR-0319 §1 §4）：一个命名入口（`WorkerEntrypoint`）的全部方法。
 *
 * 每个方法的线上签名恒为 `(input: 对象, trace: TraceCarrier)`：入参只有一个对象（新增字段可缺省即向后兼容，位置参数做不到），
 * 末位是 ADR-0317 §4 的 `TraceCarrier`。入参与出参都宽进——`z.object`，未知字段剥掉不拒；`defineRpc` 构造时拒收任何
 * strict object（§4 机检）。被调方用 `parseRpcInput` 解析入参，调用方经 `createRpcClient` 解析出参。
 */

export interface RpcExample<I extends z.ZodType, O extends z.ZodType> {
  readonly name: string;
  readonly input: z.input<I>;
  readonly output: z.input<O>;
}

export interface RpcMethodDescriptor<
  I extends z.ZodObject = z.ZodObject,
  O extends z.ZodType = z.ZodType,
> {
  readonly input: I;
  readonly output: O;
  readonly examples: readonly [RpcExample<I, O>, ...RpcExample<I, O>[]];
}

/** 不关心具体 schema 的方法描述符。 */
export interface AnyRpcMethod {
  readonly input: z.ZodObject;
  readonly output: z.ZodType;
  readonly examples: readonly {
    readonly name: string;
    readonly input: unknown;
    readonly output: unknown;
  }[];
}

export interface RpcDescriptor<
  N extends string = string,
  M extends Readonly<Record<string, AnyRpcMethod>> = Readonly<Record<string, AnyRpcMethod>>,
> {
  readonly kind: "rpc";
  /** 命名入口名（wrangler `entrypoint`）。 */
  readonly name: N;
  readonly methods: M;
}

export type AnyRpc = RpcDescriptor;

/** 写一个方法（让 `examples` 按该方法的 schema 做类型检查）。 */
export function rpcMethod<I extends z.ZodObject, O extends z.ZodType>(
  method: RpcMethodDescriptor<I, O>,
): RpcMethodDescriptor<I, O> {
  return method;
}

export function rpcMethodId(rpc: Pick<AnyRpc, "name">, method: string): string {
  return `${rpc.name}.${method}`;
}

export function defineRpc<
  const N extends string,
  M extends Readonly<Record<string, AnyRpcMethod>>,
>(spec: { readonly name: N; readonly methods: M }): RpcDescriptor<N, M> {
  for (const [method, descriptor] of Object.entries(spec.methods)) {
    const id = rpcMethodId(spec, method);
    if (objectShapeKeys(descriptor.input) === null)
      throw new ContractDefinitionError(`${id}：入参必须是一个 z.object（新增字段可缺省才能宽进）`);
    if (descriptor.examples.length === 0)
      throw new ContractDefinitionError(`${id}：至少一份 examples`);
  }
  return Object.freeze({ kind: "rpc", name: spec.name, methods: spec.methods });
}

type Method<D extends AnyRpc, K extends keyof D["methods"]> = D["methods"][K];

/** 方法的入参（调用方传的形）。 */
export type RpcInput<D extends AnyRpc, K extends keyof D["methods"]> = z.input<
  Method<D, K>["input"]
>;
/** 方法的入参（被调方解析后）。 */
export type RpcParsedInput<D extends AnyRpc, K extends keyof D["methods"]> = z.output<
  Method<D, K>["input"]
>;
/** 方法的出参（被调方回的线上形；深只读，领域的 readonly 类型直接可回）。 */
export type RpcOutputBody<D extends AnyRpc, K extends keyof D["methods"]> = DeepReadonly<
  z.input<Method<D, K>["output"]>
>;
/** 方法的出参（调用方宽松解析后）。 */
export type RpcResult<D extends AnyRpc, K extends keyof D["methods"]> = z.output<
  Method<D, K>["output"]
>;

/**
 * 线上契约：被调方 `WorkerEntrypoint` 实现它、service binding 按它定型。每个方法末位是必填 `TraceCarrier`
 *（`TracedRpc<RpcContract<D>>` 恒成立）。
 */
export type RpcContract<D extends AnyRpc> = {
  readonly [K in keyof D["methods"]]: (
    input: RpcInput<D, K>,
    trace: TraceCarrier,
  ) => Promise<RpcOutputBody<D, K>>;
};

/** 调用方拿到的客户端：trace 自动补、出参已宽松解析。 */
export type RpcClient<D extends AnyRpc> = {
  readonly [K in keyof D["methods"]]: (input: RpcInput<D, K>) => Promise<RpcResult<D, K>>;
};

/** 被调方：解析入参（宽进：未知字段剥掉；缺必填 / 类型错抛 `ContractInputError`）。 */
export function parseRpcInput<D extends AnyRpc, K extends keyof D["methods"] & string>(
  rpc: D,
  method: K,
  input: unknown,
): RpcParsedInput<D, K> {
  assertShapes(rpc);
  const parsed = rpc.methods[method]!.input.safeParse(input);
  if (!parsed.success)
    throw new ContractInputError(rpcMethodId(rpc, method), summarizeIssues(parsed.error));
  return parsed.data as RpcParsedInput<D, K>;
}

/**
 * 调用方：把 service binding 包成客户端。每次调用在末位补 `trace()`（Worker 里传 observability 的 `currentTraceCarrier`），
 * 出参按 output schema 宽松解析，不合契约抛 `ContractResponseError`。
 */
export function createRpcClient<D extends AnyRpc>(
  stub: RpcContract<D>,
  rpc: D,
  options: { readonly trace: () => TraceCarrier },
): RpcClient<D> {
  const target = stub as unknown as Record<
    string,
    (input: unknown, trace: TraceCarrier) => Promise<unknown>
  >;
  const client: Record<string, (input: unknown) => Promise<unknown>> = {};
  for (const [method, descriptor] of Object.entries(rpc.methods)) {
    client[method] = async (input) => {
      assertShapes(rpc);
      const raw = await target[method]!(input, options.trace());
      const parsed = descriptor.output.safeParse(raw);
      if (!parsed.success)
        throw new ContractResponseError(rpcMethodId(rpc, method), summarizeIssues(parsed.error));
      return parsed.data;
    };
  }
  return client as RpcClient<D>;
}
