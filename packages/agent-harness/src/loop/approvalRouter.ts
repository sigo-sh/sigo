import { approvalKindOf, effectLabel, type ToolEffect } from "@sigla/agent-tooling";
import type { ApprovalKindSpecs } from "@sigla/approval-protocol";

// 审批路由（ADR-0327 §6 before：按 effect 路由审批）：effect 为 `{ approval: K }` 的 tool 不由运行循环自己执行，交给持有种类 K 的能力
// 建审批（或闸内当场执行）。路由表由组合根按各能力声明的 `ApprovalKindSpec` 装配，装配期断言每个种类都有持有方。

/** 持有某审批种类的能力：拿到这次调用，建审批 / 当场执行，回给模型的输出。 */
export type ApprovalHandler<TCall> = (call: TCall) => Promise<unknown>;

export class ApprovalRouter<TCall> {
  private readonly handlers: ReadonlyMap<string, ApprovalHandler<TCall>>;

  constructor(handlers: Readonly<Record<string, ApprovalHandler<TCall>>>) {
    this.handlers = new Map(Object.entries(handlers));
  }

  /** 装配期：声明过的审批种类都要有持有方，否则启动失败（不等到模型调用）。 */
  assertCovers(kinds: ApprovalKindSpecs<string, never> | Iterable<string>): void {
    const declared = Symbol.iterator in kinds ? [...kinds] : Object.keys(kinds);
    const missing = declared.filter((kind) => !this.handlers.has(kind));
    if (missing.length > 0) {
      throw new Error(`approval kinds without a holder: ${missing.join(", ")}`);
    }
  }

  /** 这个 effect 的持有方；不建审批的 effect → null。种类没有持有方即抛（契约与装配不一致）。 */
  handlerFor(effect: ToolEffect): ApprovalHandler<TCall> | null {
    const kind = approvalKindOf(effect);
    if (kind === null) return null;
    const handler = this.handlers.get(kind);
    if (handler === undefined) {
      throw new Error(`no holder for approval kind "${effectLabel(effect)}"`);
    }
    return handler;
  }
}
