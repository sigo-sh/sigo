import type { z } from "zod";

import { endpointId, type AnyEndpoint } from "./endpoint";
import { summarizeIssues } from "./errors";
import { rpcMethodId, type AnyRpc, type AnyRpcMethod } from "./rpc";
import { shapeProblems } from "./shapes";
import { socketId, type AnySocket } from "./socket";

/**
 * 契约兼容检查（ADR-0319 §5）：拿样例跨版本互解，不比 schema 结构。
 *
 * - 端点（客户端 → Worker；Worker 先发、客户端后到）：旧 `request` 样例能被新 request schema 解析；新 `response` 样例能被旧
 *   response schema 解析。
 * - RPC 方法（Worker ↔ Worker，渐进部署会混跑）：上面两条，外加新入参样例能被旧入参 schema 解析、旧出参样例能被新出参 schema 解析。
 * - WS：旧客户端帧样例能被新客户端帧 schema 解析；新服务端帧样例能被旧服务端帧 schema 解析。
 * - 旧版本有、新版本没有的描述符 = 删除，不兼容（是否还有支持窗口内的客户端引用由调用方——SIG-79 的 CI job——决定比哪些旧版本）。
 *
 * 加必填请求字段：旧样例缺它 → 新 schema 拒 → 不兼容；加可选字段：旧样例照过 → 兼容；响应加字段：旧 schema 剥掉 → 兼容。
 * 样例本身先对自己的 schema 自检（`contractProblems`），写错的样例不能让比较失真。
 */

export type AnyDescriptor = AnyEndpoint | AnyRpc | AnySocket;
/** 一个 context 的 `/contract` 门导出的描述符集合（键是导出名，比较按描述符身份，不按键）。 */
export type ContractSet = Readonly<Record<string, AnyDescriptor>>;

type Unit =
  | { readonly kind: "endpoint"; readonly id: string; readonly endpoint: AnyEndpoint }
  | { readonly kind: "rpc"; readonly id: string; readonly method: AnyRpcMethod }
  | { readonly kind: "socket"; readonly id: string; readonly socket: AnySocket };

function isDescriptor(value: AnyDescriptor | ContractSet): value is AnyDescriptor {
  const kind = (value as { readonly kind?: unknown }).kind;
  return kind === "endpoint" || kind === "rpc" || kind === "socket";
}

/** 摊平成按身份索引的比较单元：端点按「方法 路径」，RPC 按「入口.方法」，WS 按路径。 */
function unitsOf(input: AnyDescriptor | ContractSet): Map<string, Unit> {
  const units = new Map<string, Unit>();
  const add = (unit: Unit) => units.set(unit.id, unit);
  for (const descriptor of isDescriptor(input) ? [input] : Object.values(input)) {
    if (descriptor.kind === "endpoint")
      add({ kind: "endpoint", id: endpointId(descriptor), endpoint: descriptor });
    else if (descriptor.kind === "socket")
      add({ kind: "socket", id: socketId(descriptor), socket: descriptor });
    else
      for (const [name, method] of Object.entries(descriptor.methods))
        add({ kind: "rpc", id: rpcMethodId(descriptor, name), method });
  }
  return units;
}

function check(problems: string[], schema: z.ZodType, value: unknown, what: () => string): void {
  const parsed = schema.safeParse(value);
  if (!parsed.success) problems.push(`${what()}：${summarizeIssues(parsed.error)}`);
}

/** 样例对自身 schema 的自检：每份样例都必须能被本描述符解析。 */
export function contractProblems(contract: AnyDescriptor | ContractSet): string[] {
  const problems: string[] = [];
  // 宽进形态（构造期不查，见 shapes.ts）：契约单测 / 兼容闸在这里兜住。
  const descriptors = isDescriptor(contract) ? [contract] : Object.values(contract);
  for (const descriptor of descriptors) problems.push(...shapeProblems(descriptor));
  for (const unit of unitsOf(contract).values()) {
    if (unit.kind === "endpoint") {
      const { request, response, status } = unit.endpoint;
      for (const example of unit.endpoint.examples) {
        check(
          problems,
          request,
          example.request,
          () => `${unit.id} 样例「${example.name}」的 request`,
        );
        if (status !== 204)
          check(
            problems,
            response,
            example.response,
            () => `${unit.id} 样例「${example.name}」的 response`,
          );
      }
    } else if (unit.kind === "rpc") {
      for (const example of unit.method.examples) {
        check(
          problems,
          unit.method.input,
          example.input,
          () => `${unit.id} 样例「${example.name}」的入参`,
        );
        check(
          problems,
          unit.method.output,
          example.output,
          () => `${unit.id} 样例「${example.name}」的出参`,
        );
      }
    } else {
      for (const example of unit.socket.examples) {
        for (const frame of example.clientMessages)
          check(
            problems,
            unit.socket.clientMessage,
            frame,
            () => `${unit.id} 样例「${example.name}」的客户端帧`,
          );
        for (const frame of example.serverMessages)
          check(
            problems,
            unit.socket.serverMessage,
            frame,
            () => `${unit.id} 样例「${example.name}」的服务端帧`,
          );
      }
    }
  }
  return problems;
}

