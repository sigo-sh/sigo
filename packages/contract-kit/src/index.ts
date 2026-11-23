/**
 * `@sigla/contract-kit` 的 `.` 门（ADR-0319 §2）：描述符构造器、类型派生、兼容检查——纯数据，两壳与 Worker 共用。
 * 各 context 的 `src/contract/**` 只许 import `zod`、本门与其它 context 的 `/contract`（ESLint `contract-boundary`）。
 * Hono 侧挂载在 `/hono`，客户端派生在 `/client`。
 */
export type { TraceCarrier } from "@sigla/observability";

export {
  assertCompatible,
  compatibilityProblems,
  ContractIncompatibleError,
  contractProblems,
  type AnyDescriptor,
  type ContractSet,
} from "./compat";
export {
  carriesBody,
  defineEndpoint,
  endpointId,
  type AnyEndpoint,
  type EndpointDescriptor,
  type EndpointExample,
  type EndpointInput,
  type EndpointParsedInput,
  type EndpointResponseBody,
  type EndpointResult,
  type HttpMethod,
  type SuccessStatus,
} from "./endpoint";
export { ContractInputError, ContractResponseError } from "./errors";
export {
  createRpcClient,
  defineRpc,
  parseRpcInput,
  rpcMethod,
  rpcMethodId,
  type AnyRpc,
  type AnyRpcMethod,
  type RpcClient,
  type RpcContract,
  type RpcDescriptor,
  type RpcExample,
  type RpcInput,
  type RpcMethodDescriptor,
  type RpcOutputBody,
  type RpcParsedInput,
  type RpcResult,
} from "./rpc";
export { ContractDefinitionError, findStrictObject } from "./schema";
export type { DeepReadonly } from "./types";
export {
  defineSocket,
  socketId,
  type AnySocket,
  type SocketDescriptor,
  type SocketExample,
} from "./socket";
export { versionProbeEndpoint } from "./versionProbe";
