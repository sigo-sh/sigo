/**
 * Sigla 交易执行环境 Worker 入口（ADR-0320 §1，SIG-88）：委托 key 只在这里。只放壳：DO 类装配 / 路由 / bindings；用例在
 * `@sigla/trade-execution/server`。bot / strategy 经命名入口 `TradeExecutionRpc` 提交写意图；两壳经会话鉴权的 HTTP 管委托、交易策略、
 * kill switch 与交易审批结算。只依赖 server（会话复验），不绑 bot / strategy。
 */
import { createExecutionApp } from "./app";
import type { Env } from "./bindings";
import { ExecutionOwner as ExecutionOwnerDurableObject } from "./owner/ExecutionOwner";
import {
  observeExecution,
  observeExecutionDurableObject,
  observeExecutionEntrypoint,
} from "./platform/observability";
import { TradeExecutionRpc as TradeExecutionRpcEntrypoint } from "./rpc/TradeExecutionRpc";

export const ExecutionOwner = observeExecutionDurableObject(ExecutionOwnerDurableObject);
// 同名类型：`wrangler types` 生成的 `DurableObjectNamespace<import("./index").ExecutionOwner>` 要的是实例类型。
export type ExecutionOwner = ExecutionOwnerDurableObject;
export const TradeExecutionRpc = observeExecutionEntrypoint(TradeExecutionRpcEntrypoint);

const app = createExecutionApp();

// Cloudflare 模块 Worker 契约：入口必须 default export（eslint 白名单第 7 条）。
export default observeExecution({ fetch: app.fetch } satisfies ExportedHandler<Env>);
