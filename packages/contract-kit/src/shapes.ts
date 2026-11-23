import type { AnyEndpoint } from "./endpoint";
import type { AnyRpc } from "./rpc";
import { ContractDefinitionError, findStrictObject } from "./schema";
import type { AnySocket } from "./socket";

/**
 * 「宽进」形态检查（ADR-0319 §4）：端点响应、RPC 入参 / 出参、WS 服务端帧的 schema 树里不许有 strict object。
 *
 * 检查要遍历整棵 schema 树，不放在描述符构造期——Worker 启动要求值全部描述符，启动 CPU 有硬上限（SIG-228 跟进）。
 * 改为两处兜底，语义不变：`contractProblems`（每个 context 的契约单测、契约兼容闸都跑）报全部违约；运行时在第一次用到这份
 * 描述符时（`mountEndpoint` 首个请求、客户端首次调用、RPC 首次调用 / 解析）查一次、记下结果，违约就抛
 * `ContractDefinitionError`。
 */
type Descriptor = AnyEndpoint | AnyRpc | AnySocket;

const verified = new WeakSet<object>();

function tolerantProblem(schema: Parameters<typeof findStrictObject>[0], where: string) {
  const strictAt = findStrictObject(schema);
  return strictAt === null
    ? null
    : `${where} 必须宽进（z.object，未知字段剥掉不拒），但 ${strictAt} 是 strict object（ADR-0319 §4）`;
}

/** 一份描述符的宽进违约（空 = 合规）。 */
export function shapeProblems(descriptor: Descriptor): string[] {
  const problems: (string | null)[] = [];
  if (descriptor.kind === "endpoint") {
    const id = `${descriptor.method} ${descriptor.path}`;
    problems.push(tolerantProblem(descriptor.response, `${id} 的 response`));
  } else if (descriptor.kind === "rpc") {
    for (const [method, entry] of Object.entries(descriptor.methods)) {
      const id = `${descriptor.name}.${method}`;
      problems.push(tolerantProblem(entry.input, `${id} 的入参`));
      problems.push(tolerantProblem(entry.output, `${id} 的出参`));
    }
  } else {
    problems.push(tolerantProblem(descriptor.serverMessage, `WS ${descriptor.path} 的服务端帧`));
  }
  return problems.filter((problem): problem is string => problem !== null);
}

/** 第一次用到时查一次（结果按描述符缓存，之后零开销）；违约抛 `ContractDefinitionError`。 */
export function assertShapes(descriptor: Descriptor): void {
  if (verified.has(descriptor)) return;
  const [first] = shapeProblems(descriptor);
  if (first !== undefined) throw new ContractDefinitionError(first);
  verified.add(descriptor);
}
