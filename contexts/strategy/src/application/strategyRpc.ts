import type { z } from "zod";

import type { RpcClient } from "@sigla/contract-kit";

import type { StrategyRpcContractDescriptor } from "../contract/strategyRpc";

/** 入参没过入口的 zod 校验（调用方与 strategy Worker 版本对不上时才会出现）。 */
export interface InvalidStrategyRequest {
  readonly ok: false;
  readonly error: "invalid_request";
  readonly message: string;
}

type Issue = z.core.$ZodIssue;

/**
 * 第一条问题；二选一的请求（区间 `from`/`to` 或 `lookback`…）整体不匹配时，钻进问题最少的那一支——联合本身只有一句「二选
 * 一」，看不出是哪个字段错了。
 */
function firstIssue(issues: readonly Issue[], prefix: readonly PropertyKey[] = []): Issue | null {
  const [issue] = issues;
  if (issue === undefined) return null;
  const path = [...prefix, ...issue.path];
  if (issue.code === "invalid_union" && issue.errors.length > 0) {
    const closest = issue.errors.reduce((best, branch) =>
      branch.length < best.length ? branch : best,
    );
    const inner = firstIssue(closest, path);
    if (inner !== null) return inner;
  }
  return { ...issue, path };
}

/**
 * `StrategyRpc` 入参校验（真入口与 `@sigla/strategy/testing` 的进程内替身共用）：不过 → `invalid_request`，消息带第一条问题的
 * 字段路径（给调用方的 AI 改参数用）。
 */
export function parseRpcRequest<Schema extends z.ZodType>(
  schema: Schema,
  request: unknown,
): { readonly ok: true; readonly data: z.output<Schema> } | InvalidStrategyRequest {
  const parsed = schema.safeParse(request);
  if (parsed.success) return { ok: true, data: parsed.data };
  const issue = firstIssue(parsed.error.issues);
  return {
    ok: false,
    error: "invalid_request",
    message:
      issue === null
        ? "invalid request"
        : `${issue.path.map(String).join(".") || "request"}: ${issue.message}`,
  };
}

/**
 * 宽进的两层校验（ADR-0319 §4）：先按线上契约的请求形状解析（每一层剥掉本版不认识的字段），再按领域 schema 校验业务规则（严格对象
 * 此时已不会因多余字段拒收）。任一层不过 → `invalid_request`（消息带字段路径，给调用方的 AI 改参数用）。
 */
export function parseWireRequest<Wire extends z.ZodType, Domain extends z.ZodType>(
  wire: Wire,
  domain: Domain,
  request: unknown,
): { readonly ok: true; readonly data: z.output<Domain> } | InvalidStrategyRequest {
  const shaped = parseRpcRequest(wire, request);
  return shaped.ok ? parseRpcRequest(domain, shaped.data) : shaped;
}

export interface StrategyOverviewRequest {
  readonly scriptId: string;
  readonly versionId?: string | undefined;
}

/** 一个部署的快照；给了 `versionId`（换版本的目标）时一并校验它是这个部署的脚本的版本。 */
export interface PaperDeploymentRequest {
  readonly deploymentId: string;
  readonly versionId?: string | undefined;
}

export interface SwitchPaperDeploymentRequest {
  readonly deploymentId: string;
  readonly versionId: string;
}

/**
 * strategy Worker 命名 RPC 入口 `StrategyRpc` 的调用方端口（service binding，ADR-0231 §2）：同平台的可信 Worker（目前是 apps/bot 的
 * strategy tool）代某个所有者读写策略。入参出参都由线上契约 `strategyRpcContract`（`@sigla/strategy/contract`，ADR-0319：单个对象、
 * 宽进）派生——出参是完整的宽进 schema（与 HTTP 响应共用视图），调用方拿到的形状与领域结果类型同形（`contractConformance.test.ts`
 * 双向守），不再在调用方收窄。strategy context 不知道调用方是谁（不开 `/bot` 门）：所有者身份由调用方给（它自己验过会话），入口按
 * 契约与领域 schema 重新校验入参。命名入口不对公网开放，App / Web 走 HTTP 路由与会话门。改契约先发 strategy 再发调用方；只做加法。
 */
export type StrategyRpcPort = RpcClient<StrategyRpcContractDescriptor>;