function endpointProblems(
  id: string,
  old: AnyEndpoint,
  next: AnyEndpoint,
  problems: string[],
): void {
  if ((old.status === 204) !== (next.status === 204))
    problems.push(`${id}：成功状态码 ${old.status} → ${next.status}，有无响应体变了`);
  for (const example of old.examples)
    check(
      problems,
      next.request,
      example.request,
      () => `${id}：旧请求样例「${example.name}」被新 request schema 拒`,
    );
  if (next.status !== 204)
    for (const example of next.examples)
      check(
        problems,
        old.response,
        example.response,
        () => `${id}：新响应样例「${example.name}」被旧 response schema 拒`,
      );
}

function rpcProblems(id: string, old: AnyRpcMethod, next: AnyRpcMethod, problems: string[]): void {
  for (const example of old.examples) {
    check(
      problems,
      next.input,
      example.input,
      () => `${id}：旧入参样例「${example.name}」被新入参 schema 拒（旧调用方 → 新被调方）`,
    );
    check(
      problems,
      next.output,
      example.output,
      () => `${id}：旧出参样例「${example.name}」被新出参 schema 拒（新调用方 → 旧被调方）`,
    );
  }
  for (const example of next.examples) {
    check(
      problems,
      old.input,
      example.input,
      () => `${id}：新入参样例「${example.name}」被旧入参 schema 拒（新调用方 → 旧被调方）`,
    );
    check(
      problems,
      old.output,
      example.output,
      () => `${id}：新出参样例「${example.name}」被旧出参 schema 拒（旧调用方 → 新被调方）`,
    );
  }
}

function socketProblems(id: string, old: AnySocket, next: AnySocket, problems: string[]): void {
  for (const example of old.examples)
    for (const frame of example.clientMessages)
      check(
        problems,
        next.clientMessage,
        frame,
        () => `${id}：旧客户端帧样例「${example.name}」被新 schema 拒`,
      );
  for (const example of next.examples)
    for (const frame of example.serverMessages)
      check(
        problems,
        old.serverMessage,
        frame,
        () => `${id}：新服务端帧样例「${example.name}」被旧 schema 拒`,
      );
}

/** `old` = 线上仍在用的版本（已部署的 Worker / 支持窗口内的客户端），`next` = 本提交。返回全部不兼容项，空 = 兼容。 */
export function compatibilityProblems(
  old: AnyDescriptor | ContractSet,
  next: AnyDescriptor | ContractSet,
): string[] {
  const problems = contractProblems(next);
  const nextUnits = unitsOf(next);
  for (const [id, before] of unitsOf(old)) {
    const after = nextUnits.get(id);
    if (after === undefined) problems.push(`${id}：被删除`);
    else if (before.kind === "endpoint" && after.kind === "endpoint")
      endpointProblems(id, before.endpoint, after.endpoint, problems);
    else if (before.kind === "rpc" && after.kind === "rpc")
      rpcProblems(id, before.method, after.method, problems);
    else if (before.kind === "socket" && after.kind === "socket")
      socketProblems(id, before.socket, after.socket, problems);
  }
  return problems;
}

export class ContractIncompatibleError extends Error {
  override readonly name = "ContractIncompatibleError";
  readonly problems: readonly string[];
  constructor(problems: readonly string[]) {
    super(`契约不兼容（ADR-0319 §5）：\n${problems.map((problem) => `  - ${problem}`).join("\n")}`);
    this.problems = problems;
  }
}

/** 不兼容就抛 `ContractIncompatibleError`（列出全部问题）。 */
export function assertCompatible(
  old: AnyDescriptor | ContractSet,
  next: AnyDescriptor | ContractSet,
): void {
  const problems = compatibilityProblems(old, next);
  if (problems.length > 0) throw new ContractIncompatibleError(problems);
}
